    /* =========================================================================
       [v4.0 第1回] 3層レイヤー / ページ管理強化 / PDF読込・書出 / カメラ撮影
       ※ initApp() 直前に挿入。既存関数は「ラップ」して拡張し、AppState 構造は後方互換のまま
         （追加フィールド: page.layers / object.layerId / editorUi.activeLayerId のみ）
       ========================================================================= */
    const V4 = {
      LAYERS: [
        { id: 'bg', name: '背景・プリント', sub: 'PDF・配布プリント' },
        { id: 'teacher', name: '先生板書', sub: '先生の書き込み' },
        { id: 'student', name: '自分のノート', sub: 'あなたの書き込み' },
      ],
      sw: null,          // 描画中の一時フィルタ状態 { page, orig }
      curAlpha: 1,       // レイヤー不透明度（テキスト・画像描画用）
      cam: { stream: null, facing: 'environment' },
      PDFJS_URL: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
      PDFJS_WORKER: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
      JSPDF_URL: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
    };

    /* ---------- A. レイヤー基盤 ---------- */
    function v4DefaultLayers() {
      const o = {};
      V4.LAYERS.forEach((l) => { o[l.id] = { visible: true, locked: false, opacity: 1.0 }; });
      return o;
    }

    function v4LayerIdValid(id) {
      return V4.LAYERS.some((l) => l.id === id);
    }

    function v4LayerOf(obj) {
      return obj && v4LayerIdValid(obj.layerId) ? obj.layerId : 'student';
    }

    function v4LayerName(id) {
      return (V4.LAYERS.find((l) => l.id === id) || {}).name || id;
    }

    function v4ActiveLayerId() {
      const id = AppState?.editorUi?.activeLayerId;
      return v4LayerIdValid(id) ? id : 'student';
    }

    /** ページに layers を補完。layers 未保持（旧データ）の場合は既存オブジェクトを 'student' 扱いで明示タグ付け */
    function v4EnsureLayers(page) {
      if (!page) return v4DefaultLayers();
      const fresh = !page.layers || typeof page.layers !== 'object';
      if (fresh) page.layers = {};
      V4.LAYERS.forEach((l) => {
        const cur = page.layers[l.id] || {};
        const op = Number(cur.opacity);
        page.layers[l.id] = {
          visible: cur.visible !== false,
          locked: !!cur.locked,
          opacity: Number.isFinite(op) ? Math.max(0, Math.min(1, op)) : 1.0,
        };
      });
      if (fresh) {
        ['strokes', 'texts', 'images'].forEach((k) => {
          (page[k] || []).forEach((o) => { if (!v4LayerIdValid(o.layerId)) o.layerId = 'student'; });
        });
      }
      return page.layers;
    }

    /** layerId 未設定の新規オブジェクトへ現在の書き込み先レイヤーを付与 */
    function v4StampPage(page) {
      if (!page) return;
      const act = v4ActiveLayerId();
      ['strokes', 'texts', 'images'].forEach((k) => {
        (page[k] || []).forEach((o) => { if (!v4LayerIdValid(o.layerId)) o.layerId = act; });
      });
    }

    function v4NormalizeAll() {
      (AppState.notes || []).forEach((n) => (n.pages || []).forEach((p) => v4EnsureLayers(p)));
      if (AppState.editorUi && !v4LayerIdValid(AppState.editorUi.activeLayerId)) {
        AppState.editorUi.activeLayerId = 'student';
      }
    }

    function v4SafeActivePage() {
      try { return getActiveEditorPage(); } catch (_) { return null; }
    }

    /** 書き込み先レイヤーがロック／非表示なら true（メッセージ表示） */
    function v4WriteBlocked(showMsg = true) {
      const page = v4SafeActivePage();
      if (!page) return false;
      const L = v4EnsureLayers(page);
      const id = v4ActiveLayerId();
      const st = L[id];
      if (!st.visible || st.locked) {
        if (showMsg) {
          showSnackbar(`「${v4LayerName(id)}」が${st.locked ? 'ロック' : '非表示'}中のため書き込めません。レイヤーパネルで変更してください。`);
        }
        return true;
      }
      return false;
    }

    function v4IsObjBlocked(obj) {
      const page = v4SafeActivePage();
      if (!page) return false;
      const st = v4EnsureLayers(page)[v4LayerOf(obj)];
      return !st.visible || st.locked;
    }

    /* ---------- B. 描画時フィルタ（非表示スキップ＋不透明度） ---------- */
    function v4Swap(page, withFade) {
      const L = v4EnsureLayers(page);
      v4StampPage(page);
      const orig = { strokes: page.strokes, texts: page.texts, images: page.images };
      const vis = (o) => L[v4LayerOf(o)].visible;
      const fade = (o) => L[v4LayerOf(o)].opacity;
      const hook = (arr) => {
        if (!withFade || !arr.some((o) => fade(o) < 1)) return arr;
        arr.forEach = function (cb, thisArg) {
          Array.prototype.forEach.call(this, (o, i, a) => {
            V4.curAlpha = fade(o);
            try { cb.call(thisArg, o, i, a); } finally { V4.curAlpha = 1; }
          });
        };
        return arr;
      };
      page.strokes = (orig.strokes || []).filter(vis).map((s) => {
        const op = fade(s);
        return op < 1 ? { ...s, opacity: (typeof s.opacity === 'number' ? s.opacity : 1) * op } : s;
      });
      page.texts = hook((orig.texts || []).filter(vis));
      page.images = hook((orig.images || []).filter(vis));
      V4.sw = { page, orig };
    }

    function v4Unswap() {
      if (!V4.sw) return;
      const { page, orig } = V4.sw;
      page.strokes = orig.strokes;
      page.texts = orig.texts;
      page.images = orig.images;
      V4.sw = null;
    }

    // saveState：描画中に呼ばれても本来の配列を保存する／保存前に新規オブジェクトへレイヤー付与
    const _v4o_saveState = saveState;
    saveState = function () {
      if (V4.sw) {
        const { page } = V4.sw;
        const cur = { strokes: page.strokes, texts: page.texts, images: page.images };
        const sw = V4.sw;
        page.strokes = sw.orig.strokes; page.texts = sw.orig.texts; page.images = sw.orig.images;
        try { return _v4o_saveState.apply(this, arguments); } finally {
          page.strokes = cur.strokes; page.texts = cur.texts; page.images = cur.images;
        }
      }
      try {
        const p = v4SafeActivePage();
        if (p && AppState.currentView === 'editor') { v4EnsureLayers(p); v4StampPage(p); }
      } catch (_) { /* noop */ }
      return _v4o_saveState.apply(this, arguments);
    };

    // 保存データ読み込み時に layers / layerId を自動補完
    const _v4o_loadState = loadState;
    loadState = function () {
      const r = _v4o_loadState.apply(this, arguments);
      try { v4NormalizeAll(); } catch (e) { console.warn('[v4] layer normalize failed', e); }
      return r;
    };

    // 新規ページは layers 付きで生成
    const _v4o_createEmptyPage = createEmptyPage;
    createEmptyPage = function () {
      const p = _v4o_createEmptyPage.apply(this, arguments);
      p.layers = v4DefaultLayers();
      return p;
    };

    // 用紙描画スキップ（レイヤー別合成用の内部フラグ）
    const _v4o_renderPaperTemplate = renderPaperTemplate;
    renderPaperTemplate = function (ctx, w, h, paper) {
      if (paper && paper.__v4skip) return;
      return _v4o_renderPaperTemplate.apply(this, arguments);
    };

    // エディタ描画
    const _v4o_renderEditorCanvas = renderEditorCanvas;
    renderEditorCanvas = function () {
      if (V4.sw) return _v4o_renderEditorCanvas.apply(this, arguments);
      const page = v4SafeActivePage();
      if (!page) return _v4o_renderEditorCanvas.apply(this, arguments);

      try { pruneEmptyTextBoxes(); } catch (_) { /* noop */ }   // 差し替え前に実行（内部で配列を再代入するため）
      const origPrune = pruneEmptyTextBoxes;
      pruneEmptyTextBoxes = function () { return false; };

      const L = v4EnsureLayers(page);
      const fading = V4.LAYERS.some((l) => L[l.id].visible && L[l.id].opacity < 1);
      v4Swap(page, true);

      const mc = document.getElementById('editor-main-canvas');
      const ctx = mc ? mc.getContext('2d') : null;
      const protoSave = CanvasRenderingContext2D.prototype.save;
      if (ctx && fading) {
        ctx.save = function () {
          protoSave.call(this);
          if (V4.curAlpha !== 1) this.globalAlpha = this.globalAlpha * V4.curAlpha;
        };
      }
      try {
        return _v4o_renderEditorCanvas.apply(this, arguments);
      } finally {
        if (ctx && fading) delete ctx.save;
        pruneEmptyTextBoxes = origPrune;
        v4Unswap();
      }
    };

    // DOMオブジェクト層（文字ボックス・画像ハンドル）：非表示は除外、ロック中は操作不可
    const _v4o_renderStep5ObjectsLayer = renderStep5ObjectsLayer;
    renderStep5ObjectsLayer = function () {
      const page = v4SafeActivePage();
      let own = false;
      if (page && !V4.sw) { v4Swap(page, false); own = true; }
      try {
        _v4o_renderStep5ObjectsLayer.apply(this, arguments);
      } finally {
        if (own) v4Unswap();
      }
      try {
        const layer = document.getElementById('editor-objects-layer');
        if (!page || !layer) return;
        const L = v4EnsureLayers(page);
        const src = V4.sw ? V4.sw.orig : page;
        (src.texts || []).forEach((t) => {
          if (L[v4LayerOf(t)].locked) {
            layer.querySelectorAll(`[data-step5-textbox="${CSS.escape(t.id)}"]`).forEach((el) => { el.style.display = 'none'; });
          }
        });
        (src.images || []).forEach((im) => {
          if (L[v4LayerOf(im)].locked) {
            layer.querySelectorAll(`[data-step5-image-id="${CSS.escape(im.id)}"]`).forEach((el) => { el.style.display = 'none'; });
          }
        });
      } catch (e) { console.warn('[v4] objects-layer post process', e); }
    };

    // 合成（PNG / 印刷 / PDF）：非表示スキップ＋不透明度を反映
    const _v4o_renderCompositePageToCanvas = renderCompositePageToCanvas;
    renderCompositePageToCanvas = async function (page, scale = 2.0) {
      if (!page) return _v4o_renderCompositePageToCanvas.call(this, page, scale);
      const L = v4EnsureLayers(page);
      const visibleIds = V4.LAYERS.filter((l) => L[l.id].visible).map((l) => l.id);
      const pick = (ids) => ({
        ...page,
        strokes: (page.strokes || []).filter((o) => ids.includes(v4LayerOf(o))),
        texts: (page.texts || []).filter((o) => ids.includes(v4LayerOf(o))),
        images: (page.images || []).filter((o) => ids.includes(v4LayerOf(o))),
      });
      const anyFade = visibleIds.some((id) => L[id].opacity < 1);
      if (!anyFade) return _v4o_renderCompositePageToCanvas.call(this, pick(visibleIds), scale);

      const base = await _v4o_renderCompositePageToCanvas.call(this, { ...page, strokes: [], texts: [], images: [] }, scale);
      const bctx = base.getContext('2d');
      for (const id of visibleIds) {
        const p = pick([id]);
        if (!p.strokes.length && !p.texts.length && !p.images.length) continue;
        p.paper = { ...(page.paper || {}), __v4skip: true };
        const c = await _v4o_renderCompositePageToCanvas.call(this, p, scale);
        bctx.save();
        bctx.globalAlpha = L[id].opacity;
        bctx.drawImage(c, 0, 0);
        bctx.restore();
      }
      return base;
    };

    /* ---------- C. ロック保護（消しゴム・選択・動かす・書き込み） ---------- */
    const _v4o_isStrokeHitByPoint = isStrokeHitByPoint;
    isStrokeHitByPoint = function (stroke) {
      if (v4IsObjBlocked(stroke)) return false;
      return _v4o_isStrokeHitByPoint.apply(this, arguments);
    };

    const _v4o_getStrokeSamplePoints = getStrokeSamplePoints;
    getStrokeSamplePoints = function (stroke) {
      if (v4IsObjBlocked(stroke)) return [];
      return _v4o_getStrokeSamplePoints.apply(this, arguments);
    };

    hitTestMovableObject = function (pt) {
      const page = getActiveEditorPage();
      if (!page) return null;
      const L = v4EnsureLayers(page);
      const ok = (o) => { const s = L[v4LayerOf(o)]; return s.visible && !s.locked; };
      const texts = page.texts || [];
      for (let i = texts.length - 1; i >= 0; i--) {
        const t = texts[i];
        if (!ok(t)) continue;
        const x = t.x || 40, y = t.y || 40, w = t.width || 240, h = t.height || 80;
        if (pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h) {
          return { kind: 'text', obj: t, origX: x, origY: y };
        }
      }
      const images = page.images || [];
      for (let i = images.length - 1; i >= 0; i--) {
        const img = images[i];
        if (!ok(img)) continue;
        const x = img.x ?? 40, y = img.y ?? 40, w = img.width ?? 200, h = img.height ?? 150;
        if (pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h) {
          return { kind: 'image', obj: img, origX: x, origY: y };
        }
      }
      return null;
    };

    const _v4o_handleStep4PointerDown = handleStep4PointerDown;
    handleStep4PointerDown = function (e) {
      if (AppState.editorUi.activeTool === 'pen' && v4WriteBlocked()) return;
      return _v4o_handleStep4PointerDown.apply(this, arguments);
    };

    const _v4o_createTextBoxAt = createTextBoxAt;
    createTextBoxAt = function () {
      if (v4WriteBlocked()) return null;
      return _v4o_createTextBoxAt.apply(this, arguments);
    };

    // Undo/Redo でレイヤー設定が巻き戻らないよう保持
    function v4KeepLayersAround(fn) {
      return function () {
        const note = getActiveEditorNote();
        const idx = AppState.editorUi.activePageIndex;
        const p = v4SafeActivePage();
        const keep = p && p.layers ? deepClone(p.layers) : null;
        const r = fn.apply(this, arguments);
        try {
          const np = note && note.pages ? note.pages[idx] : null;
          if (keep && np) { np.layers = keep; renderEditorCanvas(); }
        } catch (_) { /* noop */ }
        return r;
      };
    }
    performEditorUndo = v4KeepLayersAround(performEditorUndo);
    performEditorRedo = v4KeepLayersAround(performEditorRedo);

    /* ---------- D. レイヤーパネル ---------- */
    function v4ToggleLayerPanel(force) {
      const panel = document.getElementById('v4-layer-panel');
      if (!panel) return;
      const show = typeof force === 'boolean' ? force : panel.classList.contains('hidden');
      panel.classList.toggle('hidden', !show);
      if (show) v4RenderLayerPanel();
    }

    function v4RenderLayerPanel() {
      const host = document.getElementById('v4-layer-rows');
      const page = v4SafeActivePage();
      if (!host || !page) return;
      const L = v4EnsureLayers(page);
      const act = v4ActiveLayerId();
      const order = ['student', 'teacher', 'bg'];
      host.innerHTML = order.map((id) => {
        const def = V4.LAYERS.find((l) => l.id === id);
        const st = L[id];
        const pct = Math.round(st.opacity * 100);
        return `
          <div class="v4-layer-row ${act === id ? 'is-target' : ''}" data-layer="${id}">
            <input type="radio" name="v4-layer-target" data-v4-target="${id}" ${act === id ? 'checked' : ''} aria-label="${def.name}に書き込む" />
            <div class="v4-layer-name" data-v4-name="${id}">${def.name}<span class="v4-layer-sub">${def.sub}</span></div>
            <button type="button" class="v4-layer-ico ${st.visible ? '' : 'is-off'}" data-v4-vis="${id}" title="${st.visible ? '表示中（クリックで非表示）' : '非表示（クリックで表示）'}" aria-label="表示切替">
              <span class="material-symbols-outlined">${st.visible ? 'visibility' : 'visibility_off'}</span>
            </button>
            <button type="button" class="v4-layer-ico ${st.locked ? 'is-off' : ''}" data-v4-lock="${id}" title="${st.locked ? 'ロック中（クリックで解除）' : '編集可（クリックでロック）'}" aria-label="ロック切替">
              <span class="material-symbols-outlined">${st.locked ? 'lock' : 'lock_open'}</span>
            </button>
            <div class="v4-layer-opacity">
              <span>不透明度</span>
              <input type="range" min="0" max="100" step="5" value="${pct}" data-v4-opacity="${id}" aria-label="${def.name}の不透明度" />
              <span class="v4-op-val">${pct}%</span>
            </div>
          </div>`;
      }).join('');
    }

    function v4OnLayerPanelClick(e) {
      const page = v4SafeActivePage();
      if (!page) return;
      const L = v4EnsureLayers(page);
      const tgt = e.target.closest('[data-v4-target],[data-v4-name],[data-v4-vis],[data-v4-lock]');
      if (!tgt) return;

      if (tgt.dataset.v4Target || tgt.dataset.v4Name) {
        AppState.editorUi.activeLayerId = tgt.dataset.v4Target || tgt.dataset.v4Name;
        saveState();
        v4RenderLayerPanel();
        v4WriteBlocked();
        return;
      }
      const visId = tgt.dataset.v4Vis;
      const lockId = tgt.dataset.v4Lock;
      const id = visId || lockId;
      if (visId) L[id].visible = !L[id].visible;
      if (lockId) L[id].locked = !L[id].locked;

      // 保護対象になったオブジェクトの選択状態を解除
      if ((visId && !L[id].visible) || (lockId && L[id].locked)) {
        try {
          if (typeof Step4State !== 'undefined') Step4State.selectedStrokeIds = [];
          if (typeof Step5State !== 'undefined') { Step5State.selectedTextId = null; Step5State.selectedImageId = null; }
          EditorRuntime.selectedMoveObjId = null;
        } catch (_) { /* noop */ }
      }
      saveState();
      v4RenderLayerPanel();
      renderEditorCanvas();
    }

    function v4OnLayerOpacityInput(e) {
      const el = e.target.closest('[data-v4-opacity]');
      if (!el) return;
      const page = v4SafeActivePage();
      if (!page) return;
      const L = v4EnsureLayers(page);
      L[el.dataset.v4Opacity].opacity = Math.max(0, Math.min(1, Number(el.value) / 100));
      const val = el.parentElement.querySelector('.v4-op-val');
      if (val) val.textContent = `${el.value}%`;
      renderEditorCanvas();
      if (e.type === 'change') saveState();
    }

    /* ---------- E. ページ一覧：複製／移動／削除 ---------- */
    function v4ReidPage(pg) {
      pg.id = generateId('page');
      (pg.strokes || []).forEach((o) => { o.id = generateId('stroke'); });
      (pg.texts || []).forEach((o) => { o.id = generateId('text'); });
      (pg.images || []).forEach((o) => { o.id = generateId('img'); });
      (pg.audios || []).forEach((o) => { o.id = generateId('audio'); });
      return pg;
    }

    function v4PageOp(op, idx) {
      const note = getActiveEditorNote();
      if (!note || !Array.isArray(note.pages) || !note.pages[idx]) return;
      const activePg = note.pages[AppState.editorUi.activePageIndex];

      if (op === 'dup') {
        const clone = v4ReidPage(deepClone(note.pages[idx]));
        note.pages.splice(idx + 1, 0, clone);
        AppState.editorUi.activePageIndex = idx + 1;
        showSnackbar(`ページ ${idx + 1} を複製しました`);
      } else if (op === 'left' || op === 'right') {
        const to = op === 'left' ? idx - 1 : idx + 1;
        if (to < 0 || to >= note.pages.length) return;
        const tmp = note.pages[idx];
        note.pages[idx] = note.pages[to];
        note.pages[to] = tmp;
        AppState.editorUi.activePageIndex = Math.max(0, note.pages.indexOf(activePg));
        showSnackbar(`ページを ${to + 1} 番目へ移動しました`);
      } else if (op === 'del') {
        if (note.pages.length <= 1) { showSnackbar('最後の1ページは削除できません'); return; }
        note.pages.splice(idx, 1);
        const ai = activePg ? note.pages.indexOf(activePg) : -1;
        AppState.editorUi.activePageIndex = ai >= 0 ? ai : Math.min(idx, note.pages.length - 1);
        showSnackbar(`ページ ${idx + 1} を削除しました`);
      }
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorAll();
      updateUndoRedoButtons();
      renderEditorPageModalGrid();
    }

    const _v4o_renderEditorPageModalGrid = renderEditorPageModalGrid;
    renderEditorPageModalGrid = function () {
      const r = _v4o_renderEditorPageModalGrid.apply(this, arguments);
      try {
        const grid = document.getElementById('editor-page-modal-grid');
        const note = getActiveEditorNote();
        if (!grid || !note) return r;
        const total = note.pages.length;
        Array.from(grid.children).forEach((card, idx) => {
          if (card.querySelector('.v4-page-actions')) return;
          card.querySelectorAll('[data-del-page-idx]').forEach((b) => { b.style.display = 'none'; });
          const row = document.createElement('div');
          row.className = 'v4-page-actions';
          const mk = (op, icon, title, extra = '', disabled = false) =>
            `<button type="button" data-v4-pg="${op}" title="${title}" aria-label="${title}" class="${extra}" ${disabled ? 'disabled' : ''}><span class="material-symbols-outlined">${icon}</span></button>`;
          row.innerHTML =
            mk('dup', 'content_copy', '複製') +
            mk('left', 'arrow_back', '前へ移動', '', idx === 0) +
            mk('right', 'arrow_forward', '後ろへ移動', '', idx === total - 1) +
            mk('del', 'delete', '削除', 'v4-danger', total <= 1);
          row.addEventListener('click', (e) => {
            const b = e.target.closest('[data-v4-pg]');
            e.stopPropagation();
            if (!b || b.disabled) return;
            v4PageOp(b.dataset.v4Pg, idx);
          });
          card.appendChild(row);
        });
      } catch (err) { console.warn('[v4] page grid decorate', err); }
      return r;
    };

    /* ---------- F. 外部ライブラリ（CDN）読込＋フォールバック ---------- */
    function v4LoadScript(url) {
      return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = url;
        s.async = true;
        s.onload = () => resolve();
        s.onerror = () => { s.remove(); reject(new Error('load failed: ' + url)); };
        document.head.appendChild(s);
      });
    }

    async function v4EnsurePdfJs(silent = false) {
      try {
        if (!window.pdfjsLib) await v4LoadScript(V4.PDFJS_URL);
        if (!window.pdfjsLib) throw new Error('pdfjsLib missing');
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = V4.PDFJS_WORKER;
        return true;
      } catch (err) {
        console.warn('[v4] pdf.js unavailable', err);
        if (!silent) showSnackbar('PDF読込ライブラリ（pdf.js）を読み込めませんでした。オンライン接続を確認して再度お試しください。', { duration: 6000 });
        return false;
      }
    }

    async function v4EnsureJsPdf(silent = false) {
      try {
        if (!(window.jspdf && window.jspdf.jsPDF)) await v4LoadScript(V4.JSPDF_URL);
        if (!(window.jspdf && window.jspdf.jsPDF)) throw new Error('jsPDF missing');
        return true;
      } catch (err) {
        console.warn('[v4] jsPDF unavailable', err);
        if (!silent) showSnackbar('PDF書出ライブラリ（jsPDF）を読み込めませんでした。オンライン接続を確認するか、「PNG」「印刷（PDF保存）」をご利用ください。', { duration: 6500 });
        return false;
      }
    }

    /* ---------- G. PDF読込（背景レイヤーへ展開） ---------- */
    async function v4ImportPdfFile(file) {
      if (!file) return;
      if (!(await v4EnsurePdfJs())) return;
      showStep6WaitOverlay('PDFを読み込み中...');
      try {
        const buf = await file.arrayBuffer();
        const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
        const pages = [];
        for (let i = 1; i <= pdf.numPages; i++) {
          showStep6WaitOverlay(`PDFを画像化中... (${i} / ${pdf.numPages})`);
          const pg = await pdf.getPage(i);
          const vp1 = pg.getViewport({ scale: 1 });
          const landscape = vp1.width > vp1.height;
          const W = landscape ? 840 : 600;
          const H = landscape ? 600 : 840;
          const fit = Math.min(W / vp1.width, H / vp1.height);
          const dw = vp1.width * fit;
          const dh = vp1.height * fit;
          const rs = Math.min(4, v11PdfLongSide(pdf.numPages) / Math.max(vp1.width, vp1.height));   // 高解像度（ページ数に応じ自動調整）
          const vp = pg.getViewport({ scale: rs });
          const cv = document.createElement('canvas');
          cv.width = Math.ceil(vp.width);
          cv.height = Math.ceil(vp.height);
          const cctx = cv.getContext('2d');
          cctx.fillStyle = '#FFFFFF';
          cctx.fillRect(0, 0, cv.width, cv.height);
          await pg.render({ canvasContext: cctx, viewport: vp }).promise;
          const src = v11FitJpeg(cv, v11Budget(pdf.numPages));
          cv.width = cv.height = 0;

          const np = createEmptyPage({ orientation: landscape ? 'landscape' : 'portrait' });
          v4EnsureLayers(np);
          np.layers.bg.locked = true;
          np.images.push({
            id: generateId('img'), x: (W - dw) / 2, y: (H - dh) / 2, width: dw, height: dh,
            src, rotation: 0, layerId: 'bg',
          });
          pages.push(np);
          await new Promise((r) => setTimeout(r, 0));   // 進捗表示の描画を許可
        }
        if (pages.length === 0) throw new Error('no pages');

        if (AppState.currentView === 'editor' && getActiveEditorNote()) {
          const note = getActiveEditorNote();
          const only = note.pages.length === 1 ? note.pages[0] : null;
          const blank = only && !(only.strokes || []).length && !(only.texts || []).length && !(only.images || []).length;
          const start = blank ? 0 : note.pages.length;
          if (blank) note.pages = pages; else note.pages.push(...pages);
          AppState.editorUi.activePageIndex = start;
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
          renderEditorAll();
          updateUndoRedoButtons();
        } else {
          createNewNote();
          const nn = AppState.notes[0];
          nn.pages = pages;
          const t = file.name.replace(/\.pdf$/i, '').trim();
          if (t) nn.title = t;
          saveState();
          renderHomeView();
          openNoteEditor(nn.id);
        }
        showSnackbar(`PDF ${pages.length} ページを「背景・プリント」レイヤー（ロック済み）へ読み込みました`, { duration: 4500 });
      } catch (err) {
        console.error('[v4] PDF import failed', err);
        showSnackbar('PDFを読み込めませんでした（壊れた／パスワード付きファイルの可能性があります）。');
      } finally {
        hideStep6WaitOverlay();
      }
    }

    /* ---------- H. 全ページPDF書き出し ---------- */
    async function v4ExportAllPagesPdf() {
      const note = getActiveEditorNote();
      if (!note || !note.pages.length) return;
      document.getElementById('step6-send-modal')?.classList.add('hidden');
      if (!(await v4EnsureJsPdf())) return;
      const { jsPDF } = window.jspdf;
      const scale = AppState.systemOptions.exportHighResolutionImage ? 2.5 : 1.25;
      let pdf = null;
      showStep6WaitOverlay('PDFを作成中...');
      try {
        for (let i = 0; i < note.pages.length; i++) {
          showStep6WaitOverlay(`PDFを作成中... (${i + 1} / ${note.pages.length})`);
          const pg = note.pages[i];
          const { width: w, height: h } = getPageLogicalSize(pg);
          const orient = w > h ? 'landscape' : 'portrait';
          const cv = await renderCompositePageToCanvas(pg, scale);
          const img = cv.toDataURL('image/jpeg', 0.92);
          cv.width = cv.height = 0;
          if (!pdf) pdf = new jsPDF({ orientation: orient, unit: 'pt', format: [w, h], compress: true });
          else pdf.addPage([w, h], orient);
          pdf.addImage(img, 'JPEG', 0, 0, w, h, undefined, 'FAST');
          await new Promise((r) => setTimeout(r, 0));
        }
        const safe = String(note.title || 'note').replace(/[\\/:*?"<>|]/g, '_');
        pdf.save(`${safe}.pdf`);
        showSnackbar(`全 ${note.pages.length} ページをPDFで保存しました`);
      } catch (err) {
        console.error('[v4] PDF export failed', err);
        showSnackbar('PDFの書き出しに失敗しました。');
      } finally {
        hideStep6WaitOverlay();
      }
    }

    /* ---------- I. カメラ撮影 ---------- */
    function v4PlaceImageOnActivePage(src, natW, natH) {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page) return;
      let w = Math.min(320, natW);
      let h = Math.round((w * natH) / natW);
      if (h > 480) { h = 480; w = Math.round((h * natW) / natH); }
      const offset = ((page.images || []).length % 4) * 20;
      pushEditorUndoSnapshot();
      const imgObj = {
        id: generateId('img'), x: 80 + offset, y: 100 + offset, width: w, height: h,
        src, rotation: 0, layerId: v4ActiveLayerId(),
      };
      page.images.push(imgObj);
      EditorRuntime.selectedMoveObjId = imgObj.id;
      if (typeof Step5State !== 'undefined') { Step5State.selectedImageId = imgObj.id; Step5State.selectedTextId = null; }
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      setEditorActiveTool('move');
      renderEditorCanvas();
    }

    function v4StopCamera() {
      if (V4.cam.stream) V4.cam.stream.getTracks().forEach((t) => t.stop());
      V4.cam.stream = null;
      const v = document.getElementById('v4-camera-video');
      if (v) v.srcObject = null;
    }

    function v4CloseCamera() {
      v4StopCamera();
      document.getElementById('v4-camera-modal')?.classList.add('hidden');
    }

    function v4CameraFallback(msg) {
      v4CloseCamera();
      showSnackbar(msg, {
        duration: 8000,
        actionLabel: '画像を選ぶ',
        onAction: () => document.getElementById('editor-image-file-input')?.click(),
      });
    }

    async function v4StartCameraStream(facing) {
      v4StopCamera();
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } });
        V4.cam.stream = stream;
        V4.cam.facing = facing;
        const v = document.getElementById('v4-camera-video');
        v.srcObject = stream;
        await v.play().catch(() => {});
      } catch (err) {
        console.warn('[v4] camera error', err);
        const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
        v4CameraFallback(denied
          ? 'カメラの使用が許可されていません。ブラウザの設定で許可するか、画像ファイルを選択してください。'
          : 'カメラを起動できませんでした。画像ファイルを選択して挿入できます。');
      }
    }

    async function v4OpenCamera() {
      if (AppState.currentView !== 'editor' || !getActiveEditorPage()) return;
      if (v4WriteBlocked()) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        v4CameraFallback('この環境ではカメラを利用できません（HTTPS接続が必要な場合があります）。画像ファイルを選択してください。');
        return;
      }
      document.getElementById('v4-camera-modal')?.classList.remove('hidden');
      await v4StartCameraStream(V4.cam.facing || 'environment');
    }

    function v4Shutter() {
      const v = document.getElementById('v4-camera-video');
      if (!v || !v.videoWidth) { showSnackbar('カメラの準備中です。少し待ってからもう一度押してください。'); return; }
      const maxSide = 2400;
      const ratio = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(v.videoWidth * ratio);
      cv.height = Math.round(v.videoHeight * ratio);
      cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
      const dataUrl = v11FitJpeg(cv, Math.min(1500000, v11Budget(1)), 0.92);

      if (AppState.systemOptions.saveCapturedMediaToAlbum) {
        const d = new Date();
        const p2 = (n) => String(n).padStart(2, '0');
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `AmiMoji_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}.jpg`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      v4PlaceImageOnActivePage(dataUrl, cv.width, cv.height);
      v4CloseCamera();
      showSnackbar(AppState.systemOptions.saveCapturedMediaToAlbum
        ? '撮影した画像を配置し、端末にも保存しました'
        : '撮影した画像を配置しました');
    }

    /* ---------- J. イベント登録（initApp から呼び出し） ---------- */
    function initV4Features() {
      try {
        v4NormalizeAll();

        // クリックは capture 相で拾う（既存メニューの stopPropagation の影響を受けないため）
        document.addEventListener('click', (e) => {
          const t = e.target;
          const act = t.closest && t.closest('[data-v4-act]');
          if (act) {
            const a = act.dataset.v4Act;
            if (a === 'pdf-import') document.getElementById('v4-pdf-file-input')?.click();
            else if (a === 'camera') v4OpenCamera();
            return;
          }
          if (t.closest && t.closest('#btn-editor-layers')) { v4ToggleLayerPanel(); return; }
          if (t.closest && t.closest('#v4-layer-close')) { v4ToggleLayerPanel(false); return; }
          if (t.closest && t.closest('#btn-send-download-pdf')) { v4ExportAllPagesPdf(); return; }
          if (t.closest && t.closest('#v4-camera-close')) { v4CloseCamera(); return; }
          if (t.closest && t.closest('#v4-camera-shutter')) { v4Shutter(); return; }
          if (t.closest && t.closest('#v4-camera-switch')) { v4StartCameraStream(V4.cam.facing === 'environment' ? 'user' : 'environment'); return; }
          if (t.closest && t.closest('#v4-camera-file')) { v4CloseCamera(); document.getElementById('editor-image-file-input')?.click(); return; }
          const panel = document.getElementById('v4-layer-panel');
          if (panel && !panel.classList.contains('hidden') && !t.closest('#v4-layer-panel')) v4ToggleLayerPanel(false);
        }, true);

        document.addEventListener('pointerdown', (e) => {
          const panel = document.getElementById('v4-layer-panel');
          if (panel && !panel.classList.contains('hidden') &&
              !e.target.closest('#v4-layer-panel') && !e.target.closest('#btn-editor-layers')) {
            v4ToggleLayerPanel(false);
            if (typeof V8 !== 'undefined') {
              V8.justDismissedPopover = true;
              setTimeout(() => { V8.justDismissedPopover = false; }, 0);
            }
          }
        }, true);

        const rows = document.getElementById('v4-layer-rows');
        rows?.addEventListener('click', v4OnLayerPanelClick);
        rows?.addEventListener('input', v4OnLayerOpacityInput);
        rows?.addEventListener('change', v4OnLayerOpacityInput);

        document.getElementById('v4-pdf-file-input')?.addEventListener('change', (e) => {
          const f = e.target.files && e.target.files[0];
          e.target.value = '';
          if (f) v4ImportPdfFile(f);
        });

        // ページ切替時などにレイヤーパネルを最新化
        document.getElementById('editor-page-modal')?.addEventListener('click', () => {
          if (!document.getElementById('v4-layer-panel')?.classList.contains('hidden')) v4RenderLayerPanel();
        });

        // ライブラリは先読み（失敗しても静かに無視。実行時に再試行＋案内表示）
        window.addEventListener('load', () => { v4EnsurePdfJs(true); v4EnsureJsPdf(true); });
        if (document.readyState === 'complete') { v4EnsurePdfJs(true); v4EnsureJsPdf(true); }
      } catch (err) {
        console.error('[v4] init failed', err);
      }
    }



    /* =========================================================================
       [v5.0] マルチタッチ（ピンチ＆パン）/ iPad最適化 / ホーム＋メニューからPDF・画像ノート作成
       ※ [v4.0] ブロックの後・initApp() 直前に挿入。既存関数はラップして拡張。
         AppState 追加フィールド: systemOptions.applePencilOnlyDraw（初期値 false）のみ
       ========================================================================= */
    const V5 = {
      pointers: new Map(),   // activePointers: pointerId -> { x, y, sx, sy, type, t }
      touchList: [],         // TouchEvent からの最新・実指タッチ一覧 [{ id, x, y }]
      touchMode: false,      // TouchEvent がジェスチャーを主導している間 true
      gestureEndedAt: 0,     // 直前のジェスチャー終了時刻（直後の残留 pointerup 抑止用）
      tapCandidate: null,    // シングルタップ候補（ダブルタップズーム用）
      g: null,               // 2本指ジェスチャー状態 { active, ids, lastCenter, lastDist }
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
      if (typeof V5 !== 'undefined') {
        V5.pointers.clear();
        V5.touchList = [];
        V5.touchMode = false;
        V5.tapCandidate = null;
        V5.g = null;
        cancelAnimationFrame(V5.raf);
        V5.raf = 0;
        if (typeof v6SettleZoom === 'function' && typeof V6 !== 'undefined' && V6.zoomSession) v6SettleZoom();
      }
      if (typeof v5CancelDrawing === 'function') v5CancelDrawing();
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

    /* =====================================================================
       v11.0：取り込み画質の向上（保存容量に合わせて自動で品質を調整）／マルチタッチ堅牢化
       ===================================================================== */
    function v11PdfLongSide(n) { return n <= 2 ? 2600 : n <= 5 ? 2200 : n <= 10 ? 1800 : n <= 20 ? 1500 : 1200; }
    function v11Budget(n) {
      let used = 0;
      try { used = JSON.stringify(AppState).length; } catch (_) { used = 0; }
      return Math.max(350000, Math.floor((4400000 - used) / Math.max(1, n)));
    }
    /** canvas を JPEG 化。maxChars を超える場合のみ品質→解像度の順で段階的に落とす */
    function v11FitJpeg(cv, maxChars, q0 = 0.92) {
      let c = cv;
      let url = c.toDataURL('image/jpeg', q0);
      if (url.length <= maxChars) return url;
      for (const q of [0.86, 0.8, 0.74]) {
        url = c.toDataURL('image/jpeg', q);
        if (url.length <= maxChars) return url;
      }
      let guard = 0;
      while (url.length > maxChars && Math.max(c.width, c.height) > 900 && guard++ < 8) {
        const t = document.createElement('canvas');
        t.width = Math.round(c.width * 0.85); t.height = Math.round(c.height * 0.85);
        const x = t.getContext('2d');
        x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
        x.drawImage(c, 0, 0, t.width, t.height);
        c = t;
        url = c.toDataURL('image/jpeg', 0.8);
      }
      return url;
    }

    /* マルチタッチ：OSの実タッチ一覧（TouchEvent.touches）を正本として扱う */
    function v5DirectFingers(touchList) {
      const out = [];
      if (!touchList) return out;
      for (let i = 0; i < touchList.length; i++) {
        const t = touchList[i];
        if (t.touchType === 'stylus') continue;
        out.push({ id: t.identifier, x: t.clientX, y: t.clientY });
      }
      return out;
    }

    function v5HasStylus(touchList) {
      if (!touchList) return false;
      for (let i = 0; i < touchList.length; i++) {
        if (touchList[i].touchType === 'stylus') return true;
      }
      return false;
    }

    function v5ClearPens() {
      for (const [id, p] of V5.pointers) {
        if (p.type === 'pen') V5.pointers.delete(id);
      }
    }

    function v5ClearStalePens(maxAgeMs = 150) {
      const now = performance.now();
      for (const [id, p] of V5.pointers) {
        if (p.type === 'pen' && (!p.down || now - p.t > maxAgeMs)) {
          V5.pointers.delete(id);
        }
      }
    }

    function v5ClearPointerTouches() {
      for (const [id, p] of V5.pointers) {
        if (p.type === 'touch') V5.pointers.delete(id);
      }
    }

    function v5ClampZoom(z) { return Math.max(0.5, Math.min(3.0, z)); }
    function v5Touches() {
      if (V5.touchMode) return V5.touchList;
      return Array.from(V5.pointers.values()).filter((p) => p.type === 'touch');
    }
    function v5PenDown() {
      const now = performance.now();
      for (const [id, p] of V5.pointers) {
        if (p.type === 'pen') {
          // ペン描画中は pointermove が毎フレーム更新されるため、650ms無更新ならペン離脱の取りこぼしとみなす
          if (!p.down || now - p.t > 650) { V5.pointers.delete(id); continue; }
          return true;
        }
      }
      return false;
    }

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

    /** 描きかけ・選択途中・ドラッグ途中・長押しタイマーを即時破棄（誤描画・誤ポップアップ防止） */
    function v5CancelDrawing() {
      let dirty = false;
      try {
        if (typeof Step6State !== 'undefined' && Step6State.longPressTimer) {
          clearTimeout(Step6State.longPressTimer);
          Step6State.longPressTimer = null;
        }
        if (typeof v9ClearLongPressTimer === 'function') v9ClearLongPressTimer();
      } catch (_) { /* noop */ }
      try {
        const S = Step4State;
        if (S.isErasing && S.eraserDidErase && S.eraserPreSnapshot) {
          pushEditorUndoSnapshot(S.eraserPreSnapshot);   // 消去済みぶんはUndo可能な状態で確定
          saveState();
          dirty = true;
        }
        if (S.isDrawing || S.draftStroke || S.isErasing || S.isSelectingArea || S.lassoPoints?.length || S.selectRect || S.isMovingSelection) {
          dirty = true;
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
        if (R.movingTarget && R.moveDidDrag) {
          R.movingTarget.obj.x = R.movingTarget.origX;
          R.movingTarget.obj.y = R.movingTarget.origY;
          dirty = true;
        }
        if (R.isLaserActive) dirty = true;
        R.movingTarget = null;
        R.movePreSnapshot = null;
        R.moveDidDrag = false;
        R.isPanning = false;
        R.isLaserActive = false;
        if (typeof Step5State !== 'undefined' && Step5State.transformOp) {
          Step5State.transformOp = null;
          dirty = true;
        }
      } catch (e) { console.warn('[v5] cancel runtime', e); }
      document.getElementById('editor-viewport')?.classList.remove('cursor-grabbing');
      if (dirty) {
        try { renderStep4Overlay(); } catch (_) { /* noop */ }
        try { renderEditorCanvas(); } catch (_) { /* noop */ }
      }
    }

    function v5PickPair(list) {
      if (!list || list.length <= 2) return list || [];
      if (V5.g && V5.g.ids && V5.g.ids.length === 2) {
        const a = list.find((p) => p.id === V5.g.ids[0]);
        const b = list.find((p) => p.id === V5.g.ids[1]);
        if (a && b) return [a, b];
      }
      // 3本以上触れている場合は最も距離の離れた2本を採用し、端の手のひら誤接触でもピンチを維持する
      let best = [list[0], list[1]], maxD = -1;
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const d = Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y);
          if (d > maxD) { maxD = d; best = [list[i], list[j]]; }
        }
      }
      return best;
    }

    function v5Metrics(list) {
      const pair = v5PickPair(list);
      const a = pair[0];
      const b = pair[1];
      if (!a) return { x: 0, y: 0, d: 0, ids: [] };
      if (!b) return { x: a.x, y: a.y, d: 0, ids: [a.id] };
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y), ids: [a.id, b.id] };
    }

    function v5Rebase() {
      const list = v5Touches();
      if (!list.length || !V5.g) return;
      const m = v5Metrics(list);
      V5.g.lastCenter = { x: m.x, y: m.y };
      V5.g.lastDist = m.ids.length >= 2 ? m.d : 0;
      V5.g.ids = m.ids;
    }

    function v5BeginGesture() {
      if (!V5.g || !V5.g.active) {
        cancelAnimationFrame(V5.zoomAnim);
        V5.zoomAnim = 0;
        if (typeof V6 !== 'undefined' && V6.zoomCommitTimer) {
          clearTimeout(V6.zoomCommitTimer);
          V6.zoomCommitTimer = 0;
        }
        v5CancelDrawing();
        V5.g = { active: true, ids: [], lastCenter: null, lastDist: 0 };
      }
      v5Rebase();
    }

    function v5EndGesture() {
      cancelAnimationFrame(V5.raf);
      V5.raf = 0;
      const wasActive = Boolean(V5.g && V5.g.active);
      V5.g = null;
      V5.touchMode = false;
      V5.touchList = [];
      V5.gestureEndedAt = performance.now();
      if (wasActive) v5CommitZoom();
    }

    function v5GestureFrame() {
      V5.raf = 0;
      const g = V5.g;
      const list = v5Touches();
      if (!g || !g.active || !list.length || !g.lastCenter) return;
      const m = v5Metrics(list);
      // 指の本数（1本⇔2本）がフレーム間で変わった場合は距離比を使わず安全に再基準化
      if ((m.ids.length >= 2) !== (g.lastDist > 0)) {
        g.lastCenter = { x: m.x, y: m.y };
        g.lastDist = m.ids.length >= 2 ? m.d : 0;
        g.ids = m.ids;
        return;
      }
      const z = AppState.editorUi.zoom || 1;
      let nz = z;
      if (m.ids.length >= 2 && g.lastDist > 4 && m.d > 4) {
        // 単一フレームでの異常ジャンプ（指の入れ替わり等）をガード
        const ratio = Math.max(0.5, Math.min(2.0, m.d / g.lastDist));
        nz = z * ratio;
      }
      v5ZoomAround(g.lastCenter.x, g.lastCenter.y, nz, m.x, m.y);
      g.lastCenter = { x: m.x, y: m.y };
      g.lastDist = m.ids.length >= 2 ? m.d : 0;
      g.ids = m.ids;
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
        else { V5.zoomAnim = 0; v5CommitZoom(); }
      };
      V5.zoomAnim = requestAnimationFrame(step);
    }

    /* ---------- C. TouchEvent（iPad Safari最優先）＋ PointerEvent 統合ハンドラ ---------- */
    function v5ReleaseCaptures(vp) {
      if (!vp) return;
      try {
        if (typeof Step4State !== 'undefined' && Step4State.activePointerId != null) {
          vp.releasePointerCapture(Step4State.activePointerId);
        }
      } catch (_) { /* noop */ }
      V5.pointers.forEach((_, id) => {
        try { vp.releasePointerCapture(id); } catch (_) { /* noop */ }
      });
    }

    function v5IsUiTarget(target) {
      return Boolean(target && target.closest && target.closest('button, input, textarea, select, [contenteditable="true"], .step5-obj-delete-fab'));
    }

    function v5HandleDoubleTap(x, y) {
      const tool = AppState.editorUi.activeTool || 'view';
      if (tool !== 'view' && tool !== 'move') { V5.lastTap = null; return; }
      const now = performance.now();
      const lt = V5.lastTap;
      if (lt && now - lt.t < 360 && Math.hypot(x - lt.x, y - lt.y) < 48) {
        V5.lastTap = null;
        const z = AppState.editorUi.zoom || 1;
        v5AnimateZoom(x, y, z < 1.3 ? 1.6 : 1.0);
      } else {
        V5.lastTap = { t: now, x, y };
      }
    }

    function v5OnTouchStart(e) {
      if (AppState.currentView !== 'editor') return;
      const vp = e.currentTarget;
      const stylus = v5HasStylus(e.touches);
      const hasTouchType = e.touches.length > 0 && 'touchType' in e.touches[0];
      if (!stylus) {
        if (hasTouchType) v5ClearPens();            // iPadOS がスタイラス非接地を明示 → 残留ペンを即掃除
        else if (e.touches.length >= 2) v5ClearStalePens(120);
      }
      if (stylus || v5PenDown()) return;            // ペン接地中の手のひら接触は無視

      const fingers = v5DirectFingers(e.touches);
      if (!fingers.length) return;

      const tool = AppState.editorUi.activeTool || 'view';
      const drawTool = tool === 'pen' || tool === 'eraser' || tool === 'select';
      const onUi = v5IsUiTarget(e.target);
      const pencilOnly = !!AppState.systemOptions.applePencilOnlyDraw && drawTool && !onUi;

      if (fingers.length >= 2 || pencilOnly || (V5.g && V5.g.active)) {
        if (e.cancelable) e.preventDefault();
        V5.touchMode = true;
        V5.tapCandidate = null;
        V5.touchList = fingers;
        v5ReleaseCaptures(vp);
        v5BeginGesture();
      } else if (fingers.length === 1) {
        V5.touchList = fingers;
        V5.tapCandidate = onUi ? null : { id: fingers[0].id, sx: fingers[0].x, sy: fingers[0].y, t0: performance.now(), moved: false };
      }
    }

    function v5OnTouchMove(e) {
      if (AppState.currentView !== 'editor') return;
      const vp = e.currentTarget;
      const stylus = v5HasStylus(e.touches);
      const fingers = v5DirectFingers(e.touches);

      if (V5.tapCandidate && fingers.length === 1 && fingers[0].id === V5.tapCandidate.id) {
        if (Math.hypot(fingers[0].x - V5.tapCandidate.sx, fingers[0].y - V5.tapCandidate.sy) > 12) {
          V5.tapCandidate.moved = true;
        }
      }
      if (stylus) return;

      // 2本目の touchstart を取りこぼした場合（画面端からスライド等）も touchmove で即時ピンチへ復帰
      if (fingers.length >= 2 && !(V5.g && V5.g.active)) {
        const hasTouchType = e.touches.length > 0 && 'touchType' in e.touches[0];
        if (hasTouchType) v5ClearPens(); else v5ClearStalePens(120);
        if (v5PenDown()) return;
        if (e.cancelable) e.preventDefault();
        V5.touchMode = true;
        V5.tapCandidate = null;
        V5.touchList = fingers;
        v5ReleaseCaptures(vp);
        v5BeginGesture();
        return;
      }

      if (V5.g && V5.g.active && V5.touchMode) {
        if (e.cancelable) e.preventDefault();
        V5.touchList = fingers;
        if (fingers.length === 0) { v5EndGesture(); return; }
        if (!V5.raf) V5.raf = requestAnimationFrame(v5GestureFrame);
      }
    }

    function v5OnTouchEnd(e) {
      const fingers = v5DirectFingers(e.touches);
      if (fingers.length === 0) v5ClearPointerTouches();

      if (V5.g && V5.g.active && V5.touchMode) {
        if (e.type === 'touchend' && e.cancelable && AppState.currentView === 'editor') e.preventDefault();
        V5.touchList = fingers;
        V5.tapCandidate = null;
        if (fingers.length === 0) v5EndGesture();
        else v5Rebase();
        return;
      }

      V5.touchList = fingers;
      if (fingers.length === 0) {
        const tc = V5.tapCandidate;
        V5.tapCandidate = null;
        if (e.type === 'touchend' && tc && !tc.moved && AppState.currentView === 'editor' && (performance.now() - tc.t0) <= 380) {
          v5HandleDoubleTap(tc.sx, tc.sy);
        }
      } else {
        V5.tapCandidate = null;
      }
    }

    function v5OnPointerDown(e) {
      if (AppState.currentView !== 'editor' || e.pointerType === 'mouse') return;
      const now = performance.now();
      v5ClearStalePens(650);
      const vp = e.currentTarget;

      if (e.pointerType === 'pen') {
        V5.pointers.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, type: 'pen', down: true, t: now, t0: now });
        // ペンが触れたら、先に始まっていた手のひら由来のパン／ズームを即座に終了して筆記を優先
        if (V5.g && V5.g.active) {
          V5.g = null;
          V5.touchMode = false;
          V5.touchList = [];
          cancelAnimationFrame(V5.raf);
          V5.raf = 0;
          if (typeof v6SettleZoom === 'function') v6SettleZoom();
        }
        return;
      }
      if (e.pointerType !== 'touch') return;

      // TouchEvent 側でピンチ／パン進行中なら、既存描画ハンドラへの伝播を完全に遮断
      if (V5.touchMode && V5.g && V5.g.active) {
        e.stopImmediatePropagation();
        return;
      }

      V5.pointers.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, type: 'touch', down: true, t: now, t0: now });

      if (v5PenDown()) {          // パームリジェクション：ペン接地中の指は無視
        V5.pointers.delete(e.pointerId);
        e.stopImmediatePropagation();
        return;
      }
      const tool = AppState.editorUi.activeTool || 'view';
      const drawTool = tool === 'pen' || tool === 'eraser' || tool === 'select';
      const pencilOnly = !!AppState.systemOptions.applePencilOnlyDraw && drawTool && !v5IsUiTarget(e.target);

      const pTouches = Array.from(V5.pointers.values()).filter((p) => p.type === 'touch');
      if (pTouches.length >= 2 || pencilOnly || (V5.g && V5.g.active)) {
        v5ReleaseCaptures(vp);
        v5BeginGesture();
        e.stopImmediatePropagation();
      }
    }

    function v5OnPointerMove(e) {
      if (e.pointerType === 'pen') {
        // iPadOS Apple Pencil ホバー（buttons === 0）は接地扱いしない
        if (e.buttons === 0) {
          V5.pointers.delete(e.pointerId);
        } else {
          const p = V5.pointers.get(e.pointerId);
          if (p) { p.x = e.clientX; p.y = e.clientY; p.t = performance.now(); }
        }
        return;
      }
      if (e.pointerType !== 'touch') return;
      if (V5.touchMode && V5.g && V5.g.active) {
        e.stopImmediatePropagation();
        return;
      }
      const p = V5.pointers.get(e.pointerId);
      if (p) { p.x = e.clientX; p.y = e.clientY; p.t = performance.now(); }
      if (v5PenDown()) { e.stopImmediatePropagation(); return; }
      if (V5.g && V5.g.active) {
        e.stopImmediatePropagation();
        if (v5Touches().length === 0) { v5EndGesture(); return; }
        if (!V5.raf) V5.raf = requestAnimationFrame(v5GestureFrame);
      }
    }

    function v5OnPointerUp(e) {
      const p = V5.pointers.get(e.pointerId);
      V5.pointers.delete(e.pointerId);
      if (e.pointerType === 'pen') {
        v5ClearPens();
        return;
      }
      if (e.pointerType !== 'touch') return;

      // TouchEvent 側で進行中のジェスチャーは pointercancel 等で誤終了させない（touchend のみで終了）
      if (V5.touchMode && V5.g && V5.g.active) {
        e.stopImmediatePropagation();
        return;
      }
      // ピンチ直後の残留 pointerup / pointercancel が既存ハンドラへ漏れるのを防止
      if (performance.now() - V5.gestureEndedAt < 120) {
        e.stopImmediatePropagation();
        return;
      }
      if (V5.g && V5.g.active) {
        e.stopImmediatePropagation();
        if (v5Touches().length === 0) v5EndGesture(); else v5Rebase();
        return;
      }
      // TouchEvent 非対応環境向けのダブルタップフォールバック
      if (!p || e.type !== 'pointerup' || 'ontouchstart' in window) return;
      const moved = Math.hypot(e.clientX - p.sx, e.clientY - p.sy);
      if (moved > 12 || performance.now() - p.t0 > 400) { V5.lastTap = null; return; }
      v5HandleDoubleTap(e.clientX, e.clientY);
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
      // トラックパッド（タッチ無し）の gesture* のみエディタ上でポインター基準ズームに利用
      const vp = document.getElementById('editor-viewport');
      const hasTouchNow = () => Boolean(V5.touchList.length || v5Touches().length || (V5.g && V5.g.active));
      vp?.addEventListener('gesturestart', (e) => {
        if (hasTouchNow()) return;
        V5.gesture = { z: AppState.editorUi.zoom || 1 };
      });
      vp?.addEventListener('gesturechange', (e) => {
        if (!V5.gesture || hasTouchNow()) { V5.gesture = null; return; }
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
        const longSide = v11PdfLongSide(total);
        const pages = [];
        for (let i = 1; i <= total; i++) {
          showStep6WaitOverlay(`${MSG} (${i} / ${total})`);
          const pg = await pdf.getPage(i);
          const v1 = pg.getViewport({ scale: 1 });
          const vp = pg.getViewport({ scale: Math.min(4, longSide / Math.max(v1.width, v1.height)) });
          const cv = document.createElement('canvas');
          cv.width = Math.ceil(vp.width);
          cv.height = Math.ceil(vp.height);
          const cctx = cv.getContext('2d');
          cctx.fillStyle = '#FFFFFF';
          cctx.fillRect(0, 0, cv.width, cv.height);
          await pg.render({ canvasContext: cctx, viewport: vp }).promise;
          const src = v11FitJpeg(cv, v11Budget(total));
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
            const max = 2600;
            const ratio = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
            const cv = document.createElement('canvas');
            cv.width = Math.round(img.naturalWidth * ratio);
            cv.height = Math.round(img.naturalHeight * ratio);
            const c = cv.getContext('2d');
            c.fillStyle = '#FFFFFF';
            c.fillRect(0, 0, cv.width, cv.height);
            c.drawImage(img, 0, 0, cv.width, cv.height);
            c.imageSmoothingQuality = 'high';
            const src = v11FitJpeg(cv, v11Budget(1));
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

        // マルチタッチ：TouchEvent（iPad Safari最優先・passive:false）＋ PointerEvent を capture 相で登録
        const vp = document.getElementById('editor-viewport');
        if (vp) {
          vp.addEventListener('touchstart', v5OnTouchStart, { capture: true, passive: false });
          vp.addEventListener('touchmove', v5OnTouchMove, { capture: true, passive: false });
          vp.addEventListener('pointerdown', v5OnPointerDown, true);
          vp.addEventListener('pointermove', v5OnPointerMove, true);
          vp.addEventListener('pointerup', v5OnPointerUp, true);
          vp.addEventListener('pointercancel', v5OnPointerUp, true);
          vp.addEventListener('wheel', v5OnWheel, { capture: true, passive: false });
        }
        // touchend / touchcancel は window capture で一元管理（ビューポート外で指を離しても確実に終了）
        window.addEventListener('touchend', v5OnTouchEnd, { capture: true, passive: false });
        window.addEventListener('touchcancel', v5OnTouchEnd, { capture: true, passive: false });

        // window の pointerup/cancel は bubble 相で登録（vp capture の v5OnPointerUp より後に安全掃除）
        const v5WinPointerUp = (e) => {
          V5.pointers.delete(e.pointerId);
          if (e.pointerType === 'pen') v5ClearPens();
          if (e.pointerType === 'touch' && !V5.touchMode && V5.g && V5.g.active) {
            if (v5Touches().length === 0) v5EndGesture(); else v5Rebase();
          }
        };
        window.addEventListener('pointerup', v5WinPointerUp, false);
        window.addEventListener('pointercancel', v5WinPointerUp, false);

        const v5ResetAll = () => {
          V5.pointers.clear();
          V5.touchList = [];
          V5.touchMode = false;
          V5.tapCandidate = null;
          if (V5.g && V5.g.active) v5EndGesture();
          else if (typeof V6 !== 'undefined' && V6.zoomSession && typeof v6SettleZoom === 'function') v6SettleZoom();
        };
        window.addEventListener('blur', v5ResetAll);
        window.addEventListener('orientationchange', v5ResetAll);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') v5ResetAll();
        });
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

    // v5 のズーム処理を Reflow ゼロの GPU translate3d + scale に最適化（120fps対応）
    v5ZoomAround = function (cx, cy, newZoom, nx = cx, ny = cy) {
      const vp = document.getElementById('editor-viewport');
      const stage = document.getElementById('editor-paper-stage');
      const page = v4SafeActivePage();
      if (!vp || !stage || !page) return;

      if (!V6.zoomSession) {
        const z0 = AppState.editorUi.zoom || 1;
        const r0 = stage.getBoundingClientRect();
        V6.zoomSession = {
          zBase: z0, zCur: z0,
          left0: r0.left, top0: r0.top,
          sl0: vp.scrollLeft, st0: vp.scrollTop,
          tx: 0, ty: 0,
        };
        stage.style.willChange = 'transform';
      }

      const S = V6.zoomSession;
      const baseLeft = S.left0 - (vp.scrollLeft - S.sl0);
      const baseTop = S.top0 - (vp.scrollTop - S.st0);
      const z0 = S.zCur;
      const z1 = v5ClampZoom(newZoom);
      const sx = (cx - (baseLeft + S.tx)) / z0;
      const sy = (cy - (baseTop + S.ty)) / z0;
      const tx = nx - baseLeft - sx * z1;
      const ty = ny - baseTop - sy * z1;

      S.tx = tx;
      S.ty = ty;
      S.zCur = z1;
      V6.isZooming = true;
      AppState.editorUi.zoom = z1;

      stage.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${(z1 / S.zBase).toFixed(5)})`;

      const pctText = `${Math.round(z1 * 100)}%`;
      const zr = document.getElementById('btn-zoom-reset');
      if (zr && zr.textContent !== pctText) zr.textContent = pctText;
      const ml = document.getElementById('step6-map-zoom-label');
      if (ml && ml.textContent !== pctText) ml.textContent = pctText;

      clearTimeout(V6.zoomCommitTimer);
      V6.zoomCommitTimer = 0;
      // 指が接地中（V5.g.active）は途中で確定させず、指を離したタイミング（v5EndGesture）で確定する
      if (!(typeof V5 !== 'undefined' && V5.g && V5.g.active)) {
        V6.zoomCommitTimer = setTimeout(v6SettleZoom, 140);
      }
    };

    function v6SettleZoom() {
      clearTimeout(V6.zoomCommitTimer);
      V6.zoomCommitTimer = 0;
      const vp = document.getElementById('editor-viewport');
      const stage = document.getElementById('editor-paper-stage');
      const page = v4SafeActivePage();
      const S = V6.zoomSession;
      V6.zoomSession = null;
      V6.isZooming = false;
      if (!page || !stage) return;

      const z1 = AppState.editorUi.zoom || 1;
      const wantLeft = S && vp ? (S.left0 - (vp.scrollLeft - S.sl0) + S.tx) : null;
      const wantTop = S && vp ? (S.top0 - (vp.scrollTop - S.st0) + S.ty) : null;

      stage.style.transform = '';
      stage.style.willChange = '';
      v6ApplyStageZoomCss(page, z1);

      if (S && vp && wantLeft !== null && wantTop !== null) {
        const r1 = stage.getBoundingClientRect();
        vp.scrollLeft += r1.left - wantLeft;
        vp.scrollTop += r1.top - wantTop;
      }

      const target = v6TargetRasterScale(page, z1);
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
      clearTimeout(V6.zoomCommitTimer);
      V6.zoomCommitTimer = 0;
      v6SettleZoom();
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
      V6.zoomSession = null;
      clearTimeout(V6.zoomCommitTimer);
      V6.zoomCommitTimer = 0;
      const stage = document.getElementById('editor-paper-stage');
      if (stage) { stage.style.transform = ''; stage.style.willChange = ''; }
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
      if (typeof V5 !== 'undefined') {
        V5.pointers.clear();
        V5.touchList = [];
        V5.touchMode = false;
        V5.tapCandidate = null;
        V5.g = null;
        cancelAnimationFrame(V5.raf);
        V5.raf = 0;
      }
      V6.isZooming = false;
      V6.zoomSession = null;
      clearTimeout(V6.zoomCommitTimer);
      V6.zoomCommitTimer = 0;
      const stage = document.getElementById('editor-paper-stage');
      if (stage) { stage.style.transform = ''; stage.style.willChange = ''; }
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





    /* =========================================================================
       [v8.0] Pencil手書き平滑化 / サブバートグル＆外タップ閉じ /
              他アプリからの画像D&D・貼付 / 画像移動・リサイズGPUキャッシュ化 / 安定化
       ========================================================================= */
    const V8 = {
      subbarOpen: false,
      justDismissedPopover: false,
      emaPt: null,
      dragCache: null,       // { id, canvas, imgEl }
      dragRaf: 0,
      dragPendingTarget: null,
      dragDepth: 0,
    };

    /* ---------- A. 解像度上限引き上げ（Retina でさらにくっきり描画） ---------- */
    v6TargetRasterScale = function (page, zoom) {
      const { width: baseW, height: baseH } = getPageLogicalSize(page || {});
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const maxDim = 2600;
      const maxScale = maxDim / Math.max(baseW, baseH);
      return Math.max(1, Math.min(maxScale, dpr * Math.min(Math.max(zoom || 1, 1), 2.5)));
    };

    /* ---------- B. Apple Pencil 手書きガタつき補正（EMA＋角保持スムージング） ---------- */
    function v8SmoothStrokePoints(pts) {
      if (!Array.isArray(pts) || pts.length < 4) return pts;
      let cur = pts.map((p) => ({ ...p }));
      for (let pass = 0; pass < 2; pass++) {
        const next = [{ ...cur[0] }];
        for (let i = 1; i < cur.length - 1; i++) {
          const a = cur[i - 1], b = cur[i], c = cur[i + 1];
          const v1x = b.x - a.x, v1y = b.y - a.y;
          const v2x = c.x - b.x, v2y = c.y - b.y;
          const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
          if (l1 > 0.01 && l2 > 0.01) {
            const cos = (v1x * v2x + v1y * v2y) / (l1 * l2);
            if (cos > 0.42) {
              // 緩やかな線だけ軽く平滑化し、漢字のハネ・折れ（鋭角）はそのまま残す
              next.push({
                x: +(0.22 * a.x + 0.56 * b.x + 0.22 * c.x).toFixed(2),
                y: +(0.22 * a.y + 0.56 * b.y + 0.22 * c.y).toFixed(2),
                p: b.p,
              });
              continue;
            }
          }
          next.push({ ...b });
        }
        next.push({ ...cur[cur.length - 1] });
        cur = next;
      }
      return cur;
    }

    const _v8o_handleStep4PointerDown = handleStep4PointerDown;
    handleStep4PointerDown = function (e) {
      if (V8.justDismissedPopover) {
        V8.justDismissedPopover = false;
        return;
      }
      const r = _v8o_handleStep4PointerDown.apply(this, arguments);
      if (AppState.editorUi.activeTool === 'pen' && Step4State.isDrawing && Step4State.draftStroke?.points?.[0]) {
        const p0 = Step4State.draftStroke.points[0];
        V8.emaPt = { x: p0.x, y: p0.y };
      } else {
        V8.emaPt = null;
      }
      return r;
    };

    const _v8o_handleStep4PointerMove = handleStep4PointerMove;
    handleStep4PointerMove = function (e) {
      const tool = AppState.editorUi.activeTool;
      if (tool === 'pen' && Step4State.isDrawing && Step4State.draftStroke && Step4State.draftStroke.shapeType === 'freehand') {
        const draft = Step4State.draftStroke;
        const evts = (typeof e.getCoalescedEvents === 'function' && e.getCoalescedEvents()) || [e];
        const list = evts.length ? evts : [e];
        const zoom = AppState.editorUi.zoom || 1;
        const minStep = Math.max(1.5, 2.2 / Math.max(0.5, zoom));
        const alpha = e.pointerType === 'pen' ? 0.62 : 0.58;

        for (let i = 0; i < list.length; i++) {
          const ev = list[i];
          const raw = getEditorCanvasCoords(ev.clientX, ev.clientY);
          if (!V8.emaPt) V8.emaPt = { x: raw.x, y: raw.y };
          else {
            V8.emaPt.x = V8.emaPt.x * (1 - alpha) + raw.x * alpha;
            V8.emaPt.y = V8.emaPt.y * (1 - alpha) + raw.y * alpha;
          }
          const last = draft.points[draft.points.length - 1];
          if (!last || Math.hypot(V8.emaPt.x - last.x, V8.emaPt.y - last.y) >= minStep) {
            draft.points.push({
              x: +V8.emaPt.x.toFixed(2),
              y: +V8.emaPt.y.toFixed(2),
              p: ev.pressure || e.pressure || 0.5,
            });
          }
        }
        v6ScheduleOverlay();
        return;
      }
      return _v8o_handleStep4PointerMove.apply(this, arguments);
    };

    const _v8o_handleStep4PointerUp = handleStep4PointerUp;
    handleStep4PointerUp = function (e) {
      const tool = AppState.editorUi.activeTool;
      if (tool === 'pen' && Step4State.isDrawing && Step4State.draftStroke && Step4State.draftStroke.shapeType === 'freehand') {
        const draft = Step4State.draftStroke;
        if (e && typeof e.clientX === 'number') {
          const rawEnd = getEditorCanvasCoords(e.clientX, e.clientY);
          const last = draft.points[draft.points.length - 1];
          if (last && Math.hypot(rawEnd.x - last.x, rawEnd.y - last.y) >= 0.8) {
            draft.points.push({ x: +rawEnd.x.toFixed(2), y: +rawEnd.y.toFixed(2), p: e.pressure || 0.5 });
          }
        }
        draft.points = v8SmoothStrokePoints(draft.points);
      }
      V8.emaPt = null;
      return _v8o_handleStep4PointerUp.apply(this, arguments);
    };

    /* ---------- C. 書く等の色・ツールサブバー：再タップ＆外タップで閉じる ---------- */
    function v8SyncSubbarVisibility() {
      const host = document.getElementById('editor-floating-subbar-host');
      if (!host) return;
      const tool = AppState.editorUi.activeTool || 'view';
      const hasSub = tool === 'pen' || tool === 'eraser' || tool === 'select' || tool === 'text';
      host.classList.toggle('v8-subbar-hidden', !(hasSub && V8.subbarOpen));
    }

    const _v8o_renderStep4Subbar = renderStep4Subbar;
    renderStep4Subbar = function () {
      const r = _v8o_renderStep4Subbar.apply(this, arguments);
      v8SyncSubbarVisibility();
      return r;
    };

    if (typeof renderStep5Toolbars === 'function') {
      const _v8o_renderStep5Toolbars = renderStep5Toolbars;
      renderStep5Toolbars = function () {
        const r = _v8o_renderStep5Toolbars.apply(this, arguments);
        v8SyncSubbarVisibility();
        return r;
      };
    }

    const _v8o_setEditorActiveTool = setEditorActiveTool;
    setEditorActiveTool = function (tool) {
      // モード切替時に残存ポインター・タッチ・ズーム状態を確実にクリア
      if (typeof V5 !== 'undefined') {
        V5.pointers.clear();
        V5.touchList = [];
        V5.touchMode = false;
        V5.tapCandidate = null;
        V5.g = null;
        cancelAnimationFrame(V5.raf);
        V5.raf = 0;
      }
      if (V6.zoomSession && typeof v6SettleZoom === 'function') v6SettleZoom();
      V8.dragCache = null;
      V8.emaPt = null;
      const hasSub = tool === 'pen' || tool === 'eraser' || tool === 'select' || tool === 'text';
      V8.subbarOpen = hasSub;
      return _v8o_setEditorActiveTool.apply(this, arguments);
    };

    const _v8o_openEditor = openStep3NoteEditor;
    openStep3NoteEditor = function () {
      if (typeof V5 !== 'undefined') {
        V5.pointers.clear();
        V5.touchList = [];
        V5.touchMode = false;
        V5.tapCandidate = null;
        V5.g = null;
        cancelAnimationFrame(V5.raf);
        V5.raf = 0;
      }
      V8.dragCache = null;
      V6.isZooming = false;
      V6.zoomSession = null;
      clearTimeout(V6.zoomCommitTimer);
      V6.zoomCommitTimer = 0;
      const stage = document.getElementById('editor-paper-stage');
      if (stage) { stage.style.transform = ''; stage.style.willChange = ''; }
      const t = AppState.editorUi.activeTool || 'view';
      V8.subbarOpen = t === 'pen' || t === 'eraser' || t === 'select' || t === 'text';
      return _v8o_openEditor.apply(this, arguments);
    };

    /* ---------- D. 画像の移動・サイズ変更の大幅高速化（背景キャッシュ合成） ---------- */
    function v8PrepareImageDragCache(imgObj) {
      try {
        const page = v4SafeActivePage();
        const mainCanvas = document.getElementById('editor-main-canvas');
        if (!page || !mainCanvas || !imgObj) return;

        // 対象画像を一時的に抜いて1回だけ背景全体を描画し、オフスクリーンCanvasへ退避
        const origImages = page.images;
        page.images = (origImages || []).filter((im) => im.id !== imgObj.id);
        V6.skipHeavyInRender = true;
        try {
          renderEditorCanvas();
        } finally {
          V6.skipHeavyInRender = false;
          page.images = origImages;
        }

        const bgCanvas = document.createElement('canvas');
        bgCanvas.width = mainCanvas.width;
        bgCanvas.height = mainCanvas.height;
        const bctx = bgCanvas.getContext('2d');
        if (bctx) bctx.drawImage(mainCanvas, 0, 0);

        let imgEl = EditorRuntime.imageCache.get(imgObj.src);
        if (!imgEl && imgObj.src) {
          imgEl = new Image();
          imgEl.src = imgObj.src;
          EditorRuntime.imageCache.set(imgObj.src, imgEl);
        }

        V8.dragCache = { id: imgObj.id, canvas: bgCanvas, imgEl };
        v8BlitMovingImage(imgObj);
      } catch (err) {
        console.warn('[v8] drag cache fallback', err);
        V8.dragCache = null;
      }
    }

    function v8BlitMovingImage(imgObj) {
      const mainCanvas = document.getElementById('editor-main-canvas');
      const dc = V8.dragCache;
      if (!mainCanvas || !dc || !imgObj) return;
      const ctx = mainCanvas.getContext('2d');
      if (!ctx) return;

      const page = v4SafeActivePage();
      const rs = V6.rasterScale || v6TargetRasterScale(page, AppState.editorUi.zoom || 1);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, mainCanvas.width, mainCanvas.height);
      ctx.drawImage(dc.canvas, 0, 0);
      if (dc.imgEl && dc.imgEl.complete && dc.imgEl.naturalWidth > 0) {
        const L = page ? v4EnsureLayers(page) : null;
        const lid = v4LayerOf(imgObj);
        const op = L && L[lid] ? L[lid].opacity : 1;
        ctx.setTransform(rs, 0, 0, rs, 0, 0);
        ctx.globalAlpha = op;
        ctx.drawImage(dc.imgEl, imgObj.x ?? 40, imgObj.y ?? 40, imgObj.width ?? 200, imgObj.height ?? 150);
      }
      ctx.restore();
    }

    function v8ScheduleMovingImageBlit(imgObj) {
      V8.dragPendingTarget = imgObj;
      // DOM の操作枠（8ハンドル付きフレーム）を直接移動・リサイズして DOM 再生成をゼロにする
      const frame = document.querySelector(`[data-step5-image-id="${CSS.escape(imgObj.id)}"]`);
      if (frame) {
        frame.style.left = `${imgObj.x ?? 40}px`;
        frame.style.top = `${imgObj.y ?? 40}px`;
        frame.style.width = `${imgObj.width ?? 200}px`;
        frame.style.height = `${imgObj.height ?? 150}px`;
      }
      if (V8.dragRaf) return;
      V8.dragRaf = requestAnimationFrame(() => {
        V8.dragRaf = 0;
        const tgt = V8.dragPendingTarget;
        V8.dragPendingTarget = null;
        if (!tgt) return;
        if (V8.dragCache) v8BlitMovingImage(tgt);
        else {
          V6.skipHeavyInRender = true;
          try { renderEditorCanvas(); } finally { V6.skipHeavyInRender = false; }
        }
      });
    }

    if (typeof startObjectTransform === 'function') {
      const _v8o_startObjectTransform = startObjectTransform;
      startObjectTransform = function (e, kind, mode, target, handle) {
        const r = _v8o_startObjectTransform.apply(this, arguments);
        if (kind === 'image' && target) {
          v8PrepareImageDragCache(target);
        }
        return r;
      };
    }

    if (typeof handleStep5GlobalPointerMove === 'function') {
      const _v8o_step5Move = handleStep5GlobalPointerMove;
      handleStep5GlobalPointerMove = function (e) {
        const op = Step5State.transformOp;
        if (op && op.kind === 'image') {
          const origRender = renderEditorCanvas;
          renderEditorCanvas = function () { v8ScheduleMovingImageBlit(op.target); };
          try {
            return _v8o_step5Move.apply(this, arguments);
          } finally {
            renderEditorCanvas = origRender;
          }
        }
        return _v8o_step5Move.apply(this, arguments);
      };
    }

    if (typeof handleStep5GlobalPointerUp === 'function') {
      const _v8o_step5Up = handleStep5GlobalPointerUp;
      handleStep5GlobalPointerUp = function () {
        const hadImg = Step5State.transformOp && Step5State.transformOp.kind === 'image';
        if (V8.dragRaf) { cancelAnimationFrame(V8.dragRaf); V8.dragRaf = 0; }
        V8.dragCache = null;
        V8.dragPendingTarget = null;
        V6.deferSave = true;
        try {
          const r = _v8o_step5Up.apply(this, arguments);
          if (hadImg) renderEditorCanvas();
          return r;
        } finally {
          V6.deferSave = false;
        }
      };
    }

    // 動かすモード（moveツール）での画像・テキストドラッグも同様に高速化
    const _v8o_editorDown = handleEditorPointerDown;
    handleEditorPointerDown = function (e) {
      const r = _v8o_editorDown.apply(this, arguments);
      if (AppState.editorUi.activeTool === 'move' && EditorRuntime.movingTarget?.kind === 'image') {
        v8PrepareImageDragCache(EditorRuntime.movingTarget.obj);
      }
      return r;
    };

    const _v8o_editorMove = handleEditorPointerMove;
    handleEditorPointerMove = function (e) {
      if (AppState.editorUi.activeTool === 'move' && EditorRuntime.movingTarget?.kind === 'image') {
        const tgt = EditorRuntime.movingTarget.obj;
        const origRender = renderEditorCanvas;
        renderEditorCanvas = function () { v8ScheduleMovingImageBlit(tgt); };
        try {
          return _v8o_editorMove.apply(this, arguments);
        } finally {
          renderEditorCanvas = origRender;
        }
      }
      return _v8o_editorMove.apply(this, arguments);
    };

    const _v8o_editorUp = handleEditorPointerUp;
    handleEditorPointerUp = function () {
      const hadImg = EditorRuntime.movingTarget?.kind === 'image';
      if (V8.dragRaf) { cancelAnimationFrame(V8.dragRaf); V8.dragRaf = 0; }
      V8.dragCache = null;
      V8.dragPendingTarget = null;
      const r = _v8o_editorUp.apply(this, arguments);
      if (hadImg) renderEditorCanvas();
      return r;
    };

    // 2本指ジェスチャー割り込み時は画像／テキスト変形も元座標へ安全に戻す
    const _v8o_v5Cancel = v5CancelDrawing;
    v5CancelDrawing = function () {
      try {
        const op = typeof Step5State !== 'undefined' ? Step5State.transformOp : null;
        if (op && op.target) {
          op.target.x = op.origX;
          op.target.y = op.origY;
          if (typeof op.origW === 'number') op.target.width = op.origW;
          if (typeof op.origH === 'number') op.target.height = op.origH;
        }
        if (V8.dragRaf) { cancelAnimationFrame(V8.dragRaf); V8.dragRaf = 0; }
        V8.dragCache = null;
        V8.dragPendingTarget = null;
        V8.emaPt = null;
      } catch (_) { /* noop */ }
      return _v8o_v5Cancel.apply(this, arguments);
    };

    /* ---------- E. 他アプリからの画像／PDF ドロップ＆ペースト挿入 ---------- */
    function v8PlaceDataUrlOnPage(dataUrl, natW, natH, clientX, clientY) {
      if (AppState.currentView !== 'editor' || !getActiveEditorPage()) {
        const pg = v5MakeBgPage(dataUrl, natW, natH);
        const nowInfo = formatNowTimestamp(new Date());
        v5CreateNoteWithPages(`画像 ${nowInfo.dateKey}`, [pg]);
        showSnackbar('ドロップされた画像から新規ノートを作成しました');
        return;
      }
      if (v4WriteBlocked(false)) {
        AppState.editorUi.activeLayerId = 'student';
        const page = getActiveEditorPage();
        if (page) { const L = v4EnsureLayers(page); L.student.visible = true; L.student.locked = false; }
      }
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page) return;

      const maxW = 300;
      const scale = natW > maxW ? maxW / natW : 1;
      const w = Math.max(72, Math.round(natW * scale));
      const h = Math.max(54, Math.round(natH * scale));
      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      let x = (baseW - w) / 2;
      let y = (baseH - h) / 2;
      if (typeof clientX === 'number' && typeof clientY === 'number') {
        const pt = getEditorCanvasCoords(clientX, clientY);
        x = Math.max(8, Math.min(baseW - w - 8, Math.round(pt.x - w / 2)));
        y = Math.max(8, Math.min(baseH - h - 8, Math.round(pt.y - h / 2)));
      }

      pushEditorUndoSnapshot();
      const imgObj = {
        id: generateId('img'), x, y, width: w, height: h,
        src: dataUrl, rotation: 0, layerId: v4ActiveLayerId(),
      };
      page.images.push(imgObj);
      EditorRuntime.selectedMoveObjId = imgObj.id;
      if (typeof Step5State !== 'undefined') {
        Step5State.selectedImageId = imgObj.id;
        Step5State.selectedTextId = null;
      }
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      setEditorActiveTool('move');
      renderEditorCanvas();
      showSnackbar('画像をページに挿入しました（ドラッグで移動・ハンドルでリサイズ）');
    }

    function v8InsertImageSource(src, clientX, clientY) {
      const img = new Image();
      if (/^https?:\/\//i.test(src)) img.crossOrigin = 'anonymous';
      img.onload = () => {
        let finalSrc = src;
        try {
          const maxSide = AppState.systemOptions.exportHighResolutionImage ? 2000 : 1280;
          const ratio = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
          const off = document.createElement('canvas');
          off.width = Math.max(1, Math.round(img.naturalWidth * ratio));
          off.height = Math.max(1, Math.round(img.naturalHeight * ratio));
          { const oc = off.getContext('2d'); oc.imageSmoothingQuality = 'high'; oc.drawImage(img, 0, 0, off.width, off.height); }
          finalSrc = /^data:image\/(png|gif|svg)/i.test(src) || /\.(png|gif|svg)(\?|$)/i.test(src) ? off.toDataURL('image/png') : v11FitJpeg(off, Math.min(1200000, v11Budget(1)), 0.92);
        } catch (_) {
          // CORS等で canvas 出力できない場合は元URLのまま保持
          finalSrc = src;
        }
        v8PlaceDataUrlOnPage(finalSrc, img.naturalWidth || 300, img.naturalHeight || 220, clientX, clientY);
      };
      img.onerror = () => showSnackbar('ドロップされた画像を読み込めませんでした');
      img.src = src;
    }

    function v8InsertImageFile(file, clientX, clientY) {
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => v8InsertImageSource(reader.result, clientX, clientY);
      reader.onerror = () => showSnackbar('画像ファイルを読み込めませんでした');
      reader.readAsDataURL(file);
    }

    function v8ExtractUrlFromDrop(dt) {
      if (!dt) return '';
      const html = dt.getData && dt.getData('text/html');
      if (html) {
        const m = html.match(/<img[^>]+src=["']([^"']+)["']/i);
        if (m && m[1]) return m[1];
      }
      const uriList = dt.getData && dt.getData('text/uri-list');
      if (uriList) {
        const line = uriList.split(/\r?\n/).find((l) => l && !l.startsWith('#'));
        if (line) return line.trim();
      }
      return '';
    }

    function v8HasDroppable(dt) {
      if (!dt) return false;
      const types = Array.from(dt.types || []);
      return types.includes('Files') || types.includes('text/uri-list') || types.includes('text/html') ||
             types.some((t) => /^image\//i.test(t) || /public\.(image|jpeg|png|heic)/i.test(t));
    }

    /* ---------- F. 初期化（initApp から自動呼び出し） ---------- */
    function initV8Features() {
      try {
        // 1. モードバー再タップトグル（書く／消す／選ぶ／文字）
        const modeBar = document.getElementById('editor-mode-bar');
        modeBar?.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-editor-tool]');
          if (!btn) return;
          const tool = btn.dataset.editorTool;
          const hasSub = tool === 'pen' || tool === 'eraser' || tool === 'select' || tool === 'text';
          if (AppState.editorUi.activeTool === tool && hasSub) {
            e.stopImmediatePropagation();
            e.preventDefault();
            if (Step4State.openPopover || Step5State.openPopover) {
              Step4State.openPopover = null;
              Step5State.openPopover = null;
              V8.subbarOpen = false;
            } else {
              V8.subbarOpen = !V8.subbarOpen;
            }
            if (typeof renderStep4Subbar === 'function') renderStep4Subbar();
            if (typeof renderStep5Toolbars === 'function') renderStep5Toolbars();
            v8SyncSubbarVisibility();
          }
        }, true);

        // 2. サブバー・カラー一覧の外側タップで閉じる
        document.addEventListener('pointerdown', (e) => {
          if (AppState.currentView !== 'editor') return;
          if (e.target.closest('#editor-floating-subbar-host') || e.target.closest('#editor-mode-bar')) return;

          const popOpen = Boolean(Step4State.openPopover || (typeof Step5State !== 'undefined' && Step5State.openPopover));
          if (popOpen || V8.subbarOpen) {
            if (popOpen) {
              Step4State.openPopover = null;
              if (typeof Step5State !== 'undefined') Step5State.openPopover = null;
              V8.justDismissedPopover = true;
              setTimeout(() => { V8.justDismissedPopover = false; }, 0);
            }
            V8.subbarOpen = false;
            if (typeof renderStep4Subbar === 'function') renderStep4Subbar();
            if (typeof renderStep5Toolbars === 'function') renderStep5Toolbars();
            v8SyncSubbarVisibility();
          }
        }, true);

        // 3. 他アプリからのドラッグ＆ドロップ（iPad Split View / Safari / ファイル対応）
        const dropEl = document.getElementById('v8-drop-overlay');
        const showDrop = (on) => dropEl?.classList.toggle('hidden', !on);

        document.addEventListener('dragenter', (e) => {
          if (!v8HasDroppable(e.dataTransfer)) return;
          e.preventDefault();
          V8.dragDepth += 1;
          showDrop(true);
        });
        document.addEventListener('dragover', (e) => {
          if (!v8HasDroppable(e.dataTransfer)) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
          showDrop(true);
        });
        document.addEventListener('dragleave', () => {
          V8.dragDepth = Math.max(0, V8.dragDepth - 1);
          if (V8.dragDepth === 0) showDrop(false);
        });
        document.addEventListener('drop', (e) => {
          V8.dragDepth = 0;
          showDrop(false);
          const dt = e.dataTransfer;
          if (!dt) return;

          const files = Array.from(dt.files || []);
          const imgFiles = files.filter((f) => /^image\//i.test(f.type) || /\.(png|jpe?g|gif|webp|heic|bmp|svg)$/i.test(f.name || ''));
          const pdfFile = files.find((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || ''));

          if (imgFiles.length || pdfFile) {
            e.preventDefault();
            imgFiles.forEach((f, idx) => v8InsertImageFile(f, e.clientX + idx * 18, e.clientY + idx * 18));
            if (pdfFile) {
              if (AppState.currentView === 'editor') v4ImportPdfFile(pdfFile);
              else v5CreateNoteFromPdf(pdfFile);
            }
            return;
          }

          // iPad Split View で Safari 等から直接画像をドラッグした場合（File ではなく URL/HTML のとき）
          const url = v8ExtractUrlFromDrop(dt);
          if (url) {
            e.preventDefault();
            v8InsertImageSource(url, e.clientX, e.clientY);
          }
        });

        // 4. クリップボードからの画像貼り付けもサポート
        document.addEventListener('paste', (e) => {
          const tag = (document.activeElement?.tagName || '').toLowerCase();
          if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;
          const items = Array.from(e.clipboardData?.items || []);
          const imgItem = items.find((it) => /^image\//i.test(it.type));
          if (imgItem) {
            const f = imgItem.getAsFile();
            if (f) { e.preventDefault(); v8InsertImageFile(f); }
          }
        });

        v8SyncSubbarVisibility();
      } catch (err) {
        console.error('[v8] init failed', err);
      }
    }


    /* =========================================================================
       [v9.0] Liquid Glass コンポーネント連携 / 選ぶモード2秒長押しメニュー /
              ペン設定＆＋メニュー再現度向上 / iOS選択抑止
       ========================================================================= */
    const V9 = {
      lgReady: false,
      longPressTimer: 0,
      longPressOrigin: null,
      suppressNextUp: false,
      penBackup: null,
      recentColors: ['#7D7618', '#5E35B1', '#00897B', '#E65100', '#37474F'],
    };

    /* ---------- A. Liquid Glass (https://liquidglass.dev/docs/) スイッチ＆スライダー連携 ---------- */
    function v9UpgradeLiquidGlassControls(root = document) {
      if (!V9.lgReady) return;
      try {
        // 1. <lg-switch> への置き換え（裏のネイティブ <input id="opt-..."> と双方向同期）
        if (customElements.get('lg-switch')) {
          root.querySelectorAll('label.m3-switch').forEach((lbl) => {
            const inp = lbl.querySelector('input[type="checkbox"]');
            if (!inp) return;
            let lg = lbl.querySelector('lg-switch');
            if (!lg) {
              lg = document.createElement('lg-switch');
              lg.setAttribute('aria-label', lbl.closest('.step6-opt-row, .step6-opt-subrow')?.querySelector('span')?.textContent?.trim() || 'toggle');
              if (inp.checked) lg.setAttribute('checked', '');
              lg.checked = inp.checked;
              lbl.classList.add('v9-lg-done');
              lbl.appendChild(lg);
              // WebKit で <label> が裏の <input> を二重トグルするのを防止
              lbl.addEventListener('click', (e) => {
                if (e.target.tagName === 'LG-SWITCH' || (e.target.closest && e.target.closest('lg-switch'))) {
                  e.preventDefault();
                }
              });
              lg.addEventListener('change', () => {
                if (inp.checked !== Boolean(lg.checked)) {
                  inp.checked = Boolean(lg.checked);
                  inp.dispatchEvent(new Event('change', { bubbles: true }));
                }
              });
              inp.addEventListener('change', () => { lg.checked = inp.checked; });
            } else {
              lg.checked = inp.checked;
            }
          });
        }

        // 2. <lg-slider> への置き換え（裏の <input type="range"> と双方向同期）
        if (customElements.get('lg-slider')) {
          root.querySelectorAll('#opt-longPressDelay, #step4-width-slider, #step4-opacity-slider, #v4-layer-rows input[type="range"]').forEach((inp) => {
            if (inp.dataset.lgHidden === '1') {
              const ex = inp.nextElementSibling;
              if (ex && ex.tagName === 'LG-SLIDER') ex.value = Number(inp.value);
              return;
            }
            const sl = document.createElement('lg-slider');
            sl.setAttribute('min', inp.min || '0');
            sl.setAttribute('max', inp.max || '100');
            sl.setAttribute('step', inp.step || '1');
            sl.setAttribute('value', inp.value || '0');
            sl.value = Number(inp.value);
            if (inp.getAttribute('aria-label')) sl.setAttribute('label', inp.getAttribute('aria-label'));
            inp.dataset.lgHidden = '1';
            inp.insertAdjacentElement('afterend', sl);

            const syncBack = (evName) => {
              inp.value = String(sl.value);
              inp.dispatchEvent(new Event(evName, { bubbles: true }));
            };
            sl.addEventListener('input', () => syncBack('input'));
            sl.addEventListener('change', () => syncBack('change'));
          });
        }
      } catch (err) {
        console.warn('[v9] Liquid Glass upgrade skipped:', err);
      }
    }

    const _v9o_syncSysOpt = syncSystemOptionsModalUI;
    syncSystemOptionsModalUI = function () {
      const r = _v9o_syncSysOpt.apply(this, arguments);
      v9UpgradeLiquidGlassControls(document.getElementById('step6-system-options-modal') || document);
      return r;
    };

    const _v9o_v4RenderLayers = v4RenderLayerPanel;
    v4RenderLayerPanel = function () {
      const r = _v9o_v4RenderLayers.apply(this, arguments);
      v9UpgradeLiquidGlassControls(document.getElementById('v4-layer-panel') || document);
      return r;
    };

    /* ---------- B. 選ぶモード 2秒長押しポップアップ（IMG_5582）＆ iOS青い選択抑止 ---------- */
    function v9ClearLongPressTimer() {
      if (V9.longPressTimer) {
        clearTimeout(V9.longPressTimer);
        V9.longPressTimer = 0;
      }
      V9.longPressOrigin = null;
    }

    function v9HideSelectCallout() {
      document.getElementById('v9-select-callout')?.classList.add('hidden');
    }

    function v9ShowSelectCallout(clientX, clientY, pt) {
      const el = document.getElementById('v9-select-callout');
      if (!el) return;
      el.dataset.ptX = String(Math.round(pt.x));
      el.dataset.ptY = String(Math.round(pt.y));
      el.style.left = `${Math.max(150, Math.min(window.innerWidth - 150, clientX))}px`;
      el.style.top = `${Math.max(96, clientY)}px`;
      el.classList.remove('hidden');
    }

    async function v9HandleSelectCalloutAction(act) {
      const el = document.getElementById('v9-select-callout');
      const px = Number(el?.dataset.ptX || 120);
      const py = Number(el?.dataset.ptY || 140);
      v9HideSelectCallout();

      if (act === 'paste') {
        let pasted = false;
        try {
          if (navigator.clipboard && navigator.clipboard.read) {
            const items = await navigator.clipboard.read();
            for (const item of items) {
              const imgType = item.types.find((t) => /^image\//i.test(t));
              if (imgType) {
                const blob = await item.getType(imgType);
                v8InsertImageFile(blob, undefined, undefined);
                pasted = true;
                break;
              }
            }
          }
        } catch (_) { /* 権限なし時はテキストまたは複製へフォールバック */ }
        if (!pasted) {
          try {
            if (navigator.clipboard && navigator.clipboard.readText) {
              const txt = await navigator.clipboard.readText();
              if (txt && txt.trim()) {
                setEditorActiveTool('text');
                createTextBoxAt(px, py, { content: txt.trim() });
                pasted = true;
              }
            }
          } catch (_) {}
        }
        if (!pasted) {
          if (Step4State.selectedStrokeIds?.length) duplicateSelectedStrokes();
          else showSnackbar('クリップボードに貼り付け可能な画像・テキストがありません');
        }
      } else if (act === 'text') {
        setEditorActiveTool('text');
        V8.subbarOpen = true;
        v8SyncSubbarVisibility();
        createTextBoxAt(px - 20, py - 16);
      } else if (act === 'sticky') {
        setEditorActiveTool('text');
        const page = getActiveEditorPage();
        if (page) {
          createTextBoxAt(px - 80, py - 50, {
            width: 210, height: 120, content: 'ふせんメモ', boxStyle: 'sticky', fontSize: 15, bold: false,
          });
        }
      } else if (act === 'item') {
        document.getElementById('editor-image-file-input')?.click();
      } else if (act === 'shape') {
        setEditorActiveTool('pen');
        Step4State.openPopover = 'shape-picker';
        V8.subbarOpen = true;
        renderStep4Subbar();
      }
    }

    /* ---------- C. ペン設定ポップオーバー再現（IMG_5581） ---------- */
    const V9_PEN_TYPES = [
      { id: 'pen', icon: 'edit', label: '丸ペン', op: 1.0 },
      { id: 'highlighter', icon: 'ink_highlighter', label: '蛍光ペン', op: 0.45 },
      { id: 'calligraphy', icon: 'stylus_note', label: 'カリグラフィ', op: 1.0 },
      { id: 'fountain', icon: 'draw', label: '万年筆', op: 0.92 },
      { id: 'brush', icon: 'brush', label: 'ブラシ', op: 0.85 },
    ];
    const V9_STD_COLORS = [
      '#000000', '#FF0000', '#0000FF', '#008800', '#FF7700',
      '#8E8E93', '#FFFFFF', '#FF40FF', '#00A8FF', '#FFE600',
    ];

    const _v9o_renderPenFloatingBar = renderPenFloatingBar;
    renderPenFloatingBar = function (host) {
      if (Step4State.openPopover !== 'pen-settings') {
        V9.penBackup = null;
        const r = _v9o_renderPenFloatingBar.apply(this, arguments);
        v9UpgradeLiquidGlassControls(host);
        return r;
      }

      const activePreset = getActivePenPreset();
      if (!V9.penBackup || V9.penBackup.id !== activePreset.id) {
        V9.penBackup = deepClone(activePreset);
      }

      const activeShape = STEP4_SHAPE_MODES.find((m) => m.id === Step4State.shapeMode) || STEP4_SHAPE_MODES[0];
      const isShapeNonFreehand = Step4State.shapeMode !== 'freehand';
      const presetBtnsHtml = AppState.penPresets.map((preset) => {
        const isActive = preset.id === activePreset.id;
        const previewH = Math.max(2, Math.min(13, preset.width * 0.72));
        return `<button type="button" class="step4-circle-btn ${isActive ? 'is-active' : ''}" data-step4-pen-id="${preset.id}" aria-label="${preset.name}">
          <span style="display:block;width:20px;height:${previewH}px;border-radius:999px;background:${preset.color};opacity:${preset.opacity};"></span>
        </button>`;
      }).join('');

      const penType = activePreset.type || 'pen';
      const activeTypeMeta = V9_PEN_TYPES.find((t) => t.id === penType) || V9_PEN_TYPES[0];
      const opacityPct = Math.round((activePreset.opacity ?? 1) * 100);
      const previewLineH = Math.max(2, Math.min(20, activePreset.width));

      const stdHtml = V9_STD_COLORS.map((hex) => {
        const on = (activePreset.color || '').toLowerCase() === hex.toLowerCase();
        return `<button type="button" class="v9-swatch ${on ? 'is-active' : ''}" data-v9-pen-color="${hex}" style="background:${hex};" aria-label="${hex}"></button>`;
      }).join('');
      const recHtml = V9.recentColors.map((hex) => {
        const on = (activePreset.color || '').toLowerCase() === hex.toLowerCase();
        return `<button type="button" class="v9-swatch ${on ? 'is-active' : ''}" data-v9-pen-color="${hex}" style="background:${hex};" aria-label="履歴 ${hex}"></button>`;
      }).join('');

      host.innerHTML = `
        <div class="m3-pill pointer-events-auto px-2.5 py-1.5 gap-2" role="toolbar" aria-label="ペンプリセット">
          ${presetBtnsHtml}
          <span class="w-px h-6 mx-0.5" style="background:var(--md-outline-variant);"></span>
          <button type="button" id="btn-step4-shape-toggle" class="step4-circle-btn ${isShapeNonFreehand ? 'is-shape-active is-active' : ''}" aria-label="定規・図形切替">
            <span class="material-symbols-outlined" style="font-size:20px;">${isShapeNonFreehand ? activeShape.icon : 'straighten'}</span>
          </button>
        </div>
        <div id="step4-pen-popover" class="v9-pen-panel pointer-events-auto">
          <div class="v9-pen-head">
            <button type="button" id="v9-pen-cancel">キャンセル</button>
            <span class="text-sm font-bold">ペン設定</span>
            <button type="button" id="v9-pen-done">完了</button>
          </div>
          <div class="v9-pen-styles">
            <div class="v9-pen-preview-circle">
              <div id="step4-pen-live-preview" style="width:100%;height:${previewLineH}px;border-radius:999px;border-top:${activePreset.dashed ? `${Math.max(2, previewLineH / 2)}px dashed ${activePreset.color}` : 'none'};background:${activePreset.dashed ? 'transparent' : activePreset.color};opacity:${activePreset.opacity};"></div>
            </div>
            ${V9_PEN_TYPES.map((pt) => `
              <button type="button" class="v9-pen-style-btn ${penType === pt.id ? 'is-active' : ''}" data-v9-pen-type="${pt.id}" title="${pt.label}">
                <span class="material-symbols-outlined" style="font-size:22px;">${pt.icon}</span>
              </button>
            `).join('')}
          </div>
          <div class="v9-pen-grid">
            <div class="space-y-2.5">
              <div class="text-xs font-bold px-1" style="color:var(--md-on-surface-variant);">${activeTypeMeta.label}</div>
              <div class="v9-pen-box">
                <div class="v9-pen-row" data-v9-dash="false">
                  <span class="flex items-center gap-2"><span class="material-symbols-outlined" style="font-size:18px;color:${!activePreset.dashed ? '#007AFF' : 'var(--md-outline)'};">${!activePreset.dashed ? 'check_box' : 'check_box_outline_blank'}</span>実線</span>
                </div>
                <div class="v9-pen-row" data-v9-dash="true">
                  <span class="flex items-center gap-2"><span class="material-symbols-outlined" style="font-size:18px;color:${activePreset.dashed ? '#007AFF' : 'var(--md-outline)'};">${activePreset.dashed ? 'check_box' : 'check_box_outline_blank'}</span>破線</span>
                </div>
              </div>
              <div class="v9-pen-box">
                <div class="v9-pen-row" style="background:var(--md-surface-container-high); cursor:default;">
                  <span>インク色</span>
                  <span style="width:20px;height:20px;border-radius:4px;border:1px solid rgba(0,0,0,0.2);background:${activePreset.color};"></span>
                </div>
                <div class="px-3 py-2 space-y-1.5 border-b" style="border-color:var(--md-outline-variant);">
                  <div class="flex justify-between text-xs"><span>不透明度</span><span id="step4-opacity-val" class="tabular-nums font-semibold">${opacityPct}%</span></div>
                  <input id="step4-opacity-slider" type="range" min="10" max="100" step="1" value="${opacityPct}" aria-label="不透明度" />
                </div>
                <div class="px-3 py-2 space-y-1.5">
                  <div class="flex justify-between text-xs"><span>太さ</span><span id="step4-width-val" class="tabular-nums font-semibold">${Number(activePreset.width).toFixed(1)}</span></div>
                  <input id="step4-width-slider" type="range" min="1" max="32" step="0.5" value="${activePreset.width}" aria-label="太さ" />
                </div>
              </div>
            </div>
            <div class="v9-pen-box p-3 space-y-3">
              <div>
                <div class="text-xs font-bold mb-2" style="color:var(--md-on-surface-variant);">標準</div>
                <div class="v9-pen-swatch-grid">${stdHtml}</div>
              </div>
              <div>
                <div class="text-xs font-bold mb-2" style="color:var(--md-on-surface-variant);">履歴</div>
                <div class="v9-pen-swatch-grid">${recHtml}</div>
              </div>
            </div>
          </div>
        </div>
      `;

      host.querySelectorAll('[data-step4-pen-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const penId = btn.dataset.step4PenId;
          if (AppState.editorUi.activePenPresetId === penId) {
            Step4State.openPopover = null;
          } else {
            AppState.editorUi.activePenPresetId = penId;
            V9.penBackup = null;
          }
          renderStep4Subbar();
        });
      });

      host.querySelector('#btn-step4-shape-toggle')?.addEventListener('click', (e) => {
        e.stopPropagation();
        Step4State.openPopover = 'shape-picker';
        renderStep4Subbar();
      });

      host.querySelector('#step4-pen-popover')?.addEventListener('click', (e) => e.stopPropagation());
      host.querySelector('#step4-pen-popover')?.addEventListener('pointerdown', (e) => e.stopPropagation());

      host.querySelector('#v9-pen-cancel')?.addEventListener('click', () => {
        if (V9.penBackup) Object.assign(activePreset, V9.penBackup);
        V9.penBackup = null;
        Step4State.openPopover = null;
        renderStep4Subbar();
      });
      host.querySelector('#v9-pen-done')?.addEventListener('click', () => {
        V9.penBackup = null;
        Step4State.openPopover = null;
        saveState();
        renderStep4Subbar();
      });

      host.querySelectorAll('[data-v9-pen-type]').forEach((b) => {
        b.addEventListener('click', () => {
          activePreset.type = b.dataset.v9PenType;
          if (activePreset.type === 'highlighter' && activePreset.opacity > 0.7) activePreset.opacity = 0.45;
          else if (activePreset.type === 'pen' && activePreset.opacity < 0.7) activePreset.opacity = 1.0;
          saveState();
          renderStep4Subbar();
        });
      });

      host.querySelectorAll('[data-v9-dash]').forEach((r) => {
        r.addEventListener('click', () => {
          activePreset.dashed = r.dataset.v9Dash === 'true';
          saveState();
          renderStep4Subbar();
        });
      });

      host.querySelectorAll('[data-v9-pen-color]').forEach((sw) => {
        sw.addEventListener('click', () => {
          const hex = sw.dataset.v9PenColor;
          activePreset.color = hex;
          V9.recentColors = [hex, ...V9.recentColors.filter((c) => c.toLowerCase() !== hex.toLowerCase())].slice(0, 5);
          saveState();
          renderStep4Subbar();
        });
      });

      host.querySelector('#step4-width-slider')?.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        activePreset.width = val;
        const valEl = host.querySelector('#step4-width-val');
        if (valEl) valEl.textContent = val.toFixed(1);
        const dot = host.querySelector(`[data-step4-pen-id="${activePreset.id}"] span`);
        if (dot) dot.style.height = `${Math.max(2, Math.min(13, val * 0.72))}px`;
        const pv = host.querySelector('#step4-pen-live-preview');
        if (pv) pv.style.height = `${Math.max(2, Math.min(20, val))}px`;
        V6.deferSave = true; saveState(); V6.deferSave = false;
      });

      host.querySelector('#step4-opacity-slider')?.addEventListener('input', (e) => {
        const pct = parseInt(e.target.value, 10);
        const alpha = Math.max(0.1, Math.min(1, pct / 100));
        activePreset.opacity = alpha;
        const valEl = host.querySelector('#step4-opacity-val');
        if (valEl) valEl.textContent = `${pct}%`;
        const dot = host.querySelector(`[data-step4-pen-id="${activePreset.id}"] span`);
        if (dot) dot.style.opacity = String(alpha);
        const pv = host.querySelector('#step4-pen-live-preview');
        if (pv) pv.style.opacity = String(alpha);
        V6.deferSave = true; saveState(); V6.deferSave = false;
      });

      v9UpgradeLiquidGlassControls(host);
    };

    /* ---------- D. ＋ メニュー内サブメニュー（図形 / インポート）（IMG_5583） ---------- */
    function v9SetupInsertSubmenus() {
      const menu = document.getElementById('editor-insert-menu');
      const mainBox = document.getElementById('v9-insert-main');
      const subBox = document.getElementById('v9-insert-sub');
      if (!menu || !mainBox || !subBox) return;

      const showMain = () => {
        mainBox.classList.remove('hidden');
        subBox.classList.add('hidden');
      };

      document.getElementById('btn-editor-insert')?.addEventListener('click', showMain, true);

      menu.addEventListener('click', (e) => {
        const subTrig = e.target.closest('[data-v9-ins-sub]');
        if (subTrig) {
          e.stopImmediatePropagation();
          const kind = subTrig.dataset.v9InsSub;
          if (kind === 'shapes') {
            subBox.innerHTML = `
              <div class="v6-menu-sub-header">
                <button type="button" class="v6-menu-back" data-v9-ins-back><span class="material-symbols-outlined" style="font-size:18px;">chevron_left</span>戻る</button>
                <span class="v6-menu-sub-title">図形を追加</span><span class="w-10"></span>
              </div>
              <button type="button" class="m3-menu-item" data-v9-ins-shape="line"><span class="material-symbols-outlined">pen_size_2</span>直線</button>
              <button type="button" class="m3-menu-item" data-v9-ins-shape="arrow"><span class="material-symbols-outlined">arrow_right_alt</span>矢印</button>
              <button type="button" class="m3-menu-item" data-v9-ins-shape="rect"><span class="material-symbols-outlined">rectangle</span>四角形</button>
              <button type="button" class="m3-menu-item" data-v9-ins-shape="ellipse"><span class="material-symbols-outlined">circle</span>楕円</button>
            `;
          } else {
            subBox.innerHTML = `
              <div class="v6-menu-sub-header">
                <button type="button" class="v6-menu-back" data-v9-ins-back><span class="material-symbols-outlined" style="font-size:18px;">chevron_left</span>戻る</button>
                <span class="v6-menu-sub-title">インポート</span><span class="w-10"></span>
              </div>
              <button type="button" class="m3-menu-item" data-v9-ins-pdf><span class="material-symbols-outlined">picture_as_pdf</span>PDFを読み込む</button>
              <button type="button" class="m3-menu-item" data-v9-ins-img><span class="material-symbols-outlined">image</span>画像ファイルを読み込む</button>
            `;
          }
          mainBox.classList.add('hidden');
          subBox.classList.remove('hidden');
          return;
        }
        if (e.target.closest('[data-v9-ins-back]')) {
          e.stopPropagation();
          showMain();
          return;
        }
        const sh = e.target.closest('[data-v9-ins-shape]');
        if (sh) {
          e.stopPropagation();
          menu.classList.add('hidden');
          EditorRuntime.insertMenuOpen = false;
          showMain();
          Step4State.shapeMode = sh.dataset.v9InsShape;
          setEditorActiveTool('pen');
          showSnackbar('図形モードに切り替えました（ドラッグして描画）');
          return;
        }
        if (e.target.closest('[data-v9-ins-pdf]')) {
          e.stopPropagation();
          menu.classList.add('hidden');
          EditorRuntime.insertMenuOpen = false;
          showMain();
          document.getElementById('v4-pdf-file-input')?.click();
          return;
        }
        if (e.target.closest('[data-v9-ins-img]')) {
          e.stopPropagation();
          menu.classList.add('hidden');
          EditorRuntime.insertMenuOpen = false;
          showMain();
          document.getElementById('editor-image-file-input')?.click();
        }
      }, true);
    }

    /* ---------- E. 初期化（initApp から呼び出し） ---------- */
    function initV9Features() {
      try {
        v9SetupInsertSubmenus();

        // Liquid Glass モジュールの定義完了を待機して UI を自動アップグレード
        Promise.all([
          customElements.whenDefined('lg-switch'),
          customElements.whenDefined('lg-slider'),
        ]).then(() => {
          V9.lgReady = true;
          v9UpgradeLiquidGlassControls(document);
        }).catch(() => {});

        const vp = document.getElementById('editor-viewport');
        if (vp) {
          // iOS Safari 原生コンテキストメニュー・青い選択を完全抑止（テキスト編集欄を除く）
          vp.addEventListener('contextmenu', (e) => {
            if (!e.target.closest('[contenteditable="true"]')) e.preventDefault();
          });
          vp.addEventListener('selectstart', (e) => {
            if (!e.target.closest('[contenteditable="true"]')) e.preventDefault();
          });

          // 選ぶモード：2秒長押しで挿入コールアウトメニュー表示
          vp.addEventListener('pointerdown', (e) => {
            v9ClearLongPressTimer();
            if (AppState.currentView !== 'editor' || AppState.editorUi.activeTool !== 'select') return;
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            if (v5Touches().length >= 2) return;

            const origin = { id: e.pointerId, x: e.clientX, y: e.clientY, pt: getEditorCanvasCoords(e.clientX, e.clientY) };
            V9.longPressOrigin = origin;
            V9.longPressTimer = setTimeout(() => {
              V9.longPressTimer = 0;
              if (!V9.longPressOrigin || v5Touches().length >= 2) return;
              // 投げ縄・矩形選択の描きかけを取り消してコールアウト表示
              Step4State.isSelectingArea = false;
              Step4State.isMovingSelection = false;
              Step4State.lassoPoints = [];
              Step4State.selectRect = null;
              Step4State.activePointerId = null;
              V9.suppressNextUp = true;
              try { window.getSelection()?.removeAllRanges(); } catch (_) {}
              renderStep4Overlay();
              v9ShowSelectCallout(origin.x, origin.y, origin.pt);
            }, 2000);
          }, true);

          vp.addEventListener('pointermove', (e) => {
            if (!V9.longPressOrigin || e.pointerId !== V9.longPressOrigin.id) return;
            if (Math.hypot(e.clientX - V9.longPressOrigin.x, e.clientY - V9.longPressOrigin.y) > 12) {
              v9ClearLongPressTimer();
            }
          }, true);

          const stopLp = (e) => {
            v9ClearLongPressTimer();
            if (V9.suppressNextUp) {
              V9.suppressNextUp = false;
              e.stopImmediatePropagation();
            }
          };
          vp.addEventListener('pointerup', stopLp, true);
          vp.addEventListener('pointercancel', stopLp, true);
        }

        // コールアウト項目クリック＆外側タップ閉じ
        document.getElementById('v9-select-callout')?.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-v9-call]');
          if (!btn) return;
          e.stopPropagation();
          v9HandleSelectCalloutAction(btn.dataset.v9Call);
        });
        document.addEventListener('pointerdown', (e) => {
          const co = document.getElementById('v9-select-callout');
          if (co && !co.classList.contains('hidden') && !e.target.closest('#v9-select-callout')) {
            v9HideSelectCallout();
          }
        }, true);
      } catch (err) {
        console.error('[v9] init failed', err);
      }
    }

    /* =========================================================================
       8. アプリケーション初期化エントリポイント
       ========================================================================= */
    /* =====================================================================
       v10.0：ノート接続アニメーション／軽量スライダー同期
       ===================================================================== */
    const V10 = { busy: false, timers: [], openingCard: null, syncTimer: 0 };

    function v10Toast(text, ms) {
      const t = document.getElementById('v10-toast');
      if (!t) return;
      const tb = document.getElementById('editor-main-toolbar');
      const bottom = tb ? tb.getBoundingClientRect().bottom : 89;
      t.textContent = text;
      t.style.top = Math.round(bottom + 18) + 'px';
      t.classList.add('is-on');
      clearTimeout(V10.toastTimer);
      V10.toastTimer = setTimeout(() => t.classList.remove('is-on'), ms);
    }

    function v10ClearOpenTimers() {
      V10.timers.forEach((id) => clearTimeout(id));
      V10.timers = [];
    }

    function v10CancelOpen(returnHome = false) {
      v10ClearOpenTimers();
      document.getElementById('v10-open-dark-wrap')?.classList.remove('is-on');
      document.getElementById('v10-connecting-dim')?.classList.remove('is-on');
      document.getElementById('v10-open-layer')?.classList.remove('is-on');
      if (V10.openingCard) {
        V10.openingCard.classList.remove('v13-opening');
        V10.openingCard = null;
      }
      V10.busy = false;
      if (returnHome && AppState.currentView === 'editor' && typeof closeStep3NoteEditor === 'function') {
        closeStep3NoteEditor();
      }
      showSnackbar('接続をキャンセルしました', { duration: 1500 });
    }

    function initV10Features() {
      document.getElementById('v10-open-cancel-1')?.addEventListener('click', (e) => {
        e.stopPropagation();
        v10CancelOpen(false);
      });
      document.getElementById('v10-open-cancel-2')?.addEventListener('click', (e) => {
        e.stopPropagation();
        v10CancelOpen(true);
      });

      const origOpen = window.openNoteEditor;
      if (typeof origOpen === 'function') {
        window.openNoteEditor = function (noteId) {
          if (V10.busy) return;
          if (AppState.currentView === 'editor') { origOpen(noteId); return; }
          const layer = document.getElementById('v10-open-layer');
          const darkWrap = document.getElementById('v10-open-dark-wrap');
          const dim = document.getElementById('v10-connecting-dim');
          if (!layer || !darkWrap || !dim) { origOpen(noteId); return; }

          V10.busy = true;
          v10ClearOpenTimers();
          // クリックされたノートカードを赤い枠で強調（IMG_5638 準拠）
          const cardEl = document.querySelector(`.note-card-wrap[data-note-id="${CSS.escape(noteId)}"]`);
          if (cardEl) {
            cardEl.classList.add('v13-opening');
            V10.openingCard = cardEl;
          }
          layer.classList.add('is-on');
          darkWrap.classList.add('is-on');                   // ① 0.5秒：中央ダーク四角＋赤キャンセル
          V10.timers.push(setTimeout(() => {
            darkWrap.classList.remove('is-on');
            if (V10.openingCard) {
              V10.openingCard.classList.remove('v13-opening');
              V10.openingCard = null;
            }
            origOpen(noteId);                                // ノート画面へ
            V10.timers.push(setTimeout(() => {               // ② 0.3秒後にコンパクト「接続中…」0.5秒
              dim.classList.add('is-on');
              V10.timers.push(setTimeout(() => {
                dim.classList.remove('is-on');
                layer.classList.remove('is-on');
                V10.busy = false;
                V10.timers = [];
                v10Toast('接続しました。', 1700);            // ③ ツールバー直下にコンパクト表示
              }, 500));
            }, 300));
          }, 500));
        };
      }

      // スライダーの進捗色同期（--pct）
      const sync = (el) => {
        const min = Number(el.min || 0), max = Number(el.max || 100), v = Number(el.value);
        el.style.setProperty('--pct', (max > min ? ((v - min) / (max - min)) * 100 : 0) + '%');
      };
      const syncAll = () => document.querySelectorAll('input[type="range"]').forEach(sync);
      document.addEventListener('input', (e) => { if (e.target && e.target.type === 'range') sync(e.target); }, true);
      document.addEventListener('click', () => setTimeout(syncAll, 60), true);
      syncAll();
    }

    /* =====================================================================
       v13.0：同期中の上部バー表示（IMG_5642）／ホーム＋7項目メニュー（IMG_5641）／タブ履歴ボタン（IMG_5643）
       ===================================================================== */
    function initV13Features() {
      try {
        // 1. 同期中の上部バー表示＆Cancelバッジ（IMG_5642 準拠）
        const endTopbarSync = (cancelled = false) => {
          clearTimeout(V10.syncTimer);
          V10.syncTimer = 0;
          Step2Ui.isSyncing = false;
          document.getElementById('icon-cloud-sync')?.classList.remove('is-spinning');
          document.getElementById('v13-sync-status')?.classList.add('hidden');
          document.getElementById('v13-sync-cancel-badge')?.classList.add('hidden');
          document.getElementById('home-user-profile')?.classList.remove('hidden');
          if (cancelled) showSnackbar('同期をキャンセルしました', { duration: 1600 });
        };

        const v13TriggerCloudSync = () => {
          if (Step2Ui.isSyncing) {
            endTopbarSync(true);
            return;
          }
          Step2Ui.isSyncing = true;
          const folder = typeof findFolderById === 'function' ? findFolderById(AppState.selectedFolderId) : null;
          const label = document.getElementById('v13-sync-label');
          if (label) label.textContent = `${folder ? folder.name : 'マイボックス'} の同期中です`;

          document.getElementById('home-user-profile')?.classList.add('hidden');
          document.getElementById('v13-sync-status')?.classList.remove('hidden');
          document.getElementById('v13-sync-cancel-badge')?.classList.remove('hidden');
          document.getElementById('icon-cloud-sync')?.classList.add('is-spinning');

          V10.syncTimer = setTimeout(() => {
            AppState.notes.forEach((n) => { n.cloudSynced = true; });
            saveState();
            endTopbarSync(false);
            if (AppState.currentView === 'home') renderHomeView();
            showSnackbar('同期が完了しました（すべてのノートが最新です）', { duration: 2200 });
          }, 1600);
        };
        window.triggerCloudSync = v13TriggerCloudSync;
        document.getElementById('btn-cloud-sync')?.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          v13TriggerCloudSync();
        }, true);

        // 2. ホーム画面「＋」7項目ポップオーバー＆インポートサブメニュー（IMG_5641 準拠）
        const addMenu = document.getElementById('v5-home-add-menu');
        if (addMenu) {
          const renderHomeAddMain = () => {
            addMenu.innerHTML = `
              <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="blank">
                <span class="material-symbols-outlined">note_add</span><span>新規ノート作成</span>
              </button>
              <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="camera">
                <span class="material-symbols-outlined">photo_camera</span><span>カメラから読み込む</span>
              </button>
              <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="image">
                <span class="material-symbols-outlined">photo_library</span><span>写真／アルバムから読み込む</span>
              </button>
              <button type="button" class="v5-menu-item" role="menuitem" data-v13-home-sub="import">
                <span class="material-symbols-outlined">download</span><span>インポート</span>
                <span class="material-symbols-outlined v13-chev">chevron_right</span>
              </button>
              <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="link">
                <span class="material-symbols-outlined">cloud_download</span><span>リンクからノートを開く</span>
              </button>
              <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="folder">
                <span class="material-symbols-outlined">create_new_folder</span><span>フォルダ作成</span>
              </button>
              <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="join-box">
                <span class="material-symbols-outlined">group_add</span><span>ボックスに参加</span>
              </button>
            `;
          };
          renderHomeAddMain();

          const _v13o_toggleHomeMenu = v5ToggleHomeMenu;
          v5ToggleHomeMenu = function (force) {
            const willShow = typeof force === 'boolean' ? force : addMenu.classList.contains('hidden');
            if (willShow) renderHomeAddMain();
            const r = _v13o_toggleHomeMenu.apply(this, arguments);
            const btn = document.getElementById('btn-topbar-new-note');
            if (willShow && btn) {
              const br = btn.getBoundingClientRect();
              addMenu.style.top = `${Math.round(br.bottom + 8)}px`;
              addMenu.style.right = `${Math.max(8, Math.round(window.innerWidth - br.right - 2))}px`;
            }
            return r;
          };

          addMenu.addEventListener('click', (e) => {
            if (e.target.closest('[data-v13-home-sub="import"]')) {
              e.stopImmediatePropagation();
              addMenu.innerHTML = `
                <div class="v6-menu-sub-header">
                  <button type="button" class="v6-menu-back" data-v13-home-back><span class="material-symbols-outlined" style="font-size:18px;">chevron_left</span>戻る</button>
                  <span class="v6-menu-sub-title">インポート</span><span class="w-10"></span>
                </div>
                <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="pdf">
                  <span class="material-symbols-outlined">picture_as_pdf</span><span>PDFから新規ノート作成</span>
                </button>
                <button type="button" class="v5-menu-item" role="menuitem" data-v5-home="image">
                  <span class="material-symbols-outlined">image</span><span>画像から新規ノート作成</span>
                </button>
              `;
              return;
            }
            if (e.target.closest('[data-v13-home-back]')) {
              e.stopImmediatePropagation();
              renderHomeAddMain();
              return;
            }
            if (e.target.closest('[data-v5-home="join-box"]')) {
              e.stopImmediatePropagation();
              v5ToggleHomeMenu(false);
              if (typeof openStep6SystemOptionsModal === 'function') {
                openStep6SystemOptionsModal();
                if (typeof v6SwitchSysOptView === 'function') v6SwitchSysOptView('sysopt-participation-subview', '授業参加設定');
              }
            }
          }, true);
        }

        // 3. エディタタブバー右端の赤い履歴アイコン（IMG_5643 準拠）
        const _v13o_renderTabs = renderEditorTabBar;
        renderEditorTabBar = function () {
          const r = _v13o_renderTabs.apply(this, arguments);
          const wrap = document.getElementById('editor-tab-bar-wrap');
          if (wrap && !wrap.classList.contains('hidden') && !wrap.querySelector('.v13-tab-history-btn')) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'v13-tab-history-btn';
            btn.title = '最近使ったノート履歴';
            btn.setAttribute('aria-label', '最近使ったノート履歴');
            btn.innerHTML = '<span class="material-symbols-outlined" style="font-size:20px;">schedule</span>';
            btn.addEventListener('click', () => {
              const cnt = (AppState.editorUi.openTabIds || []).length;
              showSnackbar(`現在 ${cnt} 件のノートタブを開いています`, { duration: 1800 });
            });
            wrap.appendChild(btn);
          }
          return r;
        };
      } catch (err) {
        console.error('[v13] init failed', err);
      }
    }

    /* =========================================================================
       [v14.0] 本家レイアウト忠実再現（右ドック／4枠ツールバーカスタマイズ／
               Material You テーマ移設／中央 Liquid Glass アラート）
       ========================================================================= */
    const V14_DEFAULT_SLOTS = ['undo', 'redo', 'menu', 'fullscreen'];
    const V14_SLOTS_DEF = [
      { id: 'undo',        label: '取り消し',       shortLabel: '取り消し',   icon: 'undo',         selector: '#btn-editor-undo' },
      { id: 'redo',        label: '取り消しを戻す', shortLabel: 'やり直し',   icon: 'redo',         selector: '#btn-editor-redo' },
      { id: 'menu',        label: 'メニュー',       shortLabel: 'メニュー',   icon: 'menu',         selector: '[data-v14-slot="menu"]', required: true },
      { id: 'fullscreen',  label: '全画面表示',     shortLabel: '全画面',     icon: 'open_in_full', selector: '#btn-editor-fullscreen' },
      { id: 'layers',      label: 'レイヤー',       shortLabel: 'レイヤー',   icon: 'layers',       selector: '#btn-editor-layers' },
      { id: 'pencil-only', label: 'Pencilのみ描画', shortLabel: 'Pencilのみ', icon: 'stylus_note',  selector: '#btn-editor-pencil-only' },
      { id: 'search',      label: 'ノート内検索',   shortLabel: '検索',       icon: 'search',       dynamic: true, onClick: () => handleStep6RightMenuAction('note-search') },
      { id: 'paper',       label: 'ページ設定',     shortLabel: '用紙',       icon: 'description',  dynamic: true, onClick: () => openEditorPaperSettingsModal() },
    ];

    function v14ShowLiquidGlassAlert(title, message) {
      const bd = document.getElementById('v14-lg-alert-backdrop');
      const ttl = document.getElementById('v14-lg-alert-title');
      const msg = document.getElementById('v14-lg-alert-msg');
      const ok = document.getElementById('v14-lg-alert-ok');
      if (!bd) return;
      if (ttl) ttl.textContent = title || 'お知らせ';
      if (msg) msg.textContent = message || '';
      bd.classList.remove('hidden');
      setTimeout(() => ok?.focus?.(), 20);
    }
    window.v14ShowLiquidGlassAlert = v14ShowLiquidGlassAlert;

    function v14GetRightSlots() {
      const validIds = new Set(V14_SLOTS_DEF.map((s) => s.id));
      const raw = Array.isArray(AppState.editorUi?.rightToolbarSlots) ? AppState.editorUi.rightToolbarSlots : null;
      let list = raw ? raw.filter((id, idx) => validIds.has(id) && raw.indexOf(id) === idx).slice(0, 4) : [];
      if (!list.length) list = [...V14_DEFAULT_SLOTS];
      if (!list.includes('menu')) {
        if (list.length >= 4) list[list.length - 1] = 'menu';
        else list.push('menu');
      }
      AppState.editorUi.rightToolbarSlots = list;
      return list;
    }

    function v14EnsureDynamicSlotBtn(def) {
      const group = document.getElementById('v14-right-toolbar-group');
      if (!group || !def.dynamic) return null;
      let btn = group.querySelector(`[data-v14-slot="${def.id}"]`);
      if (!btn) {
        btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'editor-action-btn';
        btn.dataset.v14Slot = def.id;
        btn.title = def.label;
        btn.setAttribute('aria-label', def.label);
        btn.innerHTML = `<span class="material-symbols-rounded" style="font-size:20px;">${def.icon}</span><span class="editor-tool-label hidden sm:inline">${def.shortLabel}</span>`;
        btn.addEventListener('click', () => def.onClick?.());
        group.appendChild(btn);
      }
      return btn;
    }

    function v14ApplyRightToolbarSlots() {
      const group = document.getElementById('v14-right-toolbar-group');
      if (!group) return;
      const slots = v14GetRightSlots();
      V14_SLOTS_DEF.forEach((def) => {
        if (def.dynamic && slots.includes(def.id)) v14EnsureDynamicSlotBtn(def);
      });
      const sep = group.querySelector(':scope > span');
      if (sep) sep.style.order = '0';
      group.querySelectorAll(':scope > [data-v14-slot]').forEach((el) => {
        const idx = slots.indexOf(el.dataset.v14Slot);
        if (idx >= 0) {
          el.classList.remove('v14-slot-hidden');
          el.style.order = String(idx + 1);
        } else {
          el.classList.add('v14-slot-hidden');
          el.style.order = '99';
        }
      });
    }

    function v14RenderCustomizeSlots() {
      const box = document.getElementById('v14-cust-slot-list');
      if (!box) return;
      const slots = v14GetRightSlots();
      box.innerHTML = '';

      slots.forEach((slotId, index) => {
        const def = V14_SLOTS_DEF.find((s) => s.id === slotId);
        if (!def) return;
        const row = document.createElement('div');
        row.className = 'v14-cust-slot-row';
        row.dataset.slotId = def.id;
        row.innerHTML = `
          <div class="v14-cust-slot-card">
            <div class="v14-cust-slot-ico">
              <span class="material-symbols-rounded">${def.icon}</span>
              <small>${def.shortLabel}</small>
            </div>
            <div class="v14-cust-slot-name">${def.label}</div>
          </div>
          <button type="button" class="v14-cust-handle" title="上下にドラッグして並べ替え" aria-label="${def.label}を並べ替え">
            <span class="material-symbols-rounded" style="font-size:18px;">drag_handle</span>
          </button>
        `;

        const handle = row.querySelector('.v14-cust-handle');
        handle.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          handle.setPointerCapture?.(ev.pointerId);
          row.classList.add('is-dragging');
          const curSlots = v14GetRightSlots();
          let curIdx = curSlots.indexOf(def.id);

          const onMove = (mv) => {
            const rows = [...box.querySelectorAll('.v14-cust-slot-row')];
            const y = mv.clientY;
            for (let i = 0; i < rows.length; i++) {
              if (i === curIdx) continue;
              const rect = rows[i].getBoundingClientRect();
              const mid = rect.top + rect.height / 2;
              if ((i < curIdx && y < mid) || (i > curIdx && y > mid)) {
                const moved = curSlots.splice(curIdx, 1)[0];
                curSlots.splice(i, 0, moved);
                AppState.editorUi.rightToolbarSlots = [...curSlots];
                if (i < curIdx) box.insertBefore(row, rows[i]);
                else box.insertBefore(row, rows[i].nextSibling);
                curIdx = i;
                v14ApplyRightToolbarSlots();
                break;
              }
            }
          };

          const onUp = () => {
            row.classList.remove('is-dragging');
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            handle.removeEventListener('pointercancel', onUp);
            saveState();
          };
          handle.addEventListener('pointermove', onMove);
          handle.addEventListener('pointerup', onUp);
          handle.addEventListener('pointercancel', onUp);
        });

        handle.addEventListener('keydown', (ev) => {
          if (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown') return;
          ev.preventDefault();
          const curSlots = v14GetRightSlots();
          const curIdx = curSlots.indexOf(def.id);
          const nextIdx = ev.key === 'ArrowUp' ? curIdx - 1 : curIdx + 1;
          if (nextIdx < 0 || nextIdx >= curSlots.length) return;
          const [moved] = curSlots.splice(curIdx, 1);
          curSlots.splice(nextIdx, 0, moved);
          AppState.editorUi.rightToolbarSlots = curSlots;
          saveState();
          v14ApplyRightToolbarSlots();
          v14RenderCustomizeSlots();
          box.querySelectorAll('.v14-cust-handle')[nextIdx]?.focus();
        });

        box.appendChild(row);
      });
    }

    function v14RenderCustomizePicker() {
      const list = document.getElementById('v14-cust-picker-list');
      if (!list) return;
      const slots = v14GetRightSlots();
      list.innerHTML = '';
      V14_SLOTS_DEF.forEach((def) => {
        const selected = slots.includes(def.id);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `v14-cust-pick-row${selected ? ' is-selected' : ''}`;
        btn.dataset.pickSlot = def.id;
        btn.innerHTML = `
          <span class="material-symbols-rounded v14-cust-pick-check">${selected ? 'check_circle' : 'radio_button_unchecked'}</span>
          <span class="material-symbols-rounded" style="font-size:20px;color:#4A4A52;">${def.icon}</span>
          <span class="flex-1">${def.label}</span>
          ${def.required ? '<span class="v14-cust-pick-badge">必須</span>' : ''}
        `;
        btn.addEventListener('click', () => {
          const cur = v14GetRightSlots();
          const has = cur.includes(def.id);
          if (has) {
            if (def.required) {
              v14ShowLiquidGlassAlert('変更できません', '「メニュー」ボタンは常に表示されるため外せません。並べ替えは可能です。');
              return;
            }
            if (cur.length <= 1) return;
            AppState.editorUi.rightToolbarSlots = cur.filter((x) => x !== def.id);
          } else {
            if (cur.length >= 4) {
              v14ShowLiquidGlassAlert('最大4枠までです', '別のボタンを追加するには、現在選択中の項目を1つタップして外してください。');
              return;
            }
            AppState.editorUi.rightToolbarSlots = [...cur, def.id];
          }
          saveState();
          v14ApplyRightToolbarSlots();
          v14RenderCustomizePicker();
          v14RenderCustomizeSlots();
        });
        list.appendChild(btn);
      });
    }

    function v14OpenToolbarCustomizeModal() {
      const modal = document.getElementById('v14-toolbar-customize-modal');
      if (!modal) return;
      document.getElementById('v14-cust-main')?.classList.remove('hidden');
      document.getElementById('v14-cust-picker')?.classList.add('hidden');
      v14RenderCustomizeSlots();
      modal.classList.remove('hidden');
    }
    window.v14OpenToolbarCustomizeModal = v14OpenToolbarCustomizeModal;

    function v14SyncUserBadge() {
      const badge = document.getElementById('v14-editor-user-badge');
      const profile = document.getElementById('home-user-profile');
      if (!badge) return;
      const name = (profile?.textContent || '').trim() || AppState.userProfile?.name || 'ゲストユーザー';
      badge.textContent = name;
    }

    function v14SyncDockFlyout() {
      const mapOn = !!AppState.systemOptions?.showPositionMap;
      const zoomOn = !!AppState.editorUi?.showZoomBar;
      const penOn = !!AppState.systemOptions?.applePencilOnlyDraw;
      const dock = document.getElementById('v14-right-dock');
      const collapsed = !!dock?.classList.contains('is-collapsed');

      const mapPill = document.getElementById('v14-fly-map-state');
      if (mapPill) { mapPill.textContent = mapOn ? 'ON' : 'OFF'; mapPill.classList.toggle('is-on', mapOn); }

      const zoomPill = document.getElementById('v14-fly-zoom-state');
      if (zoomPill) { zoomPill.textContent = zoomOn ? 'ON' : 'OFF'; zoomPill.classList.toggle('is-on', zoomOn); }
      document.getElementById('editor-zoom-controls')?.classList.toggle('v14-zoom-hidden', !zoomOn);

      const penPill = document.getElementById('v14-fly-pencil-state');
      if (penPill) { penPill.textContent = penOn ? 'ON' : 'OFF'; penPill.classList.toggle('is-on', penOn); }

      const zReset = document.getElementById('v14-fly-zreset');
      if (zReset) zReset.textContent = `${Math.round((AppState.editorUi?.zoom || 1) * 100)}%`;

      const dockLbl = document.getElementById('v14-fly-dock-label');
      if (dockLbl) dockLbl.textContent = collapsed ? '右ドックを表示' : '右ドックを隠す';
    }

    function v14ToggleDockFlyout(force) {
      const fly = document.getElementById('v14-dock-flyout');
      const toggle = document.getElementById('v14-dock-toggle');
      if (!fly) return;
      const show = typeof force === 'boolean' ? force : fly.classList.contains('hidden');
      if (show) v14SyncDockFlyout();
      fly.classList.toggle('hidden', !show);
      toggle?.setAttribute('aria-expanded', show ? 'true' : 'false');
    }

    function initV14Features() {
      try {
        // 1. v14 初回マイグレーション（ミニマップ・ズームバー初期非表示＋4枠初期値）
        if (!AppState.editorUi) AppState.editorUi = {};
        if (!AppState.editorUi.v14Migrated) {
          AppState.systemOptions.showPositionMap = false;
          AppState.editorUi.showZoomBar = false;
          AppState.editorUi.rightToolbarSlots = [...V14_DEFAULT_SLOTS];
          AppState.editorUi.v14Migrated = true;
          saveState();
        }
        v14ApplyRightToolbarSlots();
        v14SyncUserBadge();
        v14SyncDockFlyout();
        if (typeof applySystemOptionsLive === 'function') applySystemOptionsLive();

        // 2. 右メニュー「カスタマイズ」を4枠カスタマイズ画面へルーティング
        const _v14o_handleRightAction = handleStep6RightMenuAction;
        handleStep6RightMenuAction = function (action) {
          if (action === 'customize') {
            v14OpenToolbarCustomizeModal();
            return;
          }
          return _v14o_handleRightAction.apply(this, arguments);
        };

        // 3. システムオプション内「外観・テーマ設定（Material You）」から既存テーマモーダルを開く
        document.getElementById('btn-sysopt-open-theme')?.addEventListener('click', () => {
          if (typeof openStep6CustomizeModal === 'function') openStep6CustomizeModal();
        });

        // 4. 新「カスタマイズ」モーダルのイベント
        const custModal = document.getElementById('v14-toolbar-customize-modal');
        document.getElementById('v14-cust-close')?.addEventListener('click', () => custModal?.classList.add('hidden'));
        custModal?.addEventListener('click', (e) => { if (e.target === custModal) custModal.classList.add('hidden'); });
        document.getElementById('v14-cust-open-picker')?.addEventListener('click', () => {
          document.getElementById('v14-cust-main')?.classList.add('hidden');
          document.getElementById('v14-cust-picker')?.classList.remove('hidden');
          v14RenderCustomizePicker();
        });
        document.getElementById('v14-cust-picker-back')?.addEventListener('click', () => {
          document.getElementById('v14-cust-picker')?.classList.add('hidden');
          document.getElementById('v14-cust-main')?.classList.remove('hidden');
          v14RenderCustomizeSlots();
        });
        document.getElementById('v14-cust-reset')?.addEventListener('click', () => {
          AppState.editorUi.rightToolbarSlots = [...V14_DEFAULT_SLOTS];
          saveState();
          v14ApplyRightToolbarSlots();
          v14RenderCustomizeSlots();
          showSnackbar('ツールバー右端ボタンを初期値に戻しました', { duration: 1800 });
        });

        // 5. テキストモード「文字判定データのアップデート」を中央 Liquid Glass アラートで表示（capture 相）
        document.getElementById('btn-v6-update-ocr-dict')?.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          v14ShowLiquidGlassAlert('文字判定データのアップデート', 'ご利用中の文字判定データは最新です。');
        }, true);

        const lgBackdrop = document.getElementById('v14-lg-alert-backdrop');
        document.getElementById('v14-lg-alert-ok')?.addEventListener('click', () => lgBackdrop?.classList.add('hidden'));
        lgBackdrop?.addEventListener('click', (e) => { if (e.target === lgBackdrop) lgBackdrop.classList.add('hidden'); });

        // 6. 右端クラス・参加者フローティングドック
        const okBtn = document.getElementById('v14-dock-ok');
        const helpBtn = document.getElementById('v14-dock-help');
        okBtn?.addEventListener('click', () => {
          const next = okBtn.getAttribute('aria-pressed') !== 'true';
          okBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
          if (next) helpBtn?.setAttribute('aria-pressed', 'false');
          showSnackbar(next ? '「できました（◎）」サインをオンにしました' : '「できました（◎）」サインを解除しました', { duration: 1600 });
        });
        helpBtn?.addEventListener('click', () => {
          const next = helpBtn.getAttribute('aria-pressed') !== 'true';
          helpBtn.setAttribute('aria-pressed', next ? 'true' : 'false');
          if (next) okBtn?.setAttribute('aria-pressed', 'false');
          showSnackbar(next ? '「質問・ヘルプ（？）」サインをオンにしました' : '「質問・ヘルプ（？）」サインを解除しました', { duration: 1600 });
        });
        document.getElementById('v14-dock-everyone')?.addEventListener('click', () => {
          v14ShowLiquidGlassAlert('みんなのノート一覧', '現在このノートを閲覧している参加者は 1 名（あなた）です。共有ボックスのノートでは他メンバーの画面も確認できます。');
        });
        document.getElementById('v14-dock-count')?.addEventListener('click', () => {
          const name = (document.getElementById('v14-editor-user-badge')?.textContent || 'ゲストユーザー').trim();
          v14ShowLiquidGlassAlert('参加者（1名）', `${name}（オンライン・編集中）`);
        });
        document.getElementById('v14-dock-sync')?.addEventListener('click', () => {
          const ico = document.querySelector('#v14-dock-sync .material-symbols-rounded');
          if (ico) {
            ico.classList.remove('v14-spin-once');
            void ico.offsetWidth;
            ico.classList.add('v14-spin-once');
          }
          saveState();
          showSnackbar('ノートを同期しました', { duration: 1500 });
        });

        const dockEl = document.getElementById('v14-right-dock');
        const badgeEl = document.getElementById('v14-editor-user-badge');
        const dockToggle = document.getElementById('v14-dock-toggle');
        dockToggle?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (dockEl?.classList.contains('is-collapsed')) {
            dockEl.classList.remove('is-collapsed');
            badgeEl?.classList.remove('is-dock-collapsed');
            const ic = dockToggle.querySelector('.material-symbols-rounded');
            if (ic) ic.textContent = 'chevron_left';
            v14SyncDockFlyout();
            return;
          }
          v14ToggleDockFlyout();
        });
        document.getElementById('v14-fly-close')?.addEventListener('click', () => v14ToggleDockFlyout(false));

        document.getElementById('v14-fly-toggle-map')?.addEventListener('click', () => {
          AppState.systemOptions.showPositionMap = !AppState.systemOptions.showPositionMap;
          if (typeof applySystemOptionsLive === 'function') applySystemOptionsLive();
          saveState();
          v14SyncDockFlyout();
        });
        document.getElementById('v14-fly-toggle-zoom')?.addEventListener('click', () => {
          AppState.editorUi.showZoomBar = !AppState.editorUi.showZoomBar;
          saveState();
          v14SyncDockFlyout();
        });
        document.getElementById('v14-fly-zout')?.addEventListener('click', () => {
          const next = Math.max(0.5, Number(((AppState.editorUi.zoom || 1) - 0.15).toFixed(2)));
          if (typeof setEditorZoom === 'function') setEditorZoom(next);
          v14SyncDockFlyout();
        });
        document.getElementById('v14-fly-zreset')?.addEventListener('click', () => {
          if (typeof setEditorZoom === 'function') setEditorZoom(1.0);
          v14SyncDockFlyout();
        });
        document.getElementById('v14-fly-zin')?.addEventListener('click', () => {
          const next = Math.min(3.0, Number(((AppState.editorUi.zoom || 1) + 0.15).toFixed(2)));
          if (typeof setEditorZoom === 'function') setEditorZoom(next);
          v14SyncDockFlyout();
        });
        document.getElementById('v14-fly-layers')?.addEventListener('click', (e) => {
          e.stopPropagation();
          v14ToggleDockFlyout(false);
          if (typeof v4ToggleLayerPanel === 'function') v4ToggleLayerPanel(true);
        });
        document.getElementById('v14-fly-pencil')?.addEventListener('click', () => {
          if (typeof v5SetPencilOnly === 'function') v5SetPencilOnly(!AppState.systemOptions.applePencilOnlyDraw);
          v14SyncDockFlyout();
        });
        document.getElementById('v14-fly-collapse-dock')?.addEventListener('click', (e) => {
          e.stopPropagation();
          v14ToggleDockFlyout(false);
          const nextCollapsed = !dockEl?.classList.contains('is-collapsed');
          dockEl?.classList.toggle('is-collapsed', nextCollapsed);
          badgeEl?.classList.toggle('is-dock-collapsed', nextCollapsed);
          const ic = dockToggle?.querySelector('.material-symbols-rounded');
          if (ic) ic.textContent = nextCollapsed ? 'chevron_right' : 'chevron_left';
          v14SyncDockFlyout();
        });

        // 外側クリック・Esc でトレイ／モーダルを閉じる
        document.addEventListener('click', (e) => {
          const fly = document.getElementById('v14-dock-flyout');
          if (fly && !fly.classList.contains('hidden') && !e.target.closest('#v14-dock-flyout') && !e.target.closest('#v14-dock-toggle')) {
            v14ToggleDockFlyout(false);
          }
        });
        document.addEventListener('keydown', (e) => {
          if (e.key !== 'Escape') return;
          if (lgBackdrop && !lgBackdrop.classList.contains('hidden')) {
            lgBackdrop.classList.add('hidden');
            e.stopImmediatePropagation();
            return;
          }
          if (custModal && !custModal.classList.contains('hidden')) {
            custModal.classList.add('hidden');
            e.stopImmediatePropagation();
            return;
          }
          v14ToggleDockFlyout(false);
        }, true);

        // 7. 既存フックと状態同期（ズーム・システムオプション・ノートオープン・Pencilのみ）
        if (typeof setEditorZoom === 'function') {
          const _v14o_setZoom = setEditorZoom;
          setEditorZoom = function () {
            const r = _v14o_setZoom.apply(this, arguments);
            const zReset = document.getElementById('v14-fly-zreset');
            if (zReset) zReset.textContent = `${Math.round((AppState.editorUi?.zoom || 1) * 100)}%`;
            return r;
          };
        }
        if (typeof applySystemOptionsLive === 'function') {
          const _v14o_applySys = applySystemOptionsLive;
          applySystemOptionsLive = function () {
            const r = _v14o_applySys.apply(this, arguments);
            v14SyncDockFlyout();
            return r;
          };
        }
        if (typeof openStep3NoteEditor === 'function') {
          const _v14o_openEd = openStep3NoteEditor;
          openStep3NoteEditor = function () {
            const r = _v14o_openEd.apply(this, arguments);
            v14SyncUserBadge();
            v14ApplyRightToolbarSlots();
            v14SyncDockFlyout();
            v14ToggleDockFlyout(false);
            return r;
          };
        }
        if (typeof v5SetPencilOnly === 'function') {
          const _v14o_setPen = v5SetPencilOnly;
          v5SetPencilOnly = function () {
            const r = _v14o_setPen.apply(this, arguments);
            v14SyncDockFlyout();
            return r;
          };
        }
      } catch (err) {
        console.error('[v14] init failed', err);
      }
    }

    /* =========================================================================
       [v15.0] Firebase Authentication（Googleログイン / PWA永続ログイン）＆
               Cloud Firestore 無料枠（Spark）対応データ同期・初回ログイン画面
       ========================================================================= */
    const V15_FIREBASE_CONFIG = {
      apiKey: 'AIzaSyDPOnGbAo0cWm1jbLPOmZPt13vIfIWtMwk',
      authDomain: 'amimoji-classroom.firebaseapp.com',
      projectId: 'amimoji-classroom',
      storageBucket: 'amimoji-classroom.firebasestorage.app',
      messagingSenderId: '250760094368',
      appId: '1:250760094368:web:22f7d8cec15ca552111fc5',
    };
    const V15_AUTH_CHOICE_KEY = 'amimoji_v15_auth_choice';
    const V15_CACHED_USER_KEY = 'amimoji_v15_cached_user';
    const V15_GOOGLE_SVG_SM = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#4285F4" d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"/><path fill="#34A853" d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"/><path fill="#FBBC05" d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"/><path fill="#EA4335" d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"/></svg>';

    const V15 = {
      sdkPromise: null,
      app: null,
      auth: null,
      db: null,
      authMod: null,
      fsMod: null,
      user: null,
      signingIn: false,
      syncing: false,
      applyingRemote: false,
      pushTimer: 0,
      unsubNotes: null,
      workspaceHash: '',
      noteMetaHashes: new Map(),
      pageHashes: new Map(),
      pendingDeletedIds: new Set(),
      lastSyncAt: 0,
      syncCancelRequested: false,
    };

    function v15FastHash(str) {
      let h = 2166136261;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return (h >>> 0).toString(36) + ':' + str.length;
    }

    function v15SafeJsonClone(obj) {
      return JSON.parse(JSON.stringify(obj, (_, v) => (v === undefined ? null : v)));
    }

    function v15SetLoginStatus(msg) {
      const el = document.getElementById('v15-login-status');
      if (!el) return;
      if (!msg) {
        el.textContent = '';
        el.classList.add('hidden');
      } else {
        el.textContent = msg;
        el.classList.remove('hidden');
      }
    }

    function v15ShowLoginScreen() {
      const el = document.getElementById('v15-login-screen');
      if (el) el.classList.remove('hidden');
      v15SetLoginStatus('');
    }

    function v15HideLoginScreen() {
      const el = document.getElementById('v15-login-screen');
      if (el) el.classList.add('hidden');
      v15SetLoginStatus('');
    }

    function v15UpdateUserProfileUI(userObj) {
      if (!AppState.user) AppState.user = { studentCode: '', displayName: 'ゲストユーザー', romajiName: '', className: 'マイクラス' };
      if (userObj) {
        AppState.user.studentCode = '';
        AppState.user.romajiName = '';
        AppState.user.displayName = userObj.displayName || userObj.email || 'Googleユーザー';
        AppState.user.email = userObj.email || '';
        AppState.user.photoURL = userObj.photoURL || '';
        AppState.user.uid = userObj.uid || '';
      } else {
        AppState.user.studentCode = '';
        AppState.user.romajiName = '';
        AppState.user.displayName = 'ゲストユーザー';
        AppState.user.email = '';
        AppState.user.photoURL = '';
        AppState.user.uid = '';
      }
      const profileEl = document.getElementById('home-user-profile');
      if (profileEl) profileEl.textContent = AppState.user.displayName;
      const badgeEl = document.getElementById('v14-editor-user-badge');
      if (badgeEl) badgeEl.textContent = AppState.user.displayName;
      v15RenderBrandAuthMenu();
    }

    function v15RenderBrandAuthMenu() {
      const area = document.getElementById('v15-brand-auth-area');
      const logoutLbl = document.getElementById('v15-brand-logout-label');
      if (!area) return;

      const u = V15.user;
      if (u) {
        const safeName = (u.displayName || u.email || 'Googleユーザー').replace(/[<>&"]/g, '');
        const safeEmail = (u.email || '').replace(/[<>&"]/g, '');
        const avatarHtml = u.photoURL
          ? `<img src="${u.photoURL.replace(/"/g, '')}" alt="" class="v15-brand-avatar" referrerpolicy="no-referrer" />`
          : `<span class="v15-brand-avatar"><span class="material-symbols-rounded" style="font-size:20px;">person</span></span>`;
        const syncText = V15.syncing ? 'クラウド同期中…' : (V15.lastSyncAt ? 'クラウド同期 ON' : 'Google ログイン済み');
        area.innerHTML = `
          <div class="v15-brand-user-card">
            ${avatarHtml}
            <div class="v15-brand-user-meta">
              <div class="v15-brand-user-name">${safeName}</div>
              ${safeEmail ? `<div class="v15-brand-user-sub">${safeEmail}</div>` : ''}
              <div class="v15-brand-sync-pill"><span class="material-symbols-rounded" style="font-size:13px;">cloud_done</span>${syncText}</div>
            </div>
          </div>
          <button type="button" class="v15-brand-google-btn" data-v15-brand="sync-now">
            <span class="material-symbols-rounded" style="font-size:17px;color:#1A73E8;">sync</span>
            <span>今すぐクラウド同期</span>
          </button>
        `;
        if (logoutLbl) logoutLbl.textContent = 'ログアウト';
      } else {
        area.innerHTML = `
          <div class="v15-brand-user-card">
            <span class="v15-brand-avatar"><span class="material-symbols-rounded" style="font-size:20px;">person</span></span>
            <div class="v15-brand-user-meta">
              <div class="v15-brand-user-name">ゲストユーザー</div>
              <div class="v15-brand-sync-pill is-guest">ローカル保存のみ</div>
            </div>
          </div>
          <button type="button" class="v15-brand-google-btn" data-v15-brand="google-login">
            ${V15_GOOGLE_SVG_SM}
            <span>Google でログイン</span>
          </button>
        `;
        if (logoutLbl) logoutLbl.textContent = 'ログイン画面を開く';
      }
    }

    async function v15LoadFirebaseSdk() {
      if (V15.sdkPromise) return V15.sdkPromise;
      V15.sdkPromise = (async () => {
        const base = 'https://www.gstatic.com/firebasejs/13.5.0';
        const [appMod, authMod, fsMod] = await Promise.all([
          import(`${base}/firebase-app.js`),
          import(`${base}/firebase-auth.js`),
          import(`${base}/firebase-firestore.js`),
        ]);
        const app = appMod.getApps().length ? appMod.getApps()[0] : appMod.initializeApp(V15_FIREBASE_CONFIG);
        const auth = authMod.getAuth(app);
        try {
          await authMod.setPersistence(auth, authMod.browserLocalPersistence);
        } catch (_) {}
        const db = fsMod.getFirestore(app);
        V15.app = app;
        V15.auth = auth;
        V15.db = db;
        V15.authMod = authMod;
        V15.fsMod = fsMod;
        return V15;
      })().catch((err) => {
        V15.sdkPromise = null;
        throw err;
      });
      return V15.sdkPromise;
    }

    async function v15CompressImageDataUrl(src, maxDim, quality) {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          try {
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            const scale = Math.min(1, maxDim / Math.max(w, h, 1));
            w = Math.max(1, Math.round(w * scale));
            h = Math.max(1, Math.round(h * scale));
            const cv = document.createElement('canvas');
            cv.width = w;
            cv.height = h;
            const ctx = cv.getContext('2d');
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            resolve(cv.toDataURL('image/jpeg', quality));
          } catch (_) {
            resolve(src);
          }
        };
        img.onerror = () => resolve(src);
        img.src = src;
      });
    }

    async function v15PrepareCloudPagePayload(page) {
      const payload = v15SafeJsonClone({
        id: page.id,
        paper: page.paper || { template: 'plain', color: '#FFFFFF', orientation: 'portrait' },
        layers: page.layers || null,
        strokes: page.strokes || [],
        texts: page.texts || [],
        audios: page.audios || [],
        images: page.images || [],
        updatedMs: Date.now(),
      });
      let jsonLen = new Blob([JSON.stringify(payload)]).size;
      if (jsonLen > 820000 && Array.isArray(payload.images) && payload.images.length) {
        for (const im of payload.images) {
          if (typeof im.src === 'string' && im.src.startsWith('data:image/')) {
            im.src = await v15CompressImageDataUrl(im.src, 1400, 0.76);
          }
        }
        jsonLen = new Blob([JSON.stringify(payload)]).size;
      }
      if (jsonLen > 880000 && Array.isArray(payload.images) && payload.images.length) {
        for (const im of payload.images) {
          if (typeof im.src === 'string' && im.src.startsWith('data:image/')) {
            im.src = await v15CompressImageDataUrl(im.src, 1024, 0.62);
          }
        }
        jsonLen = new Blob([JSON.stringify(payload)]).size;
      }
      if (jsonLen > 980000) {
        throw new Error('PAGE_TOO_LARGE');
      }
      return payload;
    }

    function v15BuildWorkspacePayload() {
      return v15SafeJsonClone({
        theme: AppState.theme || 'crimson',
        mode: AppState.mode || 'light',
        folders: AppState.folders || [],
        expandedFolderIds: AppState.expandedFolderIds || ['mybox'],
        selectedFolderId: AppState.selectedFolderId || 'mybox',
        viewMode: AppState.viewMode || 'grid',
        sortBy: AppState.sortBy || 'updated_desc',
        systemOptions: AppState.systemOptions || {},
        penPresets: AppState.penPresets || [],
        rightToolbarSlots: AppState.editorUi?.rightToolbarSlots || V14_DEFAULT_SLOTS,
        updatedMs: AppState._workspaceUpdatedMs || Date.now(),
      });
    }

    function v15BuildNoteMetaPayload(note) {
      return v15SafeJsonClone({
        id: note.id,
        folderId: note.folderId || 'mybox',
        title: note.title || '無題のノート',
        updatedAt: note.updatedAt || '',
        dateKey: note.dateKey || '',
        updatedMs: note.updatedMs || Date.now(),
        shared: !!note.shared,
        isSharedLesson: !!note.isSharedLesson,
        submitted: !!note.submitted,
        pageOrder: (note.pages || []).map((p) => p.id),
        deleted: false,
      });
    }

    function v15PageHashKey(noteId, pageId) {
      return `${noteId}::${pageId}`;
    }

    function v15ComputePageDigest(page) {
      return v15FastHash(JSON.stringify({
        paper: page.paper,
        layers: page.layers,
        strokes: page.strokes,
        texts: page.texts,
        audios: page.audios,
        images: (page.images || []).map((im) => ({ ...im, src: im.src ? `${im.src.length}:${im.src.slice(0, 40)}:${im.src.slice(-24)}` : '' })),
      }));
    }

    async function v15PushDirty(silent = true) {
      if (!V15.user || !V15.db || !V15.fsMod || V15.applyingRemote) return false;
      if (!navigator.onLine) return false;
      const uid = V15.user.uid;
      const { doc, setDoc } = V15.fsMod;
      let writes = 0;

      // 1. Workspace settings
      const ws = v15BuildWorkspacePayload();
      const wsDigest = v15FastHash(JSON.stringify({ ...ws, updatedMs: 0 }));
      if (wsDigest !== V15.workspaceHash) {
        await setDoc(doc(V15.db, 'users', uid, 'meta', 'workspace'), ws, { merge: true });
        V15.workspaceHash = wsDigest;
        writes++;
      }

      // 2. Deleted notes
      if (V15.pendingDeletedIds.size > 0) {
        for (const delId of [...V15.pendingDeletedIds]) {
          if ((AppState.notes || []).some((n) => n.id === delId)) {
            V15.pendingDeletedIds.delete(delId);
            continue;
          }
          await setDoc(doc(V15.db, 'users', uid, 'notes', delId), {
            id: delId,
            deleted: true,
            updatedMs: Date.now(),
          }, { merge: true });
          V15.pendingDeletedIds.delete(delId);
          V15.noteMetaHashes.delete(delId);
          writes++;
        }
      }

      // 3. Notes & changed pages only
      for (const note of (AppState.notes || [])) {
        if (V15.syncCancelRequested) break;
        const pages = Array.isArray(note.pages) ? note.pages : [];
        let noteTouched = false;

        for (const page of pages) {
          if (!page.id) page.id = generateId('page');
          const key = v15PageHashKey(note.id, page.id);
          const pDigest = v15ComputePageDigest(page);
          if (V15.pageHashes.get(key) !== pDigest) {
            try {
              const payload = await v15PrepareCloudPagePayload(page);
              await setDoc(doc(V15.db, 'users', uid, 'notes', note.id, 'pages', page.id), payload);
              V15.pageHashes.set(key, pDigest);
              noteTouched = true;
              writes++;
            } catch (pageErr) {
              if (pageErr?.message === 'PAGE_TOO_LARGE' && !silent) {
                showSnackbar(`「${note.title}」の一部ページが容量上限（1MB）を超えたためローカル保存のみ維持しました`, { duration: 3500 });
              } else {
                console.warn('[v15] page push failed', note.id, page.id, pageErr);
              }
            }
          }
        }

        const meta = v15BuildNoteMetaPayload(note);
        const mDigest = v15FastHash(JSON.stringify({ ...meta, updatedMs: 0 }));
        if (noteTouched || V15.noteMetaHashes.get(note.id) !== mDigest) {
          meta.updatedMs = note.updatedMs || Date.now();
          await setDoc(doc(V15.db, 'users', uid, 'notes', note.id), meta, { merge: true });
          V15.noteMetaHashes.set(note.id, mDigest);
          note.cloudSynced = true;
          writes++;
        }
      }

      if (writes > 0) {
        V15.lastSyncAt = Date.now();
        V15.applyingRemote = true;
        try { saveState(); } finally { V15.applyingRemote = false; }
      }
      return writes > 0;
    }

    async function v15PullSingleRemoteNote(uid, meta) {
      const { collection, getDocs } = V15.fsMod;
      const pageSnap = await getDocs(collection(V15.db, 'users', uid, 'notes', meta.id, 'pages'));
      const pageMap = new Map();
      pageSnap.forEach((pDoc) => {
        const d = pDoc.data();
        if (d) pageMap.set(pDoc.id, { ...d, id: d.id || pDoc.id });
      });

      const order = Array.isArray(meta.pageOrder) ? meta.pageOrder : [...pageMap.keys()];
      const pages = [];
      order.forEach((pid) => {
        if (pageMap.has(pid)) {
          pages.push(pageMap.get(pid));
          pageMap.delete(pid);
        }
      });
      pageMap.forEach((p) => pages.push(p));
      if (!pages.length) pages.push(createEmptyPage());

      const merged = {
        id: meta.id,
        folderId: meta.folderId || 'mybox',
        title: meta.title || '無題のノート',
        updatedAt: meta.updatedAt || formatNowTimestamp(new Date()).updatedAt,
        dateKey: meta.dateKey || formatNowTimestamp(new Date()).dateKey,
        updatedMs: meta.updatedMs || Date.now(),
        shared: !!meta.shared,
        isSharedLesson: !!meta.isSharedLesson,
        submitted: !!meta.submitted,
        cloudSynced: true,
        pages,
      };
      pages.forEach((p) => V15.pageHashes.set(v15PageHashKey(merged.id, p.id), v15ComputePageDigest(p)));
      const metaCheck = v15BuildNoteMetaPayload(merged);
      V15.noteMetaHashes.set(merged.id, v15FastHash(JSON.stringify({ ...metaCheck, updatedMs: 0 })));
      return merged;
    }

    async function v15FullSync(manual = false) {
      if (!V15.user || !V15.db || !V15.fsMod) return false;
      if (V15.syncing) return false;
      V15.syncing = true;
      V15.syncCancelRequested = false;
      v15RenderBrandAuthMenu();

      const uid = V15.user.uid;
      const { doc, getDoc, collection, getDocs } = V15.fsMod;
      let uiNeedsRefresh = false;

      try {
        // 1. Pull workspace settings
        const wsSnap = await getDoc(doc(V15.db, 'users', uid, 'meta', 'workspace'));
        if (wsSnap.exists()) {
          const remoteWs = wsSnap.data();
          const localWsMs = AppState._workspaceUpdatedMs || 0;
          if ((remoteWs.updatedMs || 0) > localWsMs) {
            V15.applyingRemote = true;
            try {
              if (remoteWs.theme) AppState.theme = remoteWs.theme;
              if (remoteWs.mode) AppState.mode = remoteWs.mode;
              if (Array.isArray(remoteWs.folders) && remoteWs.folders.length) AppState.folders = remoteWs.folders;
              if (Array.isArray(remoteWs.expandedFolderIds)) AppState.expandedFolderIds = remoteWs.expandedFolderIds;
              if (remoteWs.systemOptions) AppState.systemOptions = { ...AppState.systemOptions, ...remoteWs.systemOptions };
              if (Array.isArray(remoteWs.penPresets) && remoteWs.penPresets.length) AppState.penPresets = remoteWs.penPresets;
              if (Array.isArray(remoteWs.rightToolbarSlots) && remoteWs.rightToolbarSlots.length) {
                AppState.editorUi.rightToolbarSlots = remoteWs.rightToolbarSlots;
              }
              AppState._workspaceUpdatedMs = remoteWs.updatedMs;
              applyThemeAndMode(AppState.theme, AppState.mode, false);
              if (typeof applySystemOptionsLive === 'function') applySystemOptionsLive();
              if (typeof v14ApplyRightToolbarSlots === 'function') v14ApplyRightToolbarSlots();
              const wsPayload = v15BuildWorkspacePayload();
              V15.workspaceHash = v15FastHash(JSON.stringify({ ...wsPayload, updatedMs: 0 }));
              uiNeedsRefresh = true;
            } finally {
              V15.applyingRemote = false;
            }
          }
        }

        // 2. Pull notes metadata & merge
        const notesSnap = await getDocs(collection(V15.db, 'users', uid, 'notes'));
        const remoteMap = new Map();
        notesSnap.forEach((nDoc) => remoteMap.set(nDoc.id, { ...nDoc.data(), id: nDoc.id }));

        for (const [noteId, rMeta] of remoteMap.entries()) {
          if (V15.syncCancelRequested) break;
          const localIdx = AppState.notes.findIndex((n) => n.id === noteId);
          const localNote = localIdx >= 0 ? AppState.notes[localIdx] : null;
          const localMs = localNote?.updatedMs || 0;
          const remoteMs = rMeta.updatedMs || 0;

          if (rMeta.deleted) {
            if (localNote && remoteMs >= localMs) {
              AppState.notes.splice(localIdx, 1);
              AppState.editorUi.openTabIds = (AppState.editorUi.openTabIds || []).filter((id) => id !== noteId);
              uiNeedsRefresh = true;
            }
            continue;
          }

          if (!localNote || remoteMs > localMs) {
            const pulled = await v15PullSingleRemoteNote(uid, rMeta);
            if (localIdx >= 0) AppState.notes[localIdx] = pulled;
            else AppState.notes.unshift(pulled);
            uiNeedsRefresh = true;
          } else {
            // Local is newer or equal -> let v15PushDirty upload if needed
            localNote.cloudSynced = true;
          }
        }

        // 3. Push any local-only or newer local notes & workspace changes
        await v15PushDirty(!manual);

        V15.lastSyncAt = Date.now();
        V15.applyingRemote = true;
        try { saveState(); } finally { V15.applyingRemote = false; }

        if (uiNeedsRefresh || manual) {
          if (AppState.currentView === 'home' && typeof renderHomeView === 'function') {
            renderHomeView();
          } else if (AppState.currentView === 'editor' && !Step4State.isDrawing && typeof renderEditorAll === 'function') {
            renderEditorAll();
          }
        }
        return true;
      } catch (err) {
        console.error('[v15] full sync failed', err);
        if (manual) {
          const isPerm = String(err?.code || '').includes('permission-denied');
          v15ShowSyncError(isPerm);
        }
        return false;
      } finally {
        V15.syncing = false;
        v15RenderBrandAuthMenu();
      }
    }

    function v15ShowSyncError(isPermissionDenied) {
      if (isPermissionDenied) {
        v14ShowLiquidGlassAlert(
          'Firestore ルールを確認してください',
          'データベースへのアクセスが拒否されました。Firebase コンソールの Firestore Database > ルール に同梱の firestore.rules を設定してください。'
        );
      } else {
        showSnackbar('クラウド同期に失敗しました（オフラインまたはネットワークを確認してください）', { duration: 3200 });
      }
    }

    function v15AttachRealtimeNotesListener(uid) {
      if (V15.unsubNotes) { try { V15.unsubNotes(); } catch (_) {} V15.unsubNotes = null; }
      if (!V15.db || !V15.fsMod) return;
      const { collection, onSnapshot } = V15.fsMod;
      let firstSnap = true;
      V15.unsubNotes = onSnapshot(collection(V15.db, 'users', uid, 'notes'), async (snap) => {
        if (firstSnap) { firstSnap = false; return; }
        if (snap.metadata.hasPendingWrites || V15.syncing) return;
        let changed = false;
        for (const ch of snap.docChanges()) {
          const meta = { ...ch.doc.data(), id: ch.doc.id };
          const idx = AppState.notes.findIndex((n) => n.id === meta.id);
          const localMs = idx >= 0 ? (AppState.notes[idx].updatedMs || 0) : 0;
          if (ch.type === 'removed' || meta.deleted) {
            if (idx >= 0 && (meta.updatedMs || Date.now()) >= localMs) {
              AppState.notes.splice(idx, 1);
              changed = true;
            }
          } else if ((meta.updatedMs || 0) > localMs) {
            try {
              const pulled = await v15PullSingleRemoteNote(uid, meta);
              if (idx >= 0) AppState.notes[idx] = pulled;
              else AppState.notes.unshift(pulled);
              changed = true;
            } catch (e) {
              console.warn('[v15] realtime pull failed', e);
            }
          }
        }
        if (changed) {
          V15.lastSyncAt = Date.now();
          V15.applyingRemote = true;
          try { saveState(); } finally { V15.applyingRemote = false; }
          if (AppState.currentView === 'home' && typeof renderHomeView === 'function') {
            renderHomeView();
          } else if (AppState.currentView === 'editor' && !Step4State.isDrawing && typeof renderEditorAll === 'function') {
            renderEditorAll();
          }
        }
      }, (err) => {
        console.warn('[v15] realtime listener error', err);
      });
    }

    function v15SchedulePush(delayMs = 1800) {
      if (!V15.user || V15.applyingRemote) return;
      clearTimeout(V15.pushTimer);
      V15.pushTimer = setTimeout(() => {
        V15.pushTimer = 0;
        v15PushDirty(true).catch((e) => console.warn('[v15] auto-push failed', e));
      }, delayMs);
    }

    async function v15SignInWithGoogle() {
      if (V15.signingIn) return;
      if (location.protocol === 'file:') {
        v14ShowLiquidGlassAlert('Web サーバー上で開いてください', 'Google ログインは Firebase Hosting（https://amimoji-classroom.web.app）または http://localhost 上で利用できます。');
        return;
      }
      V15.signingIn = true;
      const gBtn = document.getElementById('v15-btn-google-login');
      if (gBtn) gBtn.disabled = true;
      v15SetLoginStatus('Google アカウントでログインしています…');

      try {
        await v15LoadFirebaseSdk();
        const { GoogleAuthProvider, signInWithPopup, signInWithRedirect, setPersistence, browserLocalPersistence } = V15.authMod;
        await setPersistence(V15.auth, browserLocalPersistence);
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });

        try {
          await signInWithPopup(V15.auth, provider);
          localStorage.setItem(V15_AUTH_CHOICE_KEY, 'google');
          v15HideLoginScreen();
          showSnackbar('Google アカウントでログインしました（クラウド同期 ON）', { duration: 2400 });
        } catch (popErr) {
          const code = popErr?.code || '';
          if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
            v15SetLoginStatus('Google ログイン画面へ移動しています…');
            localStorage.setItem(V15_AUTH_CHOICE_KEY, 'google');
            await signInWithRedirect(V15.auth, provider);
            return;
          }
          if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
            v15SetLoginStatus('ログインがキャンセルされました');
            return;
          }
          if (code === 'auth/unauthorized-domain') {
            v15SetLoginStatus('');
            v14ShowLiquidGlassAlert(
              '承認済みドメインの設定が必要です',
              `現在のドメイン（${location.hostname}）が Firebase Authentication の承認済みドメインに未登録です。Firebase コンソール > Authentication > 設定 > 承認済みドメイン に追加するか、Firebase Hosting の URL から開いてください。`
            );
            return;
          }
          throw popErr;
        }
      } catch (err) {
        console.error('[v15] Google sign-in error', err);
        v15SetLoginStatus('ログインに失敗しました。ネットワークや Firebase 設定を確認してください。');
        v14ShowLiquidGlassAlert('ログインに失敗しました', err?.message || 'Google ログインを開始できませんでした。');
      } finally {
        V15.signingIn = false;
        if (gBtn) gBtn.disabled = false;
      }
    }

    function v15ContinueAsGuest() {
      try { localStorage.setItem(V15_AUTH_CHOICE_KEY, 'guest'); } catch (_) {}
      v15HideLoginScreen();
      if (!V15.user) v15UpdateUserProfileUI(null);
      showSnackbar('ゲストモードで開始しました（右上のアプリアイコンからいつでもログインできます）', { duration: 2800 });
    }

    async function v15SignOut(returnToLogin = true) {
      if (V15.unsubNotes) { try { V15.unsubNotes(); } catch (_) {} V15.unsubNotes = null; }
      clearTimeout(V15.pushTimer);
      V15.pushTimer = 0;

      if (V15.user) {
        try { await v15PushDirty(true); } catch (_) {}
      }
      if (V15.auth && V15.authMod) {
        try { await V15.authMod.signOut(V15.auth); } catch (_) {}
      }
      V15.user = null;
      V15.workspaceHash = '';
      V15.noteMetaHashes.clear();
      V15.pageHashes.clear();
      V15.lastSyncAt = 0;
      try {
        localStorage.removeItem(V15_AUTH_CHOICE_KEY);
        localStorage.removeItem(V15_CACHED_USER_KEY);
      } catch (_) {}

      v15UpdateUserProfileUI(null);
      if (AppState.currentView === 'editor' && typeof closeStep3NoteEditor === 'function') {
        closeStep3NoteEditor();
      }
      if (returnToLogin) v15ShowLoginScreen();
    }

    function initV15Firebase() {
      try {
        // 1. オフラインPWA起動でも前回の Google ログイン表示名を即座に復元
        try {
          const cachedChoice = localStorage.getItem(V15_AUTH_CHOICE_KEY);
          const cachedUserRaw = localStorage.getItem(V15_CACHED_USER_KEY);
          if (cachedChoice === 'google' && cachedUserRaw) {
            const cu = JSON.parse(cachedUserRaw);
            if (cu && cu.uid) v15UpdateUserProfileUI(cu);
          } else {
            v15RenderBrandAuthMenu();
          }
        } catch (_) {
          v15RenderBrandAuthMenu();
        }

        // 2. 初回ログイン画面の2ボタン
        document.getElementById('v15-btn-google-login')?.addEventListener('click', () => v15SignInWithGoogle());
        document.getElementById('v15-btn-guest-continue')?.addEventListener('click', () => v15ContinueAsGuest());

        // 3. ホーム右上アプリアイコンメニュー内のログイン／同期／ログアウト（window capture 相で v6 より先に捕捉）
        window.addEventListener('click', (e) => {
          const btn = e.target?.closest?.('[data-v15-brand]');
          if (btn) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
            if (typeof v6ToggleBrandMenu === 'function') v6ToggleBrandMenu(false);
            const act = btn.dataset.v15Brand;
            if (act === 'google-login') v15SignInWithGoogle();
            else if (act === 'sync-now') document.getElementById('btn-cloud-sync')?.click();
            return;
          }
          const brandAct = e.target?.closest?.('[data-v6-brand]');
          if (brandAct) {
            const k = brandAct.dataset.v6Brand;
            if (k === 'logout') {
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation();
              if (typeof v6ToggleBrandMenu === 'function') v6ToggleBrandMenu(false);
              if (V15.user) {
                document.getElementById('step6-logout-modal')?.classList.remove('hidden');
              } else {
                v15ShowLoginScreen();
              }
              return;
            }
            if (k === 'account') {
              e.preventDefault();
              e.stopPropagation();
              e.stopImmediatePropagation();
              if (typeof v6ToggleBrandMenu === 'function') v6ToggleBrandMenu(false);
              if (V15.user) {
                v14ShowLiquidGlassAlert(
                  'アカウント情報',
                  `ログイン中：${V15.user.displayName || 'Googleユーザー'}\nメール：${V15.user.email || '—'}\n同期状態：Cloud Firestore 連携中（無料枠）`
                );
              } else {
                v14ShowLiquidGlassAlert(
                  'アカウント情報（ゲストモード）',
                  '現在ゲストモード（この端末のみ保存）です。Google でログインすると端末間でデータを自動同期できます。'
                );
              }
              return;
            }
          }
        }, true);

        // 4. ログアウト確認モーダルの「ログアウト」実行を Firebase ログアウトへ接続（capture 相）
        document.getElementById('btn-confirm-logout')?.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          document.getElementById('step6-logout-modal')?.classList.add('hidden');
          await v15SignOut(true);
          showSnackbar('ログアウトしました', { duration: 1800 });
        }, true);

        // 5. ホーム上部クラウド同期ボタン＆エディタ右ドック同期ボタンを Firestore 同期へ連動
        document.getElementById('btn-cloud-sync')?.addEventListener('click', async (e) => {
          if (!V15.user) {
            e.preventDefault();
            e.stopImmediatePropagation();
            saveState();
            showSnackbar('ゲストモードのためローカル保存しました。クラウド同期には Google ログインが必要です。', {
              duration: 3600,
              actionLabel: 'Google でログイン',
              onAction: () => v15SignInWithGoogle(),
            });
            return;
          }
          e.preventDefault();
          e.stopImmediatePropagation();
          if (V15.syncing) {
            V15.syncCancelRequested = true;
            return;
          }
          const folder = typeof findFolderById === 'function' ? findFolderById(AppState.selectedFolderId) : null;
          const label = document.getElementById('v13-sync-label');
          if (label) label.textContent = `${folder ? folder.name : 'マイボックス'} の同期中です`;
          document.getElementById('home-user-profile')?.classList.add('hidden');
          document.getElementById('v13-sync-status')?.classList.remove('hidden');
          document.getElementById('v13-sync-cancel-badge')?.classList.remove('hidden');
          document.getElementById('icon-cloud-sync')?.classList.add('is-spinning');

          const ok = await v15FullSync(true);

          document.getElementById('icon-cloud-sync')?.classList.remove('is-spinning');
          document.getElementById('v13-sync-status')?.classList.add('hidden');
          document.getElementById('v13-sync-cancel-badge')?.classList.add('hidden');
          document.getElementById('home-user-profile')?.classList.remove('hidden');
          if (V15.syncCancelRequested) {
            showSnackbar('同期をキャンセルしました', { duration: 1600 });
          } else if (ok) {
            showSnackbar('クラウド同期が完了しました（すべてのノートが最新です）', { duration: 2200 });
          }
        }, true);

        document.getElementById('v14-dock-sync')?.addEventListener('click', () => {
          if (V15.user) v15FullSync(true);
        });

        // 6. saveState() とノート削除をフックして差分自動同期
        const _v15o_saveState = saveState;
        saveState = function () {
          if (!V15.applyingRemote) {
            const now = Date.now();
            AppState._workspaceUpdatedMs = now;
            const activeId = AppState.editorUi?.activeNoteId;
            if (activeId) {
              const activeNote = (AppState.notes || []).find((n) => n.id === activeId);
              if (activeNote) activeNote.updatedMs = now;
            }
            (AppState.notes || []).forEach((n) => { if (!n.updatedMs) n.updatedMs = now; });
          }
          const r = _v15o_saveState.apply(this, arguments);
          if (V15.user && !V15.applyingRemote) v15SchedulePush(1800);
          return r;
        };

        if (typeof deleteSelectedNotes === 'function') {
          const _v15o_delNotes = deleteSelectedNotes;
          deleteSelectedNotes = function () {
            const targetIds = [...(AppState.homeUi?.selectedNoteIds || [])];
            const r = _v15o_delNotes.apply(this, arguments);
            if (V15.user && targetIds.length) {
              targetIds.forEach((id) => V15.pendingDeletedIds.add(id));
              v15SchedulePush(5200); // 元に戻す(5秒)猶予のあとクラウド削除
            }
            return r;
          };
        }

        // ページ離脱時に未送信の編集をフラッシュ
        const flushCloud = () => {
          if (V15.user && V15.pushTimer) {
            clearTimeout(V15.pushTimer);
            V15.pushTimer = 0;
            v15PushDirty(true).catch(() => {});
          }
        };
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushCloud(); });
        window.addEventListener('pagehide', flushCloud);

        // 7. Firebase SDK 初期化＆PWA永続ログイン監視（オフライン時は静かにスキップ）
        if (location.protocol === 'https:' || location.protocol === 'http:') {
          v15LoadFirebaseSdk().then(async () => {
            const { onAuthStateChanged, getRedirectResult } = V15.authMod;
            try {
              const redir = await getRedirectResult(V15.auth);
              if (redir?.user) {
                localStorage.setItem(V15_AUTH_CHOICE_KEY, 'google');
                v15HideLoginScreen();
              }
            } catch (re) {
              console.warn('[v15] redirect result warning', re);
            }

            onAuthStateChanged(V15.auth, (user) => {
              V15.user = user || null;
              if (user) {
                try {
                  localStorage.setItem(V15_AUTH_CHOICE_KEY, 'google');
                  localStorage.setItem(V15_CACHED_USER_KEY, JSON.stringify({
                    uid: user.uid,
                    displayName: user.displayName || '',
                    email: user.email || '',
                    photoURL: user.photoURL || '',
                  }));
                } catch (_) {}
                v15HideLoginScreen();
                v15UpdateUserProfileUI(user);
                v15FullSync(false).then(() => v15AttachRealtimeNotesListener(user.uid));
              } else {
                if (V15.unsubNotes) { try { V15.unsubNotes(); } catch (_) {} V15.unsubNotes = null; }
                const choice = localStorage.getItem(V15_AUTH_CHOICE_KEY);
                if (choice === 'google' && !navigator.onLine) {
                  // オフライン起動時はキャッシュ済みアカウント表示を維持
                  return;
                }
                v15UpdateUserProfileUI(null);
                if (!choice) v15ShowLoginScreen();
              }
            });
          }).catch((err) => {
            console.warn('[v15] Firebase SDK offline/unavailable:', err);
          });
        }

        window.V15Firebase = {
          openLoginScreen: v15ShowLoginScreen,
          signInWithGoogle: v15SignInWithGoogle,
          continueAsGuest: v15ContinueAsGuest,
          signOut: v15SignOut,
          syncNow: () => v15FullSync(true),
          getStatus: () => ({
            loggedIn: !!V15.user,
            uid: V15.user?.uid || null,
            displayName: V15.user?.displayName || null,
            choice: localStorage.getItem(V15_AUTH_CHOICE_KEY),
            lastSyncAt: V15.lastSyncAt,
          }),
        };
      } catch (err) {
        console.error('[v15] init failed', err);
      }
    }

    function initApp() {
      try {
        // 1. localStorage から状態を復元（初回はデフォルトデータを投入）
        const restored = loadState();
        if (!restored) {
          saveState();
        }

        // 2. テーマ・モードを HTML 属性へ即時反映
        applyThemeAndMode(AppState.theme, AppState.mode, false);

        // 3. 後続ステップの初期化フック（実装済みの関数のみ自動呼び出し）
        if (typeof initStep2Home === 'function') initStep2Home();
        if (typeof initStep3Editor === 'function') initStep3Editor();
        if (typeof initStep4Drawing === 'function') initStep4Drawing();
        if (typeof initStep5Objects === 'function') initStep5Objects();
        if (typeof initStep6Modals === 'function') initStep6Modals();
        if (typeof initV4Features === 'function') initV4Features();   // v4.0
        if (typeof initV5Features === 'function') initV5Features();   // v5.0
        if (typeof initV6Features === 'function') initV6Features();   // v6.0
        if (typeof initV8Features === 'function') initV8Features();   // v8.0
        if (typeof initV9Features === 'function') initV9Features();   // v9.0
        if (typeof initV10Features === 'function') initV10Features(); // v10.0
        if (typeof initV13Features === 'function') initV13Features(); // v13.0
        if (typeof initV14Features === 'function') initV14Features(); // v14.0
        if (typeof initV15Firebase === 'function') initV15Firebase(); // v15.0

        // 4. Step 1 単体実行時のプレビューパネル表示＆イベント設定
        bindStep1PreviewEvents();
        renderStep1FoundationPreview();

        if (typeof window.__v7HideSplash === 'function') window.__v7HideSplash();
        console.info('[AmiMoji ClassRoom M3] Step 1〜6 全機能初期化完了', {
          theme: AppState.theme,
          mode: AppState.mode,
          notes: AppState.notes.length,
        });
      } catch (err) {
        console.error('[AmiMoji ClassRoom M3] 初期化中にエラーが発生しました:', err);
        showSnackbar('アプリの初期化中にエラーが発生しました。');
      }
    }

    window.addEventListener('DOMContentLoaded', initApp);

    // PWA Service Worker 登録（HTTP/HTTPS 環境のみ。file:// ではスキップ）
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.protocol === 'http:')) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('[AmiMoji ClassRoom] Service Worker registration skipped:', err);
        });
      });
    }
