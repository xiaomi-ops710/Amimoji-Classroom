    /* =========================================================================
       [v6.0] 実機再現度向上（レイアウト/配色/メニュー/オプション）＋ 軽量化＆安定化
       ※ [v5.0] ブロックの後・initApp() 直前に挿入。既存機能・AppState 後方互換を維持。
       ========================================================================= */
    const V6 = {
      isZooming: false,
      rasterScale: 1,
      zoomCommitTimer: 0,
      overlayRaf: 0,
      eraserRaf: 0,
      scrollRaf: 0,
      saveTimer: 0,
      saveDirty: false,
      deferSave: false,
      skipHeavyInRender: false,
      cameraNewNoteMode: false,
    };

    /* ---------- A. 高速ディープクローン＆保存デバウンス（書く画面の軽量化・安定化） ---------- */
    const _v6o_deepClone = deepClone;
    deepClone = function (obj) {
      // ページオブジェクトの高速構造クローン：巨大な画像 Base64 文字列を JSON.stringify しない
      if (obj && typeof obj === 'object' && Array.isArray(obj.strokes) && Array.isArray(obj.texts) && Array.isArray(obj.images) && obj.paper) {
        return {
          ...obj,
          paper: { ...obj.paper },
          layers: obj.layers ? {
            bg: obj.layers.bg ? { ...obj.layers.bg } : { visible: true, locked: false, opacity: 1 },
            teacher: obj.layers.teacher ? { ...obj.layers.teacher } : { visible: true, locked: false, opacity: 1 },
            student: obj.layers.student ? { ...obj.layers.student } : { visible: true, locked: false, opacity: 1 },
          } : undefined,
          strokes: obj.strokes.map((s) => ({
            ...s,
            points: Array.isArray(s.points) ? s.points.map((p) => ({ x: p.x, y: p.y, p: p.p })) : [],
          })),
          texts: obj.texts.map((t) => ({ ...t })),
          images: obj.images.map((im) => ({ ...im })),   // src（文字列）は不変なので参照共有
          audios: Array.isArray(obj.audios) ? obj.audios.map((a) => ({ ...a })) : [],
        };
      }
      return _v6o_deepClone.apply(this, arguments);
    };

    const _v6o_saveState = saveState;
    function v6FlushSaveState() {
      clearTimeout(V6.saveTimer);
      V6.saveTimer = 0;
      if (!V6.saveDirty) return true;
      V6.saveDirty = false;
      return _v6o_saveState.call(this);
    }

    saveState = function () {
      if (V6.deferSave) {
        V6.saveDirty = true;
        clearTimeout(V6.saveTimer);
        V6.saveTimer = setTimeout(v6FlushSaveState, 650);
        return true;
      }
      clearTimeout(V6.saveTimer);
      V6.saveDirty = false;
      return _v6o_saveState.apply(this, arguments);
    };

    /* ---------- B. GPUズーム最適化＆キャンバス解像度キャップ ---------- */
    function v6TargetRasterScale(page, zoom) {
      const { width: baseW, height: baseH } = getPageLogicalSize(page || {});
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const maxDim = 2200; // iPad Safari でのメモリスパイク防止上限
      const maxScale = maxDim / Math.max(baseW, baseH);
      // 1x〜2x の範囲でくっきり描画し、最大 2200px で頭打ち
      return Math.max(1, Math.min(maxScale, dpr * Math.min(Math.max(zoom || 1, 1), 2.0)));
    }

    function v6ApplyStageZoomCss(page, zoom) {
      const stage = document.getElementById('editor-paper-stage');
      if (!page || !stage) return;
      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      stage.style.width = `${Math.round(baseW * zoom)}px`;
      stage.style.height = `${Math.round(baseH * zoom)}px`;

      const objLayer = document.getElementById('editor-objects-layer');
      if (objLayer) objLayer.style.transform = `scale(${zoom})`;
      const focusLayer = document.getElementById('step6-detail-focus-layer');
      if (focusLayer) focusLayer.style.transform = `scale(${zoom})`;

      const zr = document.getElementById('btn-zoom-reset');
      if (zr) zr.textContent = `${Math.round(zoom * 100)}%`;
      const ml = document.getElementById('step6-map-zoom-label');
      if (ml) ml.textContent = `${Math.round(zoom * 100)}%`;
    }

    // renderEditorCanvas をラップ：解像度上限キャップ＋描画中/ズーム中の重いDOM・ミニマップ再構築を回避
    const _v6o_renderEditorCanvas = renderEditorCanvas;
    renderEditorCanvas = function () {
      const page = v4SafeActivePage();
      const mainCanvas = document.getElementById('editor-main-canvas');
      const overlayCanvas = document.getElementById('editor-overlay-canvas');
      const laserCanvas = document.getElementById('editor-laser-canvas');
      if (!page || !mainCanvas || !laserCanvas) return _v6o_renderEditorCanvas.apply(this, arguments);

      const zoom = AppState.editorUi.zoom || 1.0;
      if (V6.isZooming) {
        v6ApplyStageZoomCss(page, zoom);
        return;
      }

      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const rs = v6TargetRasterScale(page, zoom);
      V6.rasterScale = rs;

      // 既存 renderEditorCanvas 内部は zoom*dpr を計算して canvas.width を変えようとするため、
      // 一時的に setTransform 時に V6.rasterScale を使うラッパー＋描画後に論理ピクセル上限を保証
      const pixelW = Math.round(baseW * rs);
      const pixelH = Math.round(baseH * rs);

      // 一時的に devicePixelRatio を細工して既存関数の canvas.width / setTransform を安全スケールに一致させる
      const fakeDpr = rs / (zoom || 1);
      const origDprDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
      try {
        Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => fakeDpr });
      } catch (_) { /* noop */ }

      const origObjects = renderStep5ObjectsLayer;
      const origAssist = syncStep6AssistVisuals;
      if (V6.skipHeavyInRender) {
        renderStep5ObjectsLayer = function () {};
        syncStep6AssistVisuals = function () {};
      }
      try {
        _v6o_renderEditorCanvas.apply(this, arguments);
        // 誤差があれば正確に合わせる
        if (mainCanvas.width !== pixelW || mainCanvas.height !== pixelH) {
          /* fakeDpr = rs / zoom なので zoom * fakeDpr === rs となり一致する */
        }
      } finally {
        renderStep5ObjectsLayer = origObjects;
        syncStep6AssistVisuals = origAssist;
        if (origDprDesc) Object.defineProperty(window, 'devicePixelRatio', origDprDesc);
        else { try { delete window.devicePixelRatio; } catch (_) {} }
      }
    };

    function v6WithRasterDpr(fn) {
      return function () {
        const page = v4SafeActivePage();
        const zoom = AppState.editorUi.zoom || 1.0;
        const rs = V6.rasterScale || v6TargetRasterScale(page, zoom);
        const fakeDpr = rs / (zoom || 1);
        const origDesc = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
        try {
          Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => fakeDpr });
        } catch (_) { /* noop */ }
        try {
          return fn.apply(this, arguments);
        } finally {
          if (origDesc) Object.defineProperty(window, 'devicePixelRatio', origDesc);
          else { try { delete window.devicePixelRatio; } catch (_) {} }
        }
      };
    }

    renderStep4Overlay = v6WithRasterDpr(renderStep4Overlay);
    if (typeof renderLaserOverlay === 'function') {
      renderLaserOverlay = v6WithRasterDpr(renderLaserOverlay);
    }

    // v5 のズーム処理を GPU CSS スケーリング＋遅延再ラスタライズに最適化
    v5ZoomAround = function (cx, cy, newZoom, nx = cx, ny = cy) {
      const vp = document.getElementById('editor-viewport');
      const stage = document.getElementById('editor-paper-stage');
      const page = v4SafeActivePage();
      if (!vp || !stage || !page) return;
      const z0 = AppState.editorUi.zoom || 1;
      const z1 = v5ClampZoom(newZoom);
      const r0 = stage.getBoundingClientRect();
      const sx = (cx - r0.left) / z0;
      const sy = (cy - r0.top) / z0;

      V6.isZooming = true;
      AppState.editorUi.zoom = z1;
      v6ApplyStageZoomCss(page, z1);

      const r1 = stage.getBoundingClientRect();
      vp.scrollLeft += r1.left + sx * z1 - nx;
      vp.scrollTop += r1.top + sy * z1 - ny;

      clearTimeout(V6.zoomCommitTimer);
      V6.zoomCommitTimer = setTimeout(v6SettleZoom, 140);
    };

    function v6SettleZoom() {
      V6.isZooming = false;
      const page = v4SafeActivePage();
      if (!page) return;
      const target = v6TargetRasterScale(page, AppState.editorUi.zoom || 1);
      if (Math.abs(target - (V6.rasterScale || 1)) > 0.14) {
        renderEditorCanvas();
      } else {
        try { syncStep6AssistVisuals(); } catch (_) { /* noop */ }
      }
    }

    v5CommitZoom = function () {
      V6.deferSave = true;
      saveState();
      V6.deferSave = false;
      try {
        const zr = document.getElementById('btn-zoom-reset');
        if (zr) zr.textContent = `${Math.round((AppState.editorUi.zoom || 1) * 100)}%`;
      } catch (_) { /* noop */ }
      clearTimeout(V6.zoomCommitTimer);
      V6.zoomCommitTimer = setTimeout(v6SettleZoom, 80);
    };

    // ＋/− ボタンズームでも同じ高速経路を使う
    const _v6o_setEditorZoom = setEditorZoom;
    setEditorZoom = function (nextZoom) {
      const vp = document.getElementById('editor-viewport');
      if (vp && AppState.currentView === 'editor') {
        const rect = vp.getBoundingClientRect();
        v5ZoomAround(rect.left + rect.width / 2, rect.top + rect.height / 2, nextZoom);
        v5CommitZoom();
        return;
      }
      return _v6o_setEditorZoom.apply(this, arguments);
    };


    const _v6o_renderEditorAll = renderEditorAll;
    renderEditorAll = function () {
      V6.isZooming = false;
      clearTimeout(V6.zoomCommitTimer);
      return _v6o_renderEditorAll.apply(this, arguments);
    };

    /* ---------- C. 書く・消す・選ぶ の 120fps スムーズ化＆入力安定化 ---------- */
    function v6ScheduleOverlay() {
      if (V6.overlayRaf) return;
      V6.overlayRaf = requestAnimationFrame(() => {
        V6.overlayRaf = 0;
        renderStep4Overlay();
      });
    }

    const _v6o_handleStep4PointerMove = handleStep4PointerMove;
    handleStep4PointerMove = function (e) {
      const tool = AppState.editorUi.activeTool;
      if (tool === 'pen' && Step4State.isDrawing && Step4State.draftStroke) {
        const draft = Step4State.draftStroke;
        if (draft.shapeType === 'freehand') {
          const evts = (typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents()) || [e];
          const list = evts.length ? evts : [e];
          for (let i = 0; i < list.length; i++) {
            const ev = list[i];
            const pt = getEditorCanvasCoords(ev.clientX, ev.clientY);
            const last = draft.points[draft.points.length - 1];
            if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
              draft.points.push({ x: pt.x, y: pt.y, p: ev.pressure || e.pressure || 0.5 });
            }
          }
        } else {
          const pt = getEditorCanvasCoords(e.clientX, e.clientY);
          if (draft.points.length === 1) draft.points.push({ x: pt.x, y: pt.y });
          else draft.points[1] = { x: pt.x, y: pt.y };
        }
        v6ScheduleOverlay();
        return;
      }

      if (tool === 'eraser') {
        const pt = getEditorCanvasCoords(e.clientX, e.clientY);
        Step4State.eraserCursor = { x: pt.x, y: pt.y };
        if (Step4State.isErasing) {
          V6.skipHeavyInRender = true;
          try { applyEraserAtPoint(pt); } finally { V6.skipHeavyInRender = false; }
        }
        v6ScheduleOverlay();
        return;
      }

      if (tool === 'select' && Step4State.isSelectingArea) {
        const pt = getEditorCanvasCoords(e.clientX, e.clientY);
        if (AppState.editorUi.selectMode === 'rect' && Step4State.selectRect) {
          Step4State.selectRect.x2 = pt.x;
          Step4State.selectRect.y2 = pt.y;
        } else {
          const last = Step4State.lassoPoints[Step4State.lassoPoints.length - 1];
          if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
            Step4State.lassoPoints.push({ x: pt.x, y: pt.y });
          }
        }
        v6ScheduleOverlay();
        return;
      }

      if (tool === 'select' && Step4State.isMovingSelection) {
        V6.skipHeavyInRender = true;
        try { return _v6o_handleStep4PointerMove.apply(this, arguments); } finally { V6.skipHeavyInRender = false; }
      }

      return _v6o_handleStep4PointerMove.apply(this, arguments);
    };

    const _v6o_handleStep4PointerUp = handleStep4PointerUp;
    handleStep4PointerUp = function () {
      if (V6.overlayRaf) { cancelAnimationFrame(V6.overlayRaf); V6.overlayRaf = 0; }
      V6.deferSave = true;
      try {
        return _v6o_handleStep4PointerUp.apply(this, arguments);
      } finally {
        V6.deferSave = false;
      }
    };

    const _v6o_handleEditorPointerUp = handleEditorPointerUp;
    handleEditorPointerUp = function () {
      V6.deferSave = true;
      try {
        return _v6o_handleEditorPointerUp.apply(this, arguments);
      } finally {
        V6.deferSave = false;
      }
    };

    const _v6o_closeEditor = closeStep3NoteEditor;
    closeStep3NoteEditor = function () {
      v6FlushSaveState();
      return _v6o_closeEditor.apply(this, arguments);
    };

    // スクロール中のミニマップ再描画を 1フレーム 1回に制限
    const _v6o_updateMap = updateStep6PositionMap;
    updateStep6PositionMap = function () {
      if (V6.isZooming || Step4State.isDrawing) return;
      return _v6o_updateMap.apply(this, arguments);
    };

    /* ---------- D. エディタ右メニュー「送る」「用紙の設定」インラインサブメニュー ---------- */
    function v6SetupRightSubmenus() {
      const dd = document.getElementById('editor-right-dropdown');
      if (!dd || document.getElementById('v6-right-main-panel')) return;

      const mainPanel = document.createElement('div');
      mainPanel.id = 'v6-right-main-panel';
      while (dd.firstChild) mainPanel.appendChild(dd.firstChild);

      const subPanel = document.createElement('div');
      subPanel.id = 'v6-right-submenu-panel';
      subPanel.className = 'hidden';

      dd.appendChild(mainPanel);
      dd.appendChild(subPanel);

      window.v6ShowRightMain = () => {
        mainPanel.classList.remove('hidden');
        subPanel.classList.add('hidden');
      };

      window.v6OpenRightSub = (kind) => {
        const isSend = kind === 'send';
        subPanel.innerHTML = `
          <div class="v6-menu-sub-header">
            <button type="button" class="v6-menu-back" data-v6-rmenu-back>
              <span class="material-symbols-outlined" style="font-size: 18px;">chevron_left</span>メニュー
            </button>
            <span class="v6-menu-sub-title">${isSend ? '送る' : '用紙の設定'}</span>
            <span class="w-12"></span>
          </div>
          ${isSend ? `
            <button type="button" class="step6-menu-list-item" data-v6-rsub="png"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">collections</span><span class="flex-1">画像に変換してアルバムに保存</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="pdf"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">picture_as_pdf</span><span class="flex-1">全ページをPDFで保存</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="print"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">print</span><span class="flex-1">プリンターで印刷する</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="send-dialog"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">ios_share</span><span class="flex-1">メール・共有・その他書き出し</span></button>
          ` : `
            <button type="button" class="step6-menu-list-item" data-v6-rsub="paper-modal"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">description</span><span class="flex-1">用紙の変更</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="paper-modal"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">aspect_ratio</span><span class="flex-1">用紙サイズの変更</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="paper-modal"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">palette</span><span class="flex-1">用紙背景の変更</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="add-cover"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">book</span><span class="flex-1">表紙を追加</span></button>
          `}
        `;
        mainPanel.classList.add('hidden');
        subPanel.classList.remove('hidden');
      };

      dd.addEventListener('click', (e) => {
        if (e.target.closest('[data-v6-rmenu-back]')) {
          e.stopPropagation();
          v6ShowRightMain();
          return;
        }
        const sub = e.target.closest('[data-v6-rsub]');
        if (!sub) return;
        e.stopPropagation();
        const act = sub.dataset.v6Rsub;
        dd.classList.add('hidden');
        v6ShowRightMain();
        if (act === 'png') executeStep6CompositePngDownload();
        else if (act === 'pdf') v4ExportAllPagesPdf();
        else if (act === 'print') executeStep6PrintCurrentPage();
        else if (act === 'send-dialog') openStep6SendModal();
        else if (act === 'paper-modal') openEditorPaperSettingsModal();
        else if (act === 'add-cover') {
          const note = getActiveEditorNote();
          if (!note) return;
          const cover = createEmptyPage({ template: 'plain', color: '#FFFDF2', orientation: 'portrait' });
          cover.texts.push({
            id: generateId('text'), x: 60, y: 260, width: 480, height: 140,
            content: note.title || 'ノート', fontFamily: 'UDデジタル教科書体 ProN', fontSize: 32,
            color: '#1C1B1F', bold: true, align: 'center', boxStyle: 'bordered', layerId: 'student',
          });
          note.pages.unshift(cover);
          AppState.editorUi.activePageIndex = 0;
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
          renderEditorAll();
          showSnackbar('表紙ページを先頭に追加しました');
        }
      });

      document.getElementById('btn-editor-right-menu')?.addEventListener('click', () => v6ShowRightMain(), true);
    }

    const _v6o_handleRightAction = handleStep6RightMenuAction;
    handleStep6RightMenuAction = function (action) {
      const dd = document.getElementById('editor-right-dropdown');
      if ((action === 'send-export' || action === 'paper-settings') && dd && window.v6OpenRightSub) {
        EditorRuntime.rightMenuOpen = true;
        dd.classList.remove('hidden');
        window.v6OpenRightSub(action === 'send-export' ? 'send' : 'paper');
        return;
      }
      return _v6o_handleRightAction.apply(this, arguments);
    };

    /* ---------- E. ホーム「＋」メニュー拡張＆赤AmiMojiアイコンメニュー ---------- */
    function v6EnhanceHomeMenus() {
      const addMenu = document.getElementById('v5-home-add-menu');
      if (addMenu && !addMenu.dataset.v6Ready) {
        addMenu.dataset.v6Ready = '1';
        addMenu.innerHTML = `
          <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="blank">
            <span class="material-symbols-outlined">note_add</span>新規ノート作成
          </button>
          <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="camera">
            <span class="material-symbols-outlined">photo_camera</span>カメラから読み込む
          </button>
          <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="image">
            <span class="material-symbols-outlined">photo_library</span>写真／アルバムから読み込む
          </button>
          <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="pdf">
            <span class="material-symbols-outlined">picture_as_pdf</span>PDFから新規ノート作成
          </button>
          <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="folder">
            <span class="material-symbols-outlined">create_new_folder</span>フォルダ作成
          </button>
          <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="link">
            <span class="material-symbols-outlined">cloud_download</span>リンクからノートを開く
          </button>
        `;
      }

      const brandMenu = document.getElementById('v6-brand-menu');
      if (brandMenu) document.body.appendChild(brandMenu);
    }

    function v6ToggleBrandMenu(force) {
      const m = document.getElementById('v6-brand-menu');
      const btn = document.getElementById('btn-metamoji-brand');
      if (!m || !btn) return;
      const show = typeof force === 'boolean' ? force : m.classList.contains('hidden');
      if (show) {
        const r = btn.getBoundingClientRect();
        m.style.top = `${Math.round(r.bottom + 8)}px`;
        m.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
      }
      m.classList.toggle('hidden', !show);
    }

    // カメラがホーム画面から呼ばれた場合は撮影画像をそのまま新規ノート化
    const _v6o_v4Place = v4PlaceImageOnActivePage;
    v4PlaceImageOnActivePage = function (src, natW, natH) {
      if (V6.cameraNewNoteMode) {
        V6.cameraNewNoteMode = false;
        const page = v5MakeBgPage(src, natW, natH);
        const nowInfo = formatNowTimestamp(new Date());
        v5CreateNoteWithPages(`写真 ${nowInfo.dateKey}`, [page]);
        return;
      }
      return _v6o_v4Place.apply(this, arguments);
    };

    const _v6o_v4OpenCam = v4OpenCamera;
    v4OpenCamera = async function () {
      if (V6.cameraNewNoteMode) {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          V6.cameraNewNoteMode = false;
          showSnackbar('この環境ではカメラを利用できません。写真ファイルを選択してください。', {
            duration: 6000, actionLabel: '写真を選ぶ',
            onAction: () => document.getElementById('v5-note-image-input')?.click(),
          });
          return;
        }
        document.getElementById('v4-camera-modal')?.classList.remove('hidden');
        await v4StartCameraStream(V4.cam.facing || 'environment');
        return;
      }
      return _v6o_v4OpenCam.apply(this, arguments);
    };

    /* ---------- F. システムオプション（判定待ち / テキストモード / 動画 / mazec） ---------- */
    const _v6o_defSysOpt = createDefaultSystemOptions;
    createDefaultSystemOptions = function () {
      const o = _v6o_defSysOpt.apply(this, arguments);
      if (typeof o.longPressDelay !== 'number') o.longPressDelay = 0.8;
      if (!o.textMode) o.textMode = { spellCheck: false, textShadow: true, autoDetect: false, level: 'medium', splitLines: false };
      if (!o.videoQuality) o.videoQuality = 'high';
      if (typeof o.videoAudio !== 'boolean') o.videoAudio = true;
      if (!o.mazec) o.mazec = { enabled: true, predict: true };
      return o;
    };

    function v6SyncSysOptExtras() {
      const o = AppState.systemOptions;
      const delay = typeof o.longPressDelay === 'number' ? o.longPressDelay : 0.8;
      const sl = document.getElementById('opt-longPressDelay');
      const sv = document.getElementById('v6-longpress-val');
      if (sl) sl.value = String(delay);
      if (sv) sv.textContent = delay.toFixed(1);

      const tm = o.textMode || {};
      const sc = (id, v) => { const el = document.getElementById(id); if (el) el.checked = !!v; };
      sc('opt-tm-spellCheck', tm.spellCheck);
      sc('opt-tm-textShadow', tm.textShadow !== false);
      sc('opt-tm-autoDetect', tm.autoDetect);
      sc('opt-tm-splitLines', tm.splitLines);
      document.querySelectorAll('#opt-tm-level [data-val]').forEach((b) => b.classList.toggle('is-active', b.dataset.val === (tm.level || 'medium')));
      document.querySelectorAll('#opt-vid-quality [data-val]').forEach((b) => b.classList.toggle('is-active', b.dataset.val === (o.videoQuality || 'high')));
      sc('opt-vid-audio', o.videoAudio !== false);
      sc('opt-mazec-enabled', o.mazec?.enabled !== false);
      sc('opt-mazec-predict', o.mazec?.predict !== false);
    }

    const _v6o_syncSysOpt = syncSystemOptionsModalUI;
    syncSystemOptionsModalUI = function () {
      const r = _v6o_syncSysOpt.apply(this, arguments);
      v6SyncSysOptExtras();
      return r;
    };

    function v6SwitchSysOptView(viewId, titleText) {
      ['sysopt-main-view', 'sysopt-participation-subview', 'v6-sysopt-textmode-subview', 'v6-sysopt-video-subview', 'v6-sysopt-mazec-subview']
        .forEach((id) => document.getElementById(id)?.classList.toggle('hidden', id !== viewId));
      const t = document.getElementById('sysopt-title');
      if (t) t.textContent = titleText;
    }

    /* ---------- G. 初期化フック（initApp から呼び出し） ---------- */
    function initV6Features() {
      try {
        const def = createDefaultSystemOptions();
        AppState.systemOptions = { ...def, ...AppState.systemOptions,
          textMode: { ...def.textMode, ...(AppState.systemOptions.textMode || {}) },
          mazec: { ...def.mazec, ...(AppState.systemOptions.mazec || {}) },
        };
        v6SetupRightSubmenus();
        v6EnhanceHomeMenus();

        // ページ離脱・バックグラウンド移行時の未保存データを即時フラッシュ
        window.addEventListener('beforeunload', v6FlushSaveState);
        window.addEventListener('pagehide', v6FlushSaveState);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') v6FlushSaveState(); });

        // 赤アイコン＆ホーム＋拡張クリック（capture 相）
        document.addEventListener('click', (e) => {
          const t = e.target;
          if (t.closest && t.closest('#btn-metamoji-brand')) {
            e.preventDefault(); e.stopImmediatePropagation();
            v6ToggleBrandMenu();
            return;
          }
          const bi = t.closest && t.closest('[data-v6-brand]');
          if (bi) {
            v6ToggleBrandMenu(false);
            const k = bi.dataset.v6Brand;
            if (k === 'customize') openStep6CustomizeModal();
            else if (k === 'account') openStep6AboutModal();
            else if (k === 'copyright') showSnackbar('AmiMoji ClassRoom M3 再現版 — © Educational Simulation', { duration: 3000 });
            else if (k === 'supportlog') showSnackbar('サポートログの記録を準備しました');
            else if (k === 'logout') showSnackbar('ログアウト確認（デモ環境のためログイン維持中）');
            return;
          }
          const hi = t.closest && t.closest('[data-v5-home]');
          if (hi) {
            const k = hi.dataset.v5Home;
            if (k === 'camera') {
              e.stopImmediatePropagation();
              v5ToggleHomeMenu(false);
              V6.cameraNewNoteMode = true;
              v4OpenCamera();
              return;
            }
            if (k === 'folder') {
              e.stopImmediatePropagation();
              v5ToggleHomeMenu(false);
              const name = window.prompt('作成するフォルダ名を入力してください', '新しいフォルダ');
              if (name && name.trim()) {
                const parent = findFolderById('mybox');
                if (parent) {
                  parent.children = parent.children || [];
                  parent.children.push({ id: generateId('fld'), name: name.trim(), icon: 'folder', type: 'subfolder', disabled: false, children: [] });
                  if (!AppState.expandedFolderIds.includes('mybox')) AppState.expandedFolderIds.push('mybox');
                  saveState(); renderHomeView();
                  showSnackbar(`フォルダ「${name.trim()}」を作成しました`);
                }
              }
              return;
            }
            if (k === 'link') {
              e.stopImmediatePropagation();
              v5ToggleHomeMenu(false);
              const link = window.prompt('共有リンクまたはノートタイトルを入力してください');
              if (link && link.trim()) {
                const found = AppState.notes.find((n) => link.includes(n.id) || n.title === link.trim());
                if (found) openNoteEditor(found.id);
                else showSnackbar('該当するノートが見つかりませんでした');
              }
              return;
            }
          }
          const bm = document.getElementById('v6-brand-menu');
          if (bm && !bm.classList.contains('hidden')) v6ToggleBrandMenu(false);
        }, true);

        // システムオプション新項目イベント
        document.getElementById('opt-longPressDelay')?.addEventListener('input', (e) => {
          const v = Number(e.target.value) || 0.8;
          AppState.systemOptions.longPressDelay = v;
          const sv = document.getElementById('v6-longpress-val');
          if (sv) sv.textContent = v.toFixed(1);
        });
        document.getElementById('btn-sysopt-open-textmode')?.addEventListener('click', () => v6SwitchSysOptView('v6-sysopt-textmode-subview', 'テキストモードの設定'));
        document.getElementById('btn-sysopt-open-video')?.addEventListener('click', () => v6SwitchSysOptView('v6-sysopt-video-subview', '動画ファイルの設定'));
        document.getElementById('btn-sysopt-open-mazec')?.addEventListener('click', () => v6SwitchSysOptView('v6-sysopt-mazec-subview', 'mazec の設定'));
        document.querySelectorAll('.v6-sysopt-back').forEach((b) => b.addEventListener('click', () => v6SwitchSysOptView('sysopt-main-view', 'システムオプション')));
        document.getElementById('btn-sysopt-open-participation')?.addEventListener('click', () => v6SwitchSysOptView('sysopt-participation-subview', '授業参加設定'));
        document.getElementById('btn-sysopt-back-main')?.addEventListener('click', () => v6SwitchSysOptView('sysopt-main-view', 'システムオプション'));
        document.getElementById('btn-topbar-options')?.addEventListener('click', () => v6SwitchSysOptView('sysopt-main-view', 'システムオプション'), true);

        const bindTm = (id, key) => document.getElementById(id)?.addEventListener('change', (e) => { AppState.systemOptions.textMode[key] = e.target.checked; });
        bindTm('opt-tm-spellCheck', 'spellCheck');
        bindTm('opt-tm-textShadow', 'textShadow');
        bindTm('opt-tm-autoDetect', 'autoDetect');
        bindTm('opt-tm-splitLines', 'splitLines');
        document.querySelectorAll('#opt-tm-level [data-val]').forEach((b) => b.addEventListener('click', () => {
          AppState.systemOptions.textMode.level = b.dataset.val; v6SyncSysOptExtras();
        }));
        document.querySelectorAll('#opt-vid-quality [data-val]').forEach((b) => b.addEventListener('click', () => {
          AppState.systemOptions.videoQuality = b.dataset.val; v6SyncSysOptExtras();
        }));
        document.getElementById('opt-vid-audio')?.addEventListener('change', (e) => { AppState.systemOptions.videoAudio = e.target.checked; });
        document.getElementById('opt-mazec-enabled')?.addEventListener('change', (e) => { AppState.systemOptions.mazec.enabled = e.target.checked; });
        document.getElementById('opt-mazec-predict')?.addEventListener('change', (e) => { AppState.systemOptions.mazec.predict = e.target.checked; });
        document.getElementById('btn-v6-update-ocr-dict')?.addEventListener('click', () => showSnackbar('文字判定データは最新です'));

        // 初回にエディタ復元済みなら適正解像度で再描画
        if (AppState.currentView === 'editor') renderEditorCanvas();
      } catch (err) {
        console.error('[v6] init failed', err);
      }
    }

