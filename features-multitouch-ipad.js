    /* =========================================================================
       [v5.0] マルチタッチ（ピンチ＆パン）/ iPad最適化 / ホーム＋メニューからPDF・画像ノート作成
       ※ [v4.0] ブロックの後・initApp() 直前に挿入。既存関数はラップして拡張。
         AppState 追加フィールド: systemOptions.applePencilOnlyDraw（初期値 false）のみ
       ========================================================================= */
    const V5 = {
      pointers: new Map(),   // activePointers: pointerId -> { x, y, sx, sy, type, t }
      g: null,               // 2本指ジェスチャー状態 { active, lastCenter, lastDist }
      raf: 0,
      lastTap: null,
      zoomAnim: 0,
      wheelPending: null,
      wheelTimer: 0,
      gesture: null,         // Safari trackpad gesture*
    };
    const activePointers = V5.pointers;

    /* ---------- A. システムオプション追加 ---------- */
    const _v5o_createDefaultSystemOptions = createDefaultSystemOptions;
    createDefaultSystemOptions = function () {
      const o = _v5o_createDefaultSystemOptions.apply(this, arguments);
      if (typeof o.applePencilOnlyDraw !== 'boolean') o.applePencilOnlyDraw = false;
      return o;
    };

    function v5SyncPencilUi() {
      const on = !!AppState.systemOptions.applePencilOnlyDraw;
      const btn = document.getElementById('btn-editor-pencil-only');
      if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      const cb = document.getElementById('opt-applePencilOnlyDraw');
      if (cb) cb.checked = on;
    }

    function v5SetPencilOnly(on, notify = true) {
      AppState.systemOptions.applePencilOnlyDraw = !!on;
      saveState();
      v5SyncPencilUi();
      if (notify) {
        showSnackbar(on
          ? 'Apple Pencilのみ描画：ON（指は常にパン／ズーム）'
          : 'Apple Pencilのみ描画：OFF（指でも描画できます）');
      }
    }

    const _v5o_syncSystemOptionsModalUI = syncSystemOptionsModalUI;
    syncSystemOptionsModalUI = function () {
      const r = _v5o_syncSystemOptionsModalUI.apply(this, arguments);
      v5SyncPencilUi();
      return r;
    };

    /* ---------- B. ズーム＆パン基盤 ---------- */
    function v5ClampZoom(z) { return Math.max(0.5, Math.min(3.0, z)); }
    function v5Touches() { return Array.from(V5.pointers.values()).filter((p) => p.type === 'touch'); }
    function v5PenDown() { return Array.from(V5.pointers.values()).some((p) => p.type === 'pen'); }

    /**
     * (cx,cy)[画面座標]の下にある用紙上の点を固定したままズームし、同時にその点が (nx,ny) へ来るようスクロール補正する。
     * ピンチ中心基準のズーム＋2本指中点の移動量によるパンを1回で実現。
     */
    function v5ZoomAround(cx, cy, newZoom, nx = cx, ny = cy) {
      const vp = document.getElementById('editor-viewport');
      const stage = document.getElementById('editor-paper-stage');
      if (!vp || !stage) return;
      const z0 = AppState.editorUi.zoom || 1;
      const z1 = v5ClampZoom(newZoom);
      const r0 = stage.getBoundingClientRect();
      const sx = (cx - r0.left) / z0;
      const sy = (cy - r0.top) / z0;
      if (Math.abs(z1 - z0) > 0.0005) {
        AppState.editorUi.zoom = z1;
        renderEditorCanvas();
      }
      const r1 = stage.getBoundingClientRect();
      vp.scrollLeft += r1.left + sx * z1 - nx;
      vp.scrollTop += r1.top + sy * z1 - ny;
    }

    function v5CommitZoom() {
      saveState();
      try { renderEditorToolbar(); } catch (_) { /* noop */ }
    }

    /** 描きかけ・選択途中・ドラッグ途中の操作を即時破棄（誤描画防止） */
    function v5CancelDrawing() {
      try {
        const S = Step4State;
        if (S.isErasing && S.eraserDidErase && S.eraserPreSnapshot) {
          pushEditorUndoSnapshot(S.eraserPreSnapshot);   // 消去済みぶんはUndo可能な状態で確定
          saveState();
        }
        S.isDrawing = false;
        S.draftStroke = null;
        S.isErasing = false;
        S.eraserPreSnapshot = null;
        S.eraserDidErase = false;
        S.eraserCursor = null;
        S.isSelectingArea = false;
        S.lassoPoints = [];
        S.selectRect = null;
        if (S.isMovingSelection && S.moveOrigStrokesMap) {
          const page = getActiveEditorPage();
          (page?.strokes || []).forEach((s) => {
            const orig = S.moveOrigStrokesMap.get(s.id);
            if (orig) s.points.forEach((p, i) => { if (orig[i]) { p.x = orig[i].x; p.y = orig[i].y; } });
          });
        }
        S.isMovingSelection = false;
        S.moveStartPt = null;
        S.moveOrigStrokesMap = null;
        S.movePreSnapshot = null;
        S.moveDidTranslate = false;
        S.activePointerId = null;
      } catch (e) { console.warn('[v5] cancel step4', e); }
      try {
        const R = EditorRuntime;
        if (R.movingTarget && R.moveDidDrag === false) { /* 位置は未変更 */ }
        if (R.movingTarget && R.moveDidDrag) {
          R.movingTarget.obj.x = R.movingTarget.origX;
          R.movingTarget.obj.y = R.movingTarget.origY;
        }
        R.movingTarget = null;
        R.movePreSnapshot = null;
        R.moveDidDrag = false;
        R.isPanning = false;
        R.isLaserActive = false;
        if (typeof Step5State !== 'undefined') Step5State.transformOp = null;
      } catch (e) { console.warn('[v5] cancel runtime', e); }
      document.getElementById('editor-viewport')?.classList.remove('cursor-grabbing');
      try { renderEditorCanvas(); } catch (_) { /* noop */ }
    }

    function v5Metrics(list) {
      const a = list[0];
      const b = list[1];
      if (!b) return { x: a.x, y: a.y, d: 0 };
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    }

    function v5Rebase() {
      const list = v5Touches();
      if (!list.length || !V5.g) return;
      const m = v5Metrics(list);
      V5.g.lastCenter = { x: m.x, y: m.y };
      V5.g.lastDist = list.length >= 2 ? m.d : 0;
    }

    function v5BeginGesture() {
      if (!V5.g || !V5.g.active) {
        cancelAnimationFrame(V5.zoomAnim);
        v5CancelDrawing();
        V5.g = { active: true, lastCenter: null, lastDist: 0 };
      }
      v5Rebase();
    }

    function v5EndGesture() {
      cancelAnimationFrame(V5.raf);
      V5.g = null;
      v5CommitZoom();
    }

    function v5GestureFrame() {
      V5.raf = 0;
      const g = V5.g;
      const list = v5Touches();
      if (!g || !g.active || !list.length || !g.lastCenter) return;
      const m = v5Metrics(list);
      const z = AppState.editorUi.zoom || 1;
      let nz = z;
      if (list.length >= 2 && g.lastDist > 4 && m.d > 4) nz = z * (m.d / g.lastDist);
      v5ZoomAround(g.lastCenter.x, g.lastCenter.y, nz, m.x, m.y);
      g.lastCenter = { x: m.x, y: m.y };
      g.lastDist = list.length >= 2 ? m.d : 0;
    }

    function v5AnimateZoom(cx, cy, target) {
      cancelAnimationFrame(V5.zoomAnim);
      const z0 = AppState.editorUi.zoom || 1;
      const t0 = performance.now();
      const step = (now) => {
        const k = Math.min(1, (now - t0) / 220);
        const e = 1 - Math.pow(1 - k, 3);
        v5ZoomAround(cx, cy, z0 + (target - z0) * e);
        if (k < 1) V5.zoomAnim = requestAnimationFrame(step);
        else v5CommitZoom();
      };
      V5.zoomAnim = requestAnimationFrame(step);
    }

    /* ---------- C. ポインター処理（capture相で既存ハンドラより先に判定） ---------- */
    function v5OnPointerDown(e) {
      if (AppState.currentView !== 'editor' || e.pointerType === 'mouse') return;
      const now = performance.now();
      V5.pointers.forEach((p, id) => { if (now - p.t > 6000) V5.pointers.delete(id); });   // 取りこぼし掃除
      V5.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, type: e.pointerType, t: now, t0: now });

      const vp = e.currentTarget;
      if (e.pointerType === 'pen') {
        // ペンが触れたら、先に始まっていた手のひら由来のパン／ズームは破棄
        if (V5.g && V5.g.active) { V5.g = null; cancelAnimationFrame(V5.raf); }
        return;
      }
      if (e.pointerType !== 'touch') return;

      if (v5PenDown()) {          // パームリジェクション：ペン使用中の指は完全無視
        e.stopImmediatePropagation();
        return;
      }
      const tool = AppState.editorUi.activeTool || 'view';
      const drawTool = tool === 'pen' || tool === 'eraser' || tool === 'select';
      const pencilOnly = !!AppState.systemOptions.applePencilOnlyDraw && drawTool;

      if (v5Touches().length >= 2 || pencilOnly || (V5.g && V5.g.active)) {
        v5BeginGesture();
        e.stopImmediatePropagation();
        try { vp.setPointerCapture(e.pointerId); } catch (_) { /* noop */ }
      }
    }

    function v5OnPointerMove(e) {
      const p = V5.pointers.get(e.pointerId);
      if (p) { p.x = e.clientX; p.y = e.clientY; p.t = performance.now(); }
      if (e.pointerType !== 'touch') return;
      if (v5PenDown()) { e.stopImmediatePropagation(); return; }
      if (V5.g && V5.g.active) {
        e.stopImmediatePropagation();
        if (!V5.raf) V5.raf = requestAnimationFrame(v5GestureFrame);
      }
    }

    function v5OnPointerUp(e) {
      const p = V5.pointers.get(e.pointerId);
      V5.pointers.delete(e.pointerId);
      if (e.pointerType !== 'touch') return;

      if (V5.g && V5.g.active) {
        e.stopImmediatePropagation();
        if (v5Touches().length === 0) v5EndGesture(); else v5Rebase();
        return;
      }
      if (!p || e.type !== 'pointerup') return;

      // ダブルタップズーム（見る／動かす）
      const tool = AppState.editorUi.activeTool || 'view';
      if (tool !== 'view' && tool !== 'move') { V5.lastTap = null; return; }
      const now = performance.now();
      const moved = Math.hypot(e.clientX - p.sx, e.clientY - p.sy);
      if (moved > 12 || now - p.t0 > 400) { V5.lastTap = null; return; }
      const lt = V5.lastTap;
      if (lt && now - lt.t < 350 && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < 40) {
        V5.lastTap = null;
        const z = AppState.editorUi.zoom || 1;
        v5AnimateZoom(e.clientX, e.clientY, z < 1.3 ? 1.6 : 1.0);
      } else {
        V5.lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
    }

    /* ---------- D. トラックパッド / Safari ジェスチャー ---------- */
    function v5OnWheel(e) {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      let dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      dy = Math.max(-30, Math.min(30, dy));
      const base = V5.wheelPending ? V5.wheelPending.z : (AppState.editorUi.zoom || 1);
      V5.wheelPending = { z: v5ClampZoom(base * Math.exp(-dy * 0.012)), x: e.clientX, y: e.clientY };
      if (!V5.raf) {
        V5.raf = requestAnimationFrame(() => {
          V5.raf = 0;
          const w = V5.wheelPending;
          V5.wheelPending = null;
          if (w) v5ZoomAround(w.x, w.y, w.z);
        });
      }
      clearTimeout(V5.wheelTimer);
      V5.wheelTimer = setTimeout(v5CommitZoom, 250);
    }

    function v5BindGestureEvents() {
      // iPad Safari：ページ全体のピンチズームを抑止（エディタ内のズームは独自実装）
      ['gesturestart', 'gesturechange', 'gestureend'].forEach((n) => {
        document.addEventListener(n, (e) => e.preventDefault(), { passive: false });
      });
      // トラックパッド（タッチ無し）の gesture* はエディタ上でポインター基準ズームに利用
      const vp = document.getElementById('editor-viewport');
      vp?.addEventListener('gesturestart', (e) => {
        if (v5Touches().length) return;
        V5.gesture = { z: AppState.editorUi.zoom || 1 };
      });
      vp?.addEventListener('gesturechange', (e) => {
        if (!V5.gesture || v5Touches().length) return;
        v5ZoomAround(e.clientX, e.clientY, V5.gesture.z * e.scale);
      });
      vp?.addEventListener('gestureend', () => { if (V5.gesture) { V5.gesture = null; v5CommitZoom(); } });
    }

    /* ---------- E. ホーム「＋」メニュー → PDF / 画像からノート作成 ---------- */
    function v5ToggleHomeMenu(force) {
      const menu = document.getElementById('v5-home-add-menu');
      const btn = document.getElementById('btn-topbar-new-note');
      if (!menu || !btn) return;
      const show = typeof force === 'boolean' ? force : menu.classList.contains('hidden');
      if (show) {
        const r = btn.getBoundingClientRect();
        menu.style.top = `${Math.round(r.bottom + 6)}px`;
        menu.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`;
        menu.style.left = 'auto';
      }
      menu.classList.toggle('hidden', !show);
    }

    /** 新規ノートを現在のフォルダ規則で追加し、エディタで開く */
    function v5CreateNoteWithPages(baseTitle, pages) {
      const nowInfo = formatNowTimestamp(new Date());
      let folderId = AppState.selectedFolderId;
      const fNode = findFolderById(folderId);
      if (!fNode || fNode.id === 'calendar' || fNode.disabled || fNode.id === 'sharedbox' || /archive/i.test(String(fNode.id))) {
        folderId = 'mybox';
      }
      const base = (baseTitle || nowInfo.dateKey).trim() || nowInfo.dateKey;
      let title = base;
      let n = 2;
      while (AppState.notes.some((x) => x.title === title && x.folderId === folderId)) { title = `${base} (${n})`; n += 1; }

      const note = {
        id: generateId('note'),
        title,
        folderId,
        updatedAt: nowInfo.updatedAt,
        dateKey: nowInfo.dateKey,
        cloudSynced: true,
        isSharedLesson: folderId.startsWith('shared_'),
        submitted: false,
        pages,
      };
      pages.forEach((p) => v4EnsureLayers(p));
      AppState.notes.unshift(note);
      AppState.editorUi.activeLayerId = 'student';      // 書き込み先は「自分のノート」
      saveState();
      renderHomeView();
      openNoteEditor(note.id);
      AppState.editorUi.activeLayerId = 'student';
      return note;
    }

    function v5MakeBgPage(src, srcW, srcH) {
      const landscape = srcW > srcH;
      const W = landscape ? 840 : 600;
      const H = landscape ? 600 : 840;
      const fit = Math.min(W / srcW, H / srcH);
      const dw = srcW * fit;
      const dh = srcH * fit;
      const pg = createEmptyPage({ orientation: landscape ? 'landscape' : 'portrait' });
      v4EnsureLayers(pg);
      pg.layers.bg.locked = true;
      pg.images.push({
        id: generateId('img'), x: (W - dw) / 2, y: (H - dh) / 2, width: dw, height: dh,
        src, rotation: 0, layerId: 'bg',
      });
      return pg;
    }

    async function v5CreateNoteFromPdf(file) {
      if (!file) return;
      if (!(await v4EnsurePdfJs())) return;
      const MSG = 'PDFを読み込んでノートを作成中...';
      showStep6WaitOverlay(MSG);
      try {
        const buf = await file.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
        const total = pdf.numPages;
        // localStorage 容量を考慮し、ページ数に応じて解像度を調整
        const longSide = total <= 5 ? 1700 : total <= 15 ? 1400 : 1100;
        const pages = [];
        for (let i = 1; i <= total; i++) {
          showStep6WaitOverlay(`${MSG} (${i} / ${total})`);
          const pg = await pdf.getPage(i);
          const v1 = pg.getViewport({ scale: 1 });
          const vp = pg.getViewport({ scale: Math.min(3, longSide / Math.max(v1.width, v1.height)) });
          const cv = document.createElement('canvas');
          cv.width = Math.ceil(vp.width);
          cv.height = Math.ceil(vp.height);
          const cctx = cv.getContext('2d');
          cctx.fillStyle = '#FFFFFF';
          cctx.fillRect(0, 0, cv.width, cv.height);
          await pg.render({ canvasContext: cctx, viewport: vp }).promise;
          const src = cv.toDataURL('image/jpeg', 0.8);
          cv.width = cv.height = 0;
          pages.push(v5MakeBgPage(src, v1.width, v1.height));
          await new Promise((r) => setTimeout(r, 0));
        }
        if (!pages.length) throw new Error('no pages');
        const note = v5CreateNoteWithPages(file.name.replace(/\.pdf$/i, ''), pages);
        showSnackbar(`「${note.title}」を作成しました（${pages.length}ページ・背景レイヤーはロック済み）`, { duration: 4500 });
      } catch (err) {
        console.error('[v5] PDF→note failed', err);
        showSnackbar('PDFからノートを作成できませんでした（壊れた／パスワード付きファイルの可能性があります）。');
      } finally {
        hideStep6WaitOverlay();
      }
    }

    function v5CreateNoteFromImage(file) {
      if (!file) return;
      const reader = new FileReader();
      showStep6WaitOverlay('画像を読み込んでノートを作成中...');
      reader.onerror = () => { hideStep6WaitOverlay(); showSnackbar('画像を読み込めませんでした。'); };
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => { hideStep6WaitOverlay(); showSnackbar('画像を読み込めませんでした。'); };
        img.onload = () => {
          try {
            const max = 1700;
            const ratio = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
            const cv = document.createElement('canvas');
            cv.width = Math.round(img.naturalWidth * ratio);
            cv.height = Math.round(img.naturalHeight * ratio);
            const c = cv.getContext('2d');
            c.fillStyle = '#FFFFFF';
            c.fillRect(0, 0, cv.width, cv.height);
            c.drawImage(img, 0, 0, cv.width, cv.height);
            const src = cv.toDataURL('image/jpeg', 0.85);
            const page = v5MakeBgPage(src, img.naturalWidth, img.naturalHeight);
            const note = v5CreateNoteWithPages(file.name.replace(/\.[^.]+$/, ''), [page]);
            showSnackbar(`「${note.title}」を作成しました`);
          } catch (err) {
            console.error('[v5] image→note failed', err);
            showSnackbar('画像からノートを作成できませんでした。');
          } finally {
            hideStep6WaitOverlay();
          }
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    }

    // 既存の「PDFを読み込む」（v4）：ホーム画面では新規ノート作成フローへ統一
    const _v5o_v4ImportPdfFile = v4ImportPdfFile;
    v4ImportPdfFile = function (file) {
      if (AppState.currentView !== 'editor') return v5CreateNoteFromPdf(file);
      return _v5o_v4ImportPdfFile.apply(this, arguments);
    };

    // ホームのサムネイル：画像（PDF背景）を用紙→画像→手書き→文字の順で正しく重ね、非表示レイヤーも反映
    const _v5o_drawNoteThumbnail = drawNoteThumbnail;
    drawNoteThumbnail = function (canvas, note) {
      const p0 = note && note.pages && note.pages[0];
      if (!canvas || !p0 || !(p0.images || []).length) return _v5o_drawNoteThumbnail.apply(this, arguments);
      _v5o_drawNoteThumbnail.call(this, canvas, { ...note, pages: [{ ...p0, images: [] }] });   // 用紙のみ即時描画
      const w = canvas.width;
      const h = canvas.height;
      const { width: bw } = getPageLogicalSize(p0);
      renderCompositePageToCanvas(p0, w / bw).then((c) => {
        const ctx = canvas.getContext('2d');
        if (ctx && canvas.width === w && canvas.height === h) ctx.drawImage(c, 0, 0, w, h);
      }).catch(() => { /* noop */ });
    };

    /* ---------- F. 初期化（initApp から呼び出し） ---------- */
    function initV5Features() {
      try {
        if (typeof AppState.systemOptions.applePencilOnlyDraw !== 'boolean') AppState.systemOptions.applePencilOnlyDraw = false;

        // viewport-fit=cover（セーフエリア有効化）／ホーム画面追加（PWA）メタ
        const mv = document.querySelector('meta[name="viewport"]');
        if (mv && !/viewport-fit/.test(mv.content)) mv.content += ', viewport-fit=cover';
        [['apple-mobile-web-app-capable', 'yes'], ['mobile-web-app-capable', 'yes'],
         ['apple-mobile-web-app-status-bar-style', 'default'], ['apple-mobile-web-app-title', 'AmiMoji']].forEach(([n, c]) => {
          if (!document.querySelector(`meta[name="${n}"]`)) {
            const m = document.createElement('meta'); m.name = n; m.content = c; document.head.appendChild(m);
          }
        });

        // マルチタッチ：#editor-viewport へ capture 相で登録（既存ハンドラより先に実行）
        const vp = document.getElementById('editor-viewport');
        if (vp) {
          vp.addEventListener('pointerdown', v5OnPointerDown, true);
          vp.addEventListener('pointermove', v5OnPointerMove, true);
          vp.addEventListener('pointerup', v5OnPointerUp, true);
          vp.addEventListener('pointercancel', v5OnPointerUp, true);
          vp.addEventListener('wheel', v5OnWheel, { capture: true, passive: false });
        }
        v5BindGestureEvents();

        // Apple Pencil のみ描画
        document.getElementById('btn-editor-pencil-only')?.addEventListener('click', () => {
          v5SetPencilOnly(!AppState.systemOptions.applePencilOnlyDraw);
        });
        document.getElementById('opt-applePencilOnlyDraw')?.addEventListener('change', (e) => {
          v5SetPencilOnly(e.target.checked, false);
        });
        v5SyncPencilUi();

        // ホーム「＋」メニュー（body 直下へ移動して editor-view の hidden 影響を回避）
        const menu = document.getElementById('v5-home-add-menu');
        if (menu) document.body.appendChild(menu);
        document.addEventListener('click', (e) => {
          const t = e.target;
          if (t.closest && t.closest('#btn-topbar-new-note')) {
            e.preventDefault();
            e.stopPropagation();          // 既存の即時作成ハンドラを抑止
            v5ToggleHomeMenu();
            return;
          }
          const it = t.closest && t.closest('[data-v5-home]');
          if (it) {
            v5ToggleHomeMenu(false);
            const k = it.dataset.v5Home;
            if (k === 'blank') createNewNote();
            else if (k === 'pdf') document.getElementById('v5-note-pdf-input')?.click();
            else if (k === 'image') document.getElementById('v5-note-image-input')?.click();
            return;
          }
          if (menu && !menu.classList.contains('hidden')) v5ToggleHomeMenu(false);
        }, true);
        window.addEventListener('resize', () => v5ToggleHomeMenu(false));
        document.getElementById('v5-note-pdf-input')?.addEventListener('change', (e) => {
          const f = e.target.files && e.target.files[0];
          e.target.value = '';
          if (f) v5CreateNoteFromPdf(f);
        });
        document.getElementById('v5-note-image-input')?.addEventListener('change', (e) => {
          const f = e.target.files && e.target.files[0];
          e.target.value = '';
          if (f) v5CreateNoteFromImage(f);
        });
      } catch (err) {
        console.error('[v5] init failed', err);
      }
    }

