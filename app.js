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
          const lay = L[v4LayerOf(t)];
          layer.querySelectorAll(`[data-step5-textbox="${CSS.escape(t.id)}"]`).forEach((el) => {
            if (lay && typeof lay.opacity === 'number' && lay.opacity < 1) {
              el.style.opacity = String(lay.opacity);
            }
            if (lay && lay.locked) {
              el.classList.add('is-readonly');
              el.style.pointerEvents = 'none';
            }
          });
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
      if (typeof window.v16CanCreateInFolder === 'function' && !window.v16CanCreateInFolder(folderId, true)) {
        return null;
      }
      const fNode = findFolderById(folderId);
      if (!fNode || fNode.id === 'calendar' || fNode.disabled || fNode.id === 'classbox' || fNode.id === 'sharedbox' || /archive/i.test(String(fNode.id))) {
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
        updatedMs: Date.now(),
        cloudSynced: true,
        isSharedLesson: folderId.startsWith('shared_'),
        submitted: false,
        pages,
      };
      if (typeof window.v16PrepareNewNote === 'function') {
        window.v16PrepareNewNote(note, folderId);
      }
      pages.forEach((p) => v4EnsureLayers(p));
      AppState.notes.unshift(note);
      AppState.editorUi.activeLayerId = 'student';      // 書き込み先は「自分のノート」
      saveState();
      renderHomeView();
      openNoteEditor(note.id);
      AppState.editorUi.activeLayerId = 'student';
      if (typeof window.v16PushNewBoxNote === 'function') {
        window.v16PushNewBoxNote(note);
      }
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
        v5CreateNoteWithPages(file.name.replace(/\.pdf$/i, ''), pages);
      } catch (err) {
        console.error('[v5] PDF→note failed', err);
        v14ShowLiquidGlassAlert('PDFを読み込めませんでした', '壊れたファイルまたはパスワード付きPDFの可能性があります。');
      } finally {
        hideStep6WaitOverlay();
      }
    }

    function v5CreateNoteFromImage(file) {
      if (!file) return;
      if (typeof window.v16CanCreateInFolder === 'function' && !window.v16CanCreateInFolder(AppState.selectedFolderId, true)) return;
      const reader = new FileReader();
      showStep6WaitOverlay('画像を読み込んでノートを作成中...');
      reader.onerror = () => { hideStep6WaitOverlay(); v14ShowLiquidGlassAlert('画像を読み込めませんでした', '対応している画像形式かご確認ください。'); };
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => { hideStep6WaitOverlay(); v14ShowLiquidGlassAlert('画像を読み込めませんでした', '対応している画像形式かご確認ください。'); };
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
            v5CreateNoteWithPages(file.name.replace(/\.[^.]+$/, ''), [page]);
          } catch (err) {
            console.error('[v5] image→note failed', err);
            v14ShowLiquidGlassAlert('画像からノートを作成できませんでした', '画像サイズが大きすぎるか、破損している可能性があります。');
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
            if (k === 'blank') {
              if (typeof window.v151OpenNewNoteModal === 'function') window.v151OpenNewNoteModal();
              else createNewNote();
            }
            else if (k === 'pdf') document.getElementById('v5-note-pdf-input')?.click();
            else if (k === 'image') document.getElementById('v5-note-image-input')?.click();
            return;
          }
          if (menu && !menu.classList.contains('hidden') && !(t.closest && t.closest('#v5-home-add-menu'))) {
            v5ToggleHomeMenu(false);
          }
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
      const maxDim = 2800; // 高倍率ズーム時も鮮明に保つ上限
      const maxScale = maxDim / Math.max(baseW, baseH);
      return Math.max(1, Math.min(maxScale, dpr * Math.min(Math.max(zoom || 1, 1), 2.5)));
    }

    function v6ApplyStageZoomCss(page, zoom) {
      const stage = document.getElementById('editor-paper-stage');
      if (!page || !stage) return;
      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const wPx = Math.round(baseW * zoom);
      const hPx = Math.round(baseH * zoom);
      stage.style.width = `${wPx}px`;
      stage.style.height = `${hPx}px`;

      const objLayer = document.getElementById('editor-objects-layer');
      if (objLayer) {
        objLayer.style.width = `${wPx}px`;
        objLayer.style.height = `${hPx}px`;
        objLayer.style.transform = 'none';
        objLayer.style.setProperty('--editor-zoom', String(zoom));
        if (typeof window.v151RescaleObjectsLayerDom === 'function') {
          window.v151RescaleObjectsLayerDom(zoom);
        }
      }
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
        stage.style.transformOrigin = '0 0';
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

      stage.style.transformOrigin = '0 0';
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

      stage.style.transformOrigin = '0 0';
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
      if (typeof window.v151SyncTextCallout === 'function') window.v151SyncTextCallout();
      if (typeof window.v151PositionSelectCallout === 'function') window.v151PositionSelectCallout();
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
            <button type="button" class="step6-menu-list-item" data-v6-rsub="native-share"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">ios_share</span><span class="flex-1">共有シートで送る</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="mail"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">mail</span><span class="flex-1">メールで送信</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="print"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">print</span><span class="flex-1">プリンターで印刷する</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="pdf"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">picture_as_pdf</span><span class="flex-1">全ページをPDFで保存</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="png"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">collections</span><span class="flex-1">画像に変換して保存</span></button>
            <button type="button" class="step6-menu-list-item" data-v6-rsub="send-dialog"><span class="material-symbols-outlined" style="font-size:20px;color:var(--md-on-surface-variant);">more_horiz</span><span class="flex-1">その他の書出しオプション</span></button>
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
        if (typeof EditorRuntime !== 'undefined') EditorRuntime.rightMenuOpen = false;
        v6ShowRightMain();
        if (act === 'png') executeStep6CompositePngDownload();
        else if (act === 'pdf') v4ExportAllPagesPdf();
        else if (act === 'print') executeStep6PrintCurrentPage();
        else if (act === 'native-share') document.getElementById('btn-send-native-share')?.click();
        else if (act === 'mail') document.getElementById('btn-send-mail')?.click();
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
            else if (k === 'account') {
              if (typeof window.v151OpenAccountModal === 'function') window.v151OpenAccountModal();
              else openStep6AboutModal();
            }
            else if (k === 'copyright') v14ShowLiquidGlassAlert('著作権情報', 'AmiMoji ClassRoom — Material 3 Edition\nクラウド対応・学習支援デジタルノートアプリ');
            else if (k === 'supportlog') window.v16ExportSupportLog?.();
            else if (k === 'logout') document.getElementById('step6-logout-modal')?.classList.remove('hidden');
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
              window.v16OpenCreateBoxModal?.('folder');
              return;
            }
            if (k === 'link') {
              e.stopImmediatePropagation();
              v5ToggleHomeMenu(false);
              window.v16OpenCreateBoxModal?.('link');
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
        const z = AppState.editorUi.zoom || 1.0;
        frame.style.left = `${(imgObj.x ?? 40) * z}px`;
        frame.style.top = `${(imgObj.y ?? 40) * z}px`;
        frame.style.width = `${(imgObj.width ?? 200) * z}px`;
        frame.style.height = `${(imgObj.height ?? 150) * z}px`;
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
        // 1. <lg-switch> への置き換え（<label class="m3-switch"> の外・直後に配置して二重labelとクリック抑止を解消）
        if (customElements.get('lg-switch')) {
          root.querySelectorAll('label.m3-switch').forEach((lbl) => {
            const inp = lbl.querySelector('input[type="checkbox"]');
            if (!inp) return;
            if (lbl.dataset.lgUpgraded === '1') {
              const ex = lbl._lgSwitch || (lbl.nextElementSibling?.tagName === 'LG-SWITCH' ? lbl.nextElementSibling : null);
              if (ex) {
                const want = Boolean(inp.checked);
                if (Boolean(ex.checked) !== want) ex.checked = want;
              }
              return;
            }
            // 旧配置で内側に入っていた場合の後始末
            lbl.querySelectorAll('lg-switch').forEach((old) => old.remove());

            const lg = document.createElement('lg-switch');
            lg.setAttribute('aria-label', lbl.closest('.step6-opt-row, .step6-opt-subrow')?.querySelector('span')?.textContent?.trim() || 'toggle');
            if (inp.checked) lg.setAttribute('checked', '');
            lg.checked = Boolean(inp.checked);
            lbl.dataset.lgUpgraded = '1';
            lbl._lgSwitch = lg;
            lbl.classList.add('v9-lg-done');
            lbl.insertAdjacentElement('afterend', lg);

            lg.addEventListener('change', () => {
              const next = Boolean(lg.checked);
              if (inp.checked !== next) {
                inp.checked = next;
                inp.dispatchEvent(new Event('change', { bubbles: true }));
              }
            });
            inp.addEventListener('change', () => {
              const next = Boolean(inp.checked);
              if (Boolean(lg.checked) !== next) lg.checked = next;
            });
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
          document.getElementById('v13-sync-status')?.classList.remove('is-visible');
          document.getElementById('v13-sync-status')?.classList.add('hidden');
          document.getElementById('v13-sync-cancel-badge')?.classList.add('hidden');
          document.getElementById('home-user-profile')?.classList.remove('hidden');
        };

        const v13TriggerCloudSync = () => {
          if (typeof window.v16RunTopbarSync === 'function') {
            window.v16RunTopbarSync();
            return;
          }
          if (Step2Ui.isSyncing) {
            endTopbarSync(true);
            return;
          }
          Step2Ui.isSyncing = true;
          const folder = typeof findFolderById === 'function' ? findFolderById(AppState.selectedFolderId) : null;
          const label = document.getElementById('v13-sync-label');
          if (label) label.textContent = `${folder ? folder.name : 'マイボックス'} を同期中です`;

          document.getElementById('v13-sync-status')?.classList.remove('hidden');
          document.getElementById('v13-sync-status')?.classList.add('is-visible');
          document.getElementById('v13-sync-cancel-badge')?.classList.remove('hidden');

          V10.syncTimer = setTimeout(() => {
            AppState.notes.forEach((n) => { n.cloudSynced = true; });
            saveState();
            endTopbarSync(false);
            if (AppState.currentView === 'home') renderHomeView();
          }, 1600);
        };
        window.triggerCloudSync = v13TriggerCloudSync;
        document.getElementById('btn-cloud-sync')?.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          v13TriggerCloudSync();
        }, true);

        // 2. ホーム画面「＋」ポップオーバー＆インポートサブメニュー＆クラス/共有メニュー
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
              <div class="m3-divider"></div>
              <button type="button" class="v5-menu-item" role="menuitem" data-v16-home="create-class">
                <span class="material-symbols-outlined">school</span><span>クラスを作成</span>
              </button>
              <button type="button" class="v5-menu-item" role="menuitem" data-v16-home="join-code">
                <span class="material-symbols-outlined">group_add</span><span>クラスに参加</span>
              </button>
              <button type="button" class="v5-menu-item" role="menuitem" data-v16-home="create-shared">
                <span class="material-symbols-outlined">folder_shared</span><span>共有フォルダを作成</span>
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
            const v16Act = e.target.closest('[data-v16-home]')?.dataset?.v16Home;
            if (v16Act) {
              e.stopImmediatePropagation();
              v5ToggleHomeMenu(false);
              if (v16Act === 'create-class') window.v16OpenCreateBoxModal?.('class');
              else if (v16Act === 'create-shared') window.v16OpenCreateBoxModal?.('shared');
              else if (v16Act === 'join-code') window.v16OpenCodeModal?.();
              return;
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
            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              window.v16ToggleTabHistoryMenu?.(btn);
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
      { id: 'undo',        label: '取り消し',               shortLabel: '取り消し',   icon: 'undo',         selector: '#btn-editor-undo' },
      { id: 'redo',        label: '取り消しを戻す',         shortLabel: 'やり直し',   icon: 'redo',         selector: '#btn-editor-redo' },
      { id: 'undo-redo',   label: '取り消し / やり直し',    shortLabel: '履歴',       icon: 'history',      dynamic: true, onClick: (e) => (e?.shiftKey ? (typeof redoEditor === 'function' && redoEditor()) : (typeof undoEditor === 'function' && undoEditor())) },
      { id: 'send',        label: '送る',                   shortLabel: '送る',       icon: 'ios_share',    dynamic: true, onClick: () => typeof openStep6SendModal === 'function' && openStep6SendModal() },
      { id: 'share',       label: '共有',                   shortLabel: '共有',       icon: 'group_add',    dynamic: true, onClick: () => typeof handleStep6RightMenuAction === 'function' && handleStep6RightMenuAction('share-note') },
      { id: 'fullscreen',  label: '全画面表示',             shortLabel: '全画面',     icon: 'open_in_full', selector: '#btn-editor-fullscreen' },
      { id: 'fit-page',    label: 'ページ全体を表示',       shortLabel: '全体',       icon: 'fit_screen',   dynamic: true, onClick: () => typeof fitEditorPaperToViewport === 'function' && fitEditorPaperToViewport('height') },
      { id: 'fit-width',   label: 'ページの幅を合わせる',   shortLabel: '幅合わせ',   icon: 'width_full',   dynamic: true, onClick: () => typeof fitEditorPaperToViewport === 'function' && fitEditorPaperToViewport('width') },
      { id: 'mail',        label: 'メールで送信',           shortLabel: 'メール',     icon: 'mail',         dynamic: true, onClick: () => document.getElementById('btn-send-mail')?.click() },
      { id: 'print',       label: '印刷',                   shortLabel: '印刷',       icon: 'print',        dynamic: true, onClick: () => typeof executeStep6PrintCurrentPage === 'function' && executeStep6PrintCurrentPage() },
      { id: 'menu',        label: 'メニュー',               shortLabel: 'メニュー',   icon: 'menu',         selector: '[data-v14-slot="menu"]', required: true },
      { id: 'layers',      label: 'レイヤー',               shortLabel: 'レイヤー',   icon: 'layers',       selector: '#btn-editor-layers' },
      { id: 'pencil-only', label: 'Pencilのみ描画',         shortLabel: 'Pencilのみ', icon: 'stylus_note',  selector: '#btn-editor-pencil-only' },
      { id: 'search',      label: 'ノート内検索',           shortLabel: '検索',       icon: 'search',       dynamic: true, onClick: () => typeof handleStep6RightMenuAction === 'function' && handleStep6RightMenuAction('note-search') },
      { id: 'paper',       label: 'ページ設定',             shortLabel: '用紙',       icon: 'description',  dynamic: true, onClick: () => typeof openEditorPaperSettingsModal === 'function' && openEditorPaperSettingsModal() },
      { id: 'camera',      label: 'カメラで撮影',           shortLabel: 'カメラ',     icon: 'photo_camera', dynamic: true, onClick: () => typeof v4OpenCamera === 'function' && v4OpenCamera() },
    ];

    let _v14AlertActionCb = null;
    function v14ShowLiquidGlassAlert(title, message, options = {}) {
      const bd = document.getElementById('v14-lg-alert-backdrop');
      const ttl = document.getElementById('v14-lg-alert-title');
      const msg = document.getElementById('v14-lg-alert-msg');
      const ok = document.getElementById('v14-lg-alert-ok');
      const actBtn = document.getElementById('v16-lg-alert-action');
      if (!bd) return;
      if (ttl) ttl.textContent = title || 'お知らせ';
      if (msg) msg.textContent = message || '';
      if (ok) ok.textContent = options.okLabel || 'OK';
      if (actBtn) {
        if (options.actionLabel && typeof options.onAction === 'function') {
          _v14AlertActionCb = options.onAction;
          actBtn.textContent = options.actionLabel;
          actBtn.classList.remove('hidden');
        } else {
          _v14AlertActionCb = null;
          actBtn.classList.add('hidden');
        }
      }
      bd.classList.remove('hidden');
      setTimeout(() => (actBtn && !actBtn.classList.contains('hidden') ? actBtn : ok)?.focus?.(), 20);
    }
    window.v14ShowLiquidGlassAlert = v14ShowLiquidGlassAlert;

    function v14GetRightSlots() {
      const validIds = new Set(V14_SLOTS_DEF.map((s) => s.id));
      const raw = Array.isArray(AppState.editorUi?.rightToolbarSlots) ? AppState.editorUi.rightToolbarSlots : null;
      let list = raw ? raw.filter((id, idx) => validIds.has(id) && raw.indexOf(id) === idx).slice(0, 6) : [];
      if (!list.length) list = [...V14_DEFAULT_SLOTS];
      if (!list.includes('menu')) {
        if (list.length >= 6) list[list.length - 1] = 'menu';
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

    let _v151PickDraft = null;

    function v14RenderCustomizePicker() {
      const list = document.getElementById('v14-cust-picker-list');
      if (!list) return;
      const slots = Array.isArray(_v151PickDraft) ? _v151PickDraft : v14GetRightSlots();
      list.innerHTML = '';
      V14_SLOTS_DEF.forEach((def) => {
        const selected = slots.includes(def.id);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `v151-cust-pick-card${selected ? ' is-selected' : ''}`;
        btn.dataset.pickSlot = def.id;
        btn.innerHTML = `
          <span class="v151-pick-circle">${selected ? '<span class="material-symbols-rounded" style="font-size:14px;">check</span>' : ''}</span>
          <span class="v151-pick-ico">
            <span class="material-symbols-rounded" style="font-size:20px;">${def.icon}</span>
            <small>${def.shortLabel}</small>
          </span>
          <span class="flex-1 truncate">${def.label}</span>
          ${def.required ? '<span class="v14-cust-pick-badge">必須</span>' : ''}
        `;
        btn.addEventListener('click', () => {
          const cur = Array.isArray(_v151PickDraft) ? [..._v151PickDraft] : [...v14GetRightSlots()];
          const has = cur.includes(def.id);
          if (has) {
            if (def.required) {
              v14ShowLiquidGlassAlert('変更できません', '「メニュー」ボタンは常に表示されるため外せません。並べ替えは可能です。');
              return;
            }
            if (cur.length <= 1) return;
            _v151PickDraft = cur.filter((x) => x !== def.id);
          } else {
            if (cur.length >= 6) {
              v14ShowLiquidGlassAlert('最大6枠までです', '別のボタンを追加するには、現在選択中の項目を1つタップして外してください。');
              return;
            }
            _v151PickDraft = [...cur, def.id];
          }
          v14RenderCustomizePicker();
        });
        list.appendChild(btn);
      });
    }

    function v14OpenToolbarCustomizeModal() {
      const modal = document.getElementById('v14-toolbar-customize-modal');
      if (!modal) return;
      _v151PickDraft = null;
      document.getElementById('v151-cust-head-main')?.classList.remove('hidden');
      document.getElementById('v151-cust-head-picker')?.classList.add('hidden');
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
        const showMainView = () => {
          document.getElementById('v151-cust-head-picker')?.classList.add('hidden');
          document.getElementById('v151-cust-head-main')?.classList.remove('hidden');
          document.getElementById('v14-cust-picker')?.classList.add('hidden');
          document.getElementById('v14-cust-main')?.classList.remove('hidden');
          v14RenderCustomizeSlots();
        };
        document.getElementById('v14-cust-close')?.addEventListener('click', () => {
          _v151PickDraft = null;
          custModal?.classList.add('hidden');
        });
        custModal?.addEventListener('click', (e) => {
          if (e.target === custModal) {
            _v151PickDraft = null;
            custModal.classList.add('hidden');
          }
        });
        document.getElementById('v14-cust-open-picker')?.addEventListener('click', () => {
          _v151PickDraft = [...v14GetRightSlots()];
          document.getElementById('v151-cust-head-main')?.classList.add('hidden');
          document.getElementById('v151-cust-head-picker')?.classList.remove('hidden');
          document.getElementById('v14-cust-main')?.classList.add('hidden');
          document.getElementById('v14-cust-picker')?.classList.remove('hidden');
          v14RenderCustomizePicker();
        });
        document.getElementById('v151-cust-pick-cancel')?.addEventListener('click', () => {
          _v151PickDraft = null;
          showMainView();
        });
        document.getElementById('v14-cust-picker-back')?.addEventListener('click', () => {
          _v151PickDraft = null;
          showMainView();
        });
        document.getElementById('v151-cust-pick-done')?.addEventListener('click', () => {
          if (Array.isArray(_v151PickDraft) && _v151PickDraft.length > 0) {
            AppState.editorUi.rightToolbarSlots = [..._v151PickDraft];
            saveState();
            v14ApplyRightToolbarSlots();
          }
          _v151PickDraft = null;
          showMainView();
        });
        document.getElementById('v14-cust-reset')?.addEventListener('click', () => {
          _v151PickDraft = null;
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

      // 3. Notes & changed pages only (個人マイボックスノートのみ。クラス／共有ボックスは専用同期を使用)
      for (const note of (AppState.notes || [])) {
        if (V15.syncCancelRequested) break;
        if (note.boxKind === 'class' || note.boxKind === 'shared') continue;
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
              if (Array.isArray(remoteWs.folders) && remoteWs.folders.length) {
                const curClass = findFolderById('classbox');
                const curShared = findFolderById('sharedbox');
                AppState.folders = remoteWs.folders;
                if (curClass?.children?.length) {
                  const nf = findFolderById('classbox');
                  if (nf && (!nf.children || !nf.children.length)) nf.children = curClass.children;
                }
                if (curShared?.children?.length) {
                  const sf = findFolderById('sharedbox');
                  if (sf && (!sf.children || !sf.children.length)) sf.children = curShared.children;
                }
              }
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

        // 4. [v16.0] クラスボックス＆共有ボックス同期
        if (typeof window.v16SyncAllBoxes === 'function' && !V15.syncCancelRequested) {
          await window.v16SyncAllBoxes(manual);
        }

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
        v14ShowLiquidGlassAlert('クラウド同期に失敗しました', 'オフラインまたはネットワーク接続が不安定です。接続を確認してもう一度お試しください。');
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
    }

    async function v15SignOut(returnToLogin = true) {
      if (typeof window.v16OnSignOut === 'function') window.v16OnSignOut();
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
              if (typeof window.v151OpenAccountModal === 'function') {
                window.v151OpenAccountModal();
              } else if (V15.user) {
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
        }, true);

        // 5. ホーム上部クラウド同期ボタン＆エディタ右ドック同期ボタンを Firestore 同期へ連動
        document.getElementById('btn-cloud-sync')?.addEventListener('click', async (e) => {
          if (typeof window.v16RunTopbarSync === 'function') {
            e.preventDefault();
            e.stopImmediatePropagation();
            window.v16RunTopbarSync();
            return;
          }
          if (!V15.user) {
            e.preventDefault();
            e.stopImmediatePropagation();
            saveState();
            v14ShowLiquidGlassAlert('ゲストモードで動作中', 'クラウド同期を有効にするには Google でログインしてください。', {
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
          await v15FullSync(true);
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
                v15FullSync(false).then(() => {
                  v15AttachRealtimeNotesListener(user.uid);
                  if (typeof window.v16OnAuthChanged === 'function') window.v16OnAuthChanged(user);
                });
              } else {
                if (typeof window.v16OnSignOut === 'function') window.v16OnSignOut();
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

    /* =========================================================================
       [v16.0] フォルダカード・パンくず / 3段階トップバー同期 / LGスイッチ修正 /
               クラスボックス＆共有ボックス(Firebase連携・同時共同編集・個別学習コピー・
               リアルタイムプレゼンス) / 右ドック展開 / ダミー排除＆スナックバー抑止
       ========================================================================= */
    const V16 = {
      classBoxes: new Map(),
      sharedBoxes: new Map(),
      syncedObjHashes: new Map(), // `${scopeKey}::${pageId}` -> Map<objId, hash>
      appliedMetaHashes: new Map(),
      activeBoxCtx: null,
      activeNoteId: null,
      applyingRemote: false,
      syncingBoxes: false,
      syncCancelled: false,
      unsubMemberships: null,
      unsubBoxNotes: [],
      unsubEditorPages: null,
      unsubEditorMeta: null,
      unsubPresence: null,
      unsubSubmissions: null,
      presenceHeartbeat: 0,
      latestPresenceMap: new Map(),
      latestSubmissionMap: new Map(),
      myPresenceStatus: '',
      inspectingStudentUid: null,
      inspectingStudentName: '',
      inspectBackup: null,
      pushTimer: 0,
      createModalMode: 'folder',
      codeDigits: '',
      codeSubmitting: false,
    };

    function v16EscHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function v16CleanJson(obj) {
      return JSON.parse(JSON.stringify(obj));
    }

    function v16GetUserDisplayName() {
      if (V15.user?.displayName) return V15.user.displayName;
      if (V15.user?.email) return V15.user.email.split('@')[0];
      try {
        const raw = localStorage.getItem(V15_CACHED_USER_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.displayName) return parsed.displayName;
        }
      } catch (_) {}
      return 'ゲストユーザー';
    }

    async function v16CopyText(text) {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (_) {}
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        return true;
      } catch (_) {
        return false;
      }
    }

    function v16RequireGoogleLogin(featureLabel) {
      if (V15.user && V15.db && V15.fsMod) return true;
      v14ShowLiquidGlassAlert(
        'Google ログインが必要です',
        `${featureLabel}を利用するには Google アカウントでログインしてください。`,
        {
          actionLabel: 'Google でログイン',
          onAction: () => { if (typeof v15SignInWithGoogle === 'function') v15SignInWithGoogle(); },
        }
      );
      return false;
    }

    function v16ResolveBoxContext(folderId) {
      if (typeof getFolderPath !== 'function') return null;
      const path = getFolderPath(folderId || AppState.selectedFolderId);
      if (!path || path.length < 2) return null;
      const rootId = path[0].id;
      if (rootId === 'classbox') {
        const boxNode = path[1];
        const meta = V16.classBoxes.get(boxNode.id) || {};
        return {
          kind: 'class',
          boxId: boxNode.id,
          folderId: path[path.length - 1].id,
          boxNode,
          meta,
          role: meta.role || boxNode.role || (meta.teacherUid && meta.teacherUid === V15.user?.uid ? 'teacher' : 'student'),
          code: meta.code || boxNode.code || '',
          ownerUid: meta.teacherUid || boxNode.teacherUid || '',
          ownerName: meta.teacherName || boxNode.teacherName || '先生',
        };
      }
      if (rootId === 'sharedbox') {
        const boxNode = path[1];
        const meta = V16.sharedBoxes.get(boxNode.id) || {};
        return {
          kind: 'shared',
          boxId: boxNode.id,
          folderId: path[path.length - 1].id,
          boxNode,
          meta,
          role: meta.role || boxNode.role || 'member',
          code: meta.code || boxNode.code || '',
          ownerUid: meta.ownerUid || boxNode.ownerUid || '',
          ownerName: meta.ownerName || boxNode.ownerName || '作成者',
        };
      }
      return null;
    }

    function v16SerializeSubfolders(children) {
      if (!Array.isArray(children)) return [];
      return children.map((ch) => ({
        id: ch.id,
        name: ch.name || 'フォルダ',
        updatedAt: ch.updatedAt || '',
        updatedMs: ch.updatedMs || Date.now(),
        children: v16SerializeSubfolders(ch.children || []),
      }));
    }

    function v16HydrateSubfolders(list) {
      if (!Array.isArray(list)) return [];
      return list.map((ch) => ({
        id: ch.id || generateId('fld'),
        name: ch.name || 'フォルダ',
        icon: 'folder',
        type: 'subfolder',
        disabled: false,
        updatedAt: ch.updatedAt || '',
        updatedMs: ch.updatedMs || 0,
        children: v16HydrateSubfolders(ch.children || []),
      }));
    }

    function v16FlattenFolderIds(node, set = new Set()) {
      if (!node) return set;
      set.add(node.id);
      if (Array.isArray(node.children)) node.children.forEach((c) => v16FlattenFolderIds(c, set));
      return set;
    }

    function v16IsNoteInClassBox(note) {
      if (!note) return false;
      if (note.boxKind === 'class') return true;
      const ctx = v16ResolveBoxContext(note.folderId);
      return ctx?.kind === 'class';
    }

    function v16IsNoteInSharedBox(note) {
      if (!note) return false;
      if (note.boxKind === 'shared') return true;
      const ctx = v16ResolveBoxContext(note.folderId);
      return ctx?.kind === 'shared';
    }

    function v16ResolveNoteCtx(note) {
      if (!note) return null;
      const folderCtx = v16ResolveBoxContext(note.folderId);
      if (folderCtx) return folderCtx;
      if (note.boxKind === 'class' && note.boxId) {
        const meta = V16.classBoxes.get(note.boxId) || {};
        return {
          kind: 'class',
          boxId: note.boxId,
          folderId: note.folderId,
          meta,
          role: note.boxRole || meta.role || (meta.teacherUid === V15.user?.uid ? 'teacher' : 'student'),
          ownerUid: meta.teacherUid || note.creatorUid || '',
          ownerName: meta.teacherName || note.creatorName || '先生',
        };
      }
      if (note.boxKind === 'shared' && note.boxId) {
        const meta = V16.sharedBoxes.get(note.boxId) || {};
        return {
          kind: 'shared',
          boxId: note.boxId,
          folderId: note.folderId,
          meta,
          role: meta.role || 'member',
          ownerUid: meta.ownerUid || note.creatorUid || '',
          ownerName: meta.ownerName || note.creatorName || 'メンバー',
        };
      }
      return null;
    }

    window.v16CanCreateInFolder = function (folderId, alertIfBlocked = false) {
      if (!folderId || folderId === 'classbox' || folderId === 'sharedbox' || folderId === 'past_classbox' || folderId === 'calendar') {
        return false;
      }
      const ctx = v16ResolveBoxContext(folderId);
      if (ctx?.kind === 'class' && ctx.role !== 'teacher') {
        if (alertIfBlocked) {
          v14ShowLiquidGlassAlert(
            '先生のみノートを作成・配布できます',
            'クラスボックスに新しいノートを配布できるのはクラスの先生のみです。自分のノートはマイボックスに作成してください。'
          );
        }
        return false;
      }
      return true;
    };

    window.v16PrepareNewNote = function (note, folderId) {
      const ctx = v16ResolveBoxContext(folderId || note?.folderId);
      if (!ctx) return;
      note.boxKind = ctx.kind;
      note.boxId = ctx.boxId;
      note.boxRole = ctx.role;
      note.shared = true;
      note.isSharedLesson = true;
      note.creatorUid = V15.user?.uid || '';
      note.creatorName = v16GetUserDisplayName();
      if (ctx.kind === 'class') {
        note.sharedLessonTitle = `${ctx.meta.name || ctx.boxNode?.name || 'クラス'} 配布ノート`;
      }
    };

    function v16BuildPageCleanData(page, order = 0) {
      v4EnsureLayers(page);
      return v16CleanJson({
        id: page.id,
        order,
        width: page.width || 600,
        height: page.height || 840,
        background: page.background || '#FFFFFF',
        paperPattern: page.paperPattern || 'blank',
        gridSize: page.gridSize || 28,
        gridColor: page.gridColor || '#E5E7EB',
        orientation: page.orientation || 'portrait',
        layers: page.layers,
        strokes: Array.isArray(page.strokes) ? page.strokes : [],
        texts: Array.isArray(page.texts) ? page.texts : [],
        images: Array.isArray(page.images) ? page.images : [],
        audios: Array.isArray(page.audios) ? page.audios : [],
      });
    }

    function v16BuildSharedPageDeltaPatch(scopeKey, page, order) {
      v4EnsureLayers(page);
      const pageKey = `${scopeKey}::${page.id}`;
      const prevHashes = V16.syncedObjHashes.get(pageKey) || new Map();
      const nextHashes = new Map();
      const patch = {
        id: page.id,
        order,
        width: page.width || 600,
        height: page.height || 840,
        background: page.background || '#FFFFFF',
        paperPattern: page.paperPattern || 'blank',
        gridSize: page.gridSize || 28,
        gridColor: page.gridColor || '#E5E7EB',
        orientation: page.orientation || 'portrait',
        layers: v16CleanJson(page.layers),
        updatedMs: Date.now(),
        updatedBy: V15.user?.uid || 'unknown',
      };

      let hasObjectDiff = false;
      const metaSig = v15FastHash(JSON.stringify({
        order, width: patch.width, height: patch.height,
        background: patch.background, paperPattern: patch.paperPattern,
        gridSize: patch.gridSize, gridColor: patch.gridColor,
        orientation: patch.orientation, layers: patch.layers,
      }));
      if (V16.appliedMetaHashes.get(pageKey) !== metaSig) hasObjectDiff = true;

      const specs = [
        ['strokes', 'strokesMap'],
        ['texts', 'textsMap'],
        ['images', 'imagesMap'],
        ['audios', 'audiosMap'],
      ];
      const aliveIds = new Set();

      specs.forEach(([arrKey, mapKey]) => {
        const list = Array.isArray(page[arrKey]) ? page[arrKey] : [];
        const diffMap = {};
        let mapChanged = false;
        list.forEach((item) => {
          if (!item || !item.id) return;
          aliveIds.add(item.id);
          const clean = v16CleanJson(item);
          const h = v15FastHash(JSON.stringify(clean));
          nextHashes.set(item.id, h);
          if (prevHashes.get(item.id) !== h) {
            diffMap[item.id] = clean;
            mapChanged = true;
            if (!patch.deletedIds) patch.deletedIds = {};
            patch.deletedIds[item.id] = 0; // Restore tombstone if re-added via Undo
          }
        });
        if (mapChanged) {
          patch[mapKey] = diffMap;
          hasObjectDiff = true;
        }
      });

      prevHashes.forEach((_, oldId) => {
        if (!aliveIds.has(oldId)) {
          if (!patch.deletedIds) patch.deletedIds = {};
          patch.deletedIds[oldId] = Date.now();
          hasObjectDiff = true;
        }
      });

      return { patch, nextHashes, metaSig, hasObjectDiff };
    }

    async function v16PushBoxNoteFull(ctx, note, subUid = null) {
      if (!V15.user || !V15.db || !V15.fsMod || !ctx || !note) return;
      const { doc, setDoc } = V15.fsMod;
      const colRoot = ctx.kind === 'class' ? 'classes' : 'sharedBoxes';
      const nowMs = note.updatedMs || Date.now();
      const pages = Array.isArray(note.pages) && note.pages.length ? note.pages : [createEmptyPage()];

      if (ctx.kind === 'class' && ctx.role !== 'teacher') {
        const uid = subUid || V15.user.uid;
        const subRef = doc(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions', uid);
        await setDoc(subRef, {
          studentUid: uid,
          displayName: v16GetUserDisplayName(),
          status: V16.myPresenceStatus || note.myStatus || '',
          updatedMs: nowMs,
          updatedAt: note.updatedAt || formatNowTimestamp(new Date(nowMs)).updatedAt,
          pageOrder: pages.map((p) => p.id),
        }, { merge: true });
        for (let i = 0; i < pages.length; i += 1) {
          const p = pages[i];
          const pgData = v16BuildPageCleanData(p, i);
          const pRef = doc(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions', uid, 'pages', p.id);
          await setDoc(pRef, { ...pgData, updatedMs: nowMs });
        }
        return;
      }

      const noteRef = doc(V15.db, colRoot, ctx.boxId, 'notes', note.id);
      await setDoc(noteRef, {
        id: note.id,
        folderId: note.folderId,
        boxId: ctx.boxId,
        boxKind: ctx.kind,
        title: note.title || '無題のノート',
        updatedAt: note.updatedAt || formatNowTimestamp(new Date(nowMs)).updatedAt,
        dateKey: note.dateKey || formatNowTimestamp(new Date(nowMs)).dateKey,
        updatedMs: nowMs,
        creatorUid: note.creatorUid || V15.user.uid,
        creatorName: note.creatorName || v16GetUserDisplayName(),
        pageOrder: pages.map((p) => p.id),
        deleted: false,
      }, { merge: true });

      for (let i = 0; i < pages.length; i += 1) {
        const p = pages[i];
        const pRef = doc(V15.db, colRoot, ctx.boxId, 'notes', note.id, 'pages', p.id);
        if (ctx.kind === 'shared') {
          const scopeKey = `shared/${ctx.boxId}/${note.id}`;
          const { patch, nextHashes, metaSig, hasObjectDiff } = v16BuildSharedPageDeltaPatch(scopeKey, p, i);
          if (hasObjectDiff) {
            await setDoc(pRef, patch, { merge: true });
            V16.syncedObjHashes.set(`${scopeKey}::${p.id}`, nextHashes);
            V16.appliedMetaHashes.set(`${scopeKey}::${p.id}`, metaSig);
          }
        } else {
          const pgData = v16BuildPageCleanData(p, i);
          await setDoc(pRef, { ...pgData, updatedMs: nowMs });
        }
      }
    }

    window.v16PushNewBoxNote = function (note) {
      if (!note || !V15.user) return;
      const ctx = v16ResolveNoteCtx(note);
      if (!ctx) return;
      v16PushBoxNoteFull(ctx, note).catch((e) => console.warn('[v16] push new box note failed', e));
    };

    function v16ScheduleActiveBoxSave(note, delayMs = 420) {
      if (!V15.user || !note || V16.inspectingStudentUid) return;
      const ctx = v16ResolveNoteCtx(note);
      if (!ctx) return;
      clearTimeout(V16.pushTimer);
      V16.pushTimer = setTimeout(() => {
        V16.pushTimer = 0;
        v16PushBoxNoteFull(ctx, note).catch((e) => console.warn('[v16] autosave box note failed', e));
      }, delayMs);
    }

    function v16MergeSharedPageIntoLocal(note, pageId, rData, myUid) {
      if (!note || !rData) return false;
      const scopeKey = `shared/${note.boxId}/${note.id}`;
      const pageKey = `${scopeKey}::${pageId}`;
      const prevSynced = V16.syncedObjHashes.get(pageKey) || new Map();
      const nextSynced = new Map();
      const deletedIds = rData.deletedIds || {};
      const isDeleted = (id) => typeof deletedIds[id] === 'number' && deletedIds[id] > 0;

      let localPage = (note.pages || []).find((p) => p.id === pageId);
      const isNewPage = !localPage;
      if (!localPage) {
        localPage = createEmptyPage({ id: pageId, orientation: rData.orientation || 'portrait' });
        note.pages.push(localPage);
      }

      localPage.width = rData.width || localPage.width || 600;
      localPage.height = rData.height || localPage.height || 840;
      localPage.orientation = rData.orientation || localPage.orientation || 'portrait';
      if (rData.background) localPage.background = rData.background;
      if (rData.paperPattern) localPage.paperPattern = rData.paperPattern;
      if (rData.gridSize) localPage.gridSize = rData.gridSize;
      if (rData.gridColor) localPage.gridColor = rData.gridColor;
      if (rData.layers) localPage.layers = v16CleanJson(rData.layers);
      v4EnsureLayers(localPage);

      const specs = [
        ['strokes', 'strokesMap'],
        ['texts', 'textsMap'],
        ['images', 'imagesMap'],
        ['audios', 'audiosMap'],
      ];
      specs.forEach(([arrKey, mapKey]) => {
        const rMap = rData[mapKey] || {};
        const localArr = Array.isArray(localPage[arrKey]) ? localPage[arrKey] : [];
        const mergedMap = new Map();

        Object.entries(rMap).forEach(([id, obj]) => {
          if (!obj || isDeleted(id)) return;
          const clean = v16CleanJson(obj);
          nextSynced.set(id, v15FastHash(JSON.stringify(clean)));
          mergedMap.set(id, clean);
        });

        // Keep freshly created local objects not yet flushed or deleted remotely
        localArr.forEach((locObj) => {
          if (!locObj || !locObj.id) return;
          if (mergedMap.has(locObj.id)) return;
          if (isDeleted(locObj.id)) return;
          if (!prevSynced.has(locObj.id)) {
            mergedMap.set(locObj.id, locObj);
          }
        });

        localPage[arrKey] = Array.from(mergedMap.values());
      });

      // Fallback if page was written with legacy full arrays instead of maps
      if (!rData.strokesMap && Array.isArray(rData.strokes)) {
        localPage.strokes = rData.strokes.filter((x) => x && !isDeleted(x.id));
      }
      if (!rData.textsMap && Array.isArray(rData.texts)) {
        localPage.texts = rData.texts.filter((x) => x && !isDeleted(x.id));
      }
      if (!rData.imagesMap && Array.isArray(rData.images)) {
        localPage.images = rData.images.filter((x) => x && !isDeleted(x.id));
      }
      if (!rData.audiosMap && Array.isArray(rData.audios)) {
        localPage.audios = rData.audios.filter((x) => x && !isDeleted(x.id));
      }

      V16.syncedObjHashes.set(pageKey, nextSynced);
      V16.appliedMetaHashes.set(pageKey, v15FastHash(JSON.stringify({
        order: rData.order ?? 0,
        width: localPage.width, height: localPage.height,
        background: localPage.background, paperPattern: localPage.paperPattern,
        gridSize: localPage.gridSize, gridColor: localPage.gridColor,
        orientation: localPage.orientation, layers: localPage.layers,
      })));
      return isNewPage || rData.updatedBy !== myUid;
    }

    function v16DetachEditorRealtime() {
      if (V16.unsubEditorPages) { try { V16.unsubEditorPages(); } catch (_) {} V16.unsubEditorPages = null; }
      if (V16.unsubEditorMeta) { try { V16.unsubEditorMeta(); } catch (_) {} V16.unsubEditorMeta = null; }
      if (V16.unsubPresence) { try { V16.unsubPresence(); } catch (_) {} V16.unsubPresence = null; }
      if (V16.unsubSubmissions) { try { V16.unsubSubmissions(); } catch (_) {} V16.unsubSubmissions = null; }
      if (V16.presenceHeartbeat) { clearInterval(V16.presenceHeartbeat); V16.presenceHeartbeat = 0; }
      V16.latestPresenceMap.clear();
      V16.latestSubmissionMap.clear();
    }

    function v16SetDockExpanded(expanded) {
      const dockEl = document.getElementById('v14-right-dock');
      const badgeEl = document.getElementById('v14-editor-user-badge');
      const toggleBtn = document.getElementById('v14-dock-toggle');
      if (!dockEl) return;
      dockEl.classList.remove('is-collapsed');
      dockEl.classList.toggle('is-expanded', !!expanded);
      badgeEl?.classList.remove('is-dock-collapsed');
      badgeEl?.classList.toggle('is-dock-expanded', !!expanded);
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      if (typeof v14ToggleDockFlyout === 'function') v14ToggleDockFlyout(false);
    }

    function v16SyncStatusButtonsUI() {
      const okPressed = V16.myPresenceStatus === 'ok' ? 'true' : 'false';
      const helpPressed = V16.myPresenceStatus === 'help' ? 'true' : 'false';
      ['v14-dock-ok', 'v16-dock-ok-exp'].forEach((id) => {
        document.getElementById(id)?.setAttribute('aria-pressed', okPressed);
      });
      ['v14-dock-help', 'v16-dock-help-exp'].forEach((id) => {
        document.getElementById(id)?.setAttribute('aria-pressed', helpPressed);
      });
      const pBtn = document.getElementById('v16-dock-personal-btn');
      if (pBtn) pBtn.classList.toggle('is-active', !!V16.inspectingStudentUid);
    }

    async function v16WriteMyPresence(active = true) {
      const ctx = V16.activeBoxCtx;
      const noteId = V16.activeNoteId;
      if (!V15.user || !V15.db || !V15.fsMod || !ctx || !noteId) return;
      const colRoot = ctx.kind === 'class' ? 'classes' : 'sharedBoxes';
      const uid = V15.user.uid;
      const now = Date.now();
      const { doc, setDoc } = V15.fsMod;
      const payload = {
        uid,
        displayName: v16GetUserDisplayName(),
        role: ctx.role || 'member',
        status: V16.myPresenceStatus || '',
        active: !!active,
        lastSeenMs: now,
      };
      try {
        await setDoc(doc(V15.db, colRoot, ctx.boxId, 'notes', noteId, 'presence', uid), payload, { merge: true });
        if (ctx.kind === 'class' && ctx.role === 'student') {
          await setDoc(doc(V15.db, 'classes', ctx.boxId, 'notes', noteId, 'submissions', uid), {
            studentUid: uid,
            displayName: payload.displayName,
            status: V16.myPresenceStatus || '',
          }, { merge: true });
        }
      } catch (e) {
        console.warn('[v16] presence write failed', e);
      }
    }

    function v16RenderDockParticipants() {
      const listEl = document.getElementById('v16-dock-participants-list');
      const countNumEl = document.getElementById('v14-dock-count-num');
      const badgeEl = document.getElementById('v16-dock-online-badge');
      const myUid = V15.user?.uid || '__local_guest__';
      const myName = v16GetUserDisplayName();
      const ctx = V16.activeBoxCtx;
      const now = Date.now();

      const members = Array.isArray(ctx?.meta?.members) && ctx.meta.members.length
        ? ctx.meta.members
        : [{ uid: myUid, displayName: myName, role: ctx?.role || 'member' }];

      const rows = members.map((m) => {
        const pres = V16.latestPresenceMap.get(m.uid);
        const sub = V16.latestSubmissionMap.get(m.uid);
        const isMe = m.uid === myUid;
        const isOnline = isMe || (pres && pres.active && (now - (pres.lastSeenMs || 0) < 90000));
        const status = isMe ? V16.myPresenceStatus : (pres?.status || sub?.status || '');
        const role = m.role || (m.uid === ctx?.ownerUid ? (ctx?.kind === 'class' ? 'teacher' : 'owner') : 'student');
        return {
          uid: m.uid,
          name: pres?.displayName || m.displayName || 'メンバー',
          role,
          isMe,
          isOnline: !!isOnline,
          status,
        };
      });

      // Ensure active presence entries not yet cached in members array also appear
      V16.latestPresenceMap.forEach((pres, uid) => {
        if (!rows.some((r) => r.uid === uid)) {
          const isOnline = pres.active && (now - (pres.lastSeenMs || 0) < 90000);
          rows.push({
            uid,
            name: pres.displayName || '参加者',
            role: pres.role || 'student',
            isMe: uid === myUid,
            isOnline: !!isOnline,
            status: pres.status || '',
          });
        }
      });

      const onlineCount = Math.max(1, rows.filter((r) => r.isOnline).length);
      if (countNumEl) countNumEl.textContent = String(onlineCount);
      if (badgeEl) badgeEl.textContent = `[ ${onlineCount} 名 ]`;
      if (!listEl) return;

      const teachers = rows.filter((r) => r.role === 'teacher' || r.role === 'owner');
      const peers = rows.filter((r) => r.role !== 'teacher' && r.role !== 'owner');
      const sortRows = (a, b) => (a.isOnline === b.isOnline ? a.name.localeCompare(b.name, 'ja') : (a.isOnline ? -1 : 1));
      teachers.sort(sortRows);
      peers.sort(sortRows);

      let html = '';
      if (teachers.length) {
        teachers.forEach((t) => {
          const tStatusHtml = t.status === 'ok'
            ? '<span class="v16-part-status is-ok">◎</span>'
            : (t.status === 'help' ? '<span class="v16-part-status is-help">？</span>' : '');
          html += `
            <div class="v16-part-teacher-row flex items-center gap-1.5 px-2.5">
              <span class="truncate flex-1 text-left">${ctx?.kind === 'shared' ? '作成者' : '先生'}：${v16EscHtml(t.name)}${t.isMe ? '（自分）' : ''}</span>
              ${tStatusHtml}
              <span class="w-2 h-2 rounded-full flex-shrink-0 ${t.isOnline ? 'bg-green-500' : 'bg-gray-300'}"></span>
            </div>
          `;
        });
      } else {
        html += `<div class="v16-part-teacher-row">${ctx ? '先生' : '個人学習ノート'}</div>`;
      }

      const groupLabel = ctx?.kind === 'class' ? 'クラス参加者' : (ctx?.kind === 'shared' ? '共有メンバー' : '現在のユーザー');
      html += `<div class="v16-part-group-bar">${groupLabel}</div>`;

      const displayPeers = ctx ? (peers.length ? peers : []) : rows;
      if (!displayPeers.length) {
        html += `<div class="v16-part-row is-offline" style="cursor:default;"><span>参加中の生徒はまだいません</span></div>`;
      } else {
        const canInspect = ctx?.kind === 'class' && ctx.role === 'teacher';
        displayPeers.forEach((p) => {
          const dotColor = p.isOnline ? '#34C759' : '#D1D1D6';
          const statusHtml = p.status === 'ok'
            ? '<span class="v16-part-status is-ok">◎</span>'
            : (p.status === 'help' ? '<span class="v16-part-status is-help">？</span>' : '');
          const inspecting = V16.inspectingStudentUid === p.uid ? ' style="background:#E8F1FD;font-weight:700;"' : '';
          html += `
            <div class="v16-part-row ${p.isOnline ? '' : 'is-offline'}" data-v16-part-uid="${v16EscHtml(p.uid)}" data-v16-part-name="${v16EscHtml(p.name)}"${inspecting}>
              <span class="material-symbols-rounded" style="font-size:17px;color:${p.isOnline ? '#5E5E66' : '#AEAEB4'};">person</span>
              <span class="w-2 h-2 rounded-full flex-shrink-0" style="background:${dotColor};"></span>
              <span class="truncate flex-1">${v16EscHtml(p.name)}${p.isMe ? '（自分）' : ''}</span>
              ${statusHtml}
              ${canInspect && !p.isMe ? '<span class="material-symbols-rounded" style="font-size:16px;color:#2480EA;">chevron_right</span>' : ''}
            </div>
          `;
        });
      }
      listEl.innerHTML = html;

      if (ctx?.kind === 'class' && ctx.role === 'teacher') {
        listEl.querySelectorAll('[data-v16-part-uid]').forEach((rowEl) => {
          rowEl.addEventListener('click', () => {
            const uid = rowEl.dataset.v16PartUid;
            const nm = rowEl.dataset.v16PartName || '生徒';
            if (!uid || uid === myUid) {
              v16ExitInspectMode();
            } else {
              v16InspectStudentNote(uid, nm);
            }
          });
        });
      }
    }

    async function v16InspectStudentNote(studentUid, studentName) {
      const ctx = V16.activeBoxCtx;
      const note = typeof getActiveEditorNote === 'function' ? getActiveEditorNote() : null;
      if (!ctx || ctx.kind !== 'class' || ctx.role !== 'teacher' || !note || !V15.db || !V15.fsMod) return;
      if (studentUid === V15.user?.uid) {
        v16ExitInspectMode();
        return;
      }

      if (!V16.inspectBackup) {
        V16.inspectBackup = {
          noteId: note.id,
          pages: v16CleanJson(note.pages),
          pageIdx: AppState.editorUi.currentPageIndex || 0,
        };
      }
      showStep6WaitOverlay(`${studentName}さんのノートを読み込み中...`);
      try {
        const { collection, getDocs, doc, getDoc } = V15.fsMod;
        const subRef = doc(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions', studentUid);
        const subSnap = await getDoc(subRef);
        const pSnap = await getDocs(collection(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions', studentUid, 'pages'));
        let stuPages = [];
        const pMap = new Map();
        pSnap.forEach((pd) => pMap.set(pd.id, { ...pd.data(), id: pd.id }));
        const order = subSnap.exists() && Array.isArray(subSnap.data().pageOrder) ? subSnap.data().pageOrder : [];
        order.forEach((pid) => { if (pMap.has(pid)) { stuPages.push(pMap.get(pid)); pMap.delete(pid); } });
        pMap.forEach((p) => stuPages.push(p));

        if (!stuPages.length) {
          // 生徒がまだ一度も開いていない場合は配布マスター構成の空状態を表示
          stuPages = v16CleanJson(V16.inspectBackup.pages);
        }
        stuPages.forEach((p) => v4EnsureLayers(p));

        V16.inspectingStudentUid = studentUid;
        V16.inspectingStudentName = studentName;
        V16.applyingRemote = true;
        try {
          note.pages = stuPages;
          AppState.editorUi.currentPageIndex = 0;
          if (typeof renderEditorAll === 'function') renderEditorAll();
        } finally {
          V16.applyingRemote = false;
        }
        const banner = document.getElementById('v16-inspect-banner');
        const label = document.getElementById('v16-inspect-label');
        if (label) label.textContent = `${studentName}さんの個別学習ページを閲覧中（読み取り専用）`;
        banner?.classList.remove('hidden');
        document.getElementById('v16-everyone-modal')?.classList.add('hidden');
        v16SyncStatusButtonsUI();
        v16RenderDockParticipants();
      } catch (err) {
        console.warn('[v16] inspect student failed', err);
        v14ShowLiquidGlassAlert('読み込みに失敗しました', `${studentName}さんのノートデータを取得できませんでした。`);
      } finally {
        hideStep6WaitOverlay();
      }
    }

    function v16ExitInspectMode(rerender = true) {
      if (!V16.inspectingStudentUid && !V16.inspectBackup) return;
      const bk = V16.inspectBackup;
      V16.inspectingStudentUid = null;
      V16.inspectingStudentName = '';
      V16.inspectBackup = null;
      document.getElementById('v16-inspect-banner')?.classList.add('hidden');
      if (bk) {
        const note = (AppState.notes || []).find((n) => n.id === bk.noteId);
        if (note) {
          V16.applyingRemote = true;
          try {
            note.pages = bk.pages;
            AppState.editorUi.currentPageIndex = Math.min(bk.pageIdx || 0, Math.max(0, note.pages.length - 1));
            if (rerender && AppState.currentView === 'editor' && typeof renderEditorAll === 'function') {
              renderEditorAll();
            }
          } finally {
            V16.applyingRemote = false;
          }
        }
      }
      v16SyncStatusButtonsUI();
      v16RenderDockParticipants();
    }

    async function v16OpenEveryoneModal() {
      const modal = document.getElementById('v16-everyone-modal');
      const grid = document.getElementById('v16-ev-grid');
      const sub = document.getElementById('v16-ev-sub');
      const titleEl = document.getElementById('v16-ev-title');
      if (!modal || !grid) return;

      const ctx = V16.activeBoxCtx;
      const note = typeof getActiveEditorNote === 'function' ? getActiveEditorNote() : null;
      grid.innerHTML = '';

      if (!ctx || ctx.kind !== 'class') {
        if (titleEl) titleEl.textContent = ctx?.kind === 'shared' ? '共有メンバー一覧' : '参加者状況';
        if (sub) sub.textContent = ctx?.kind === 'shared'
          ? '同じノートをリアルタイムで同時共同編集中のメンバーです'
          : '現在は個人ノートを開いています';
        const myUid = V15.user?.uid || '__local_guest__';
        const members = Array.isArray(ctx?.meta?.members) && ctx.meta.members.length
          ? ctx.meta.members
          : [{ uid: myUid, displayName: v16GetUserDisplayName(), role: 'member' }];
        members.forEach((m) => {
          const pres = V16.latestPresenceMap.get(m.uid);
          const isOnline = m.uid === myUid || (pres?.active && (Date.now() - (pres.lastSeenMs || 0) < 90000));
          const card = document.createElement('div');
          card.className = 'v16-ev-card';
          const cv = document.createElement('canvas');
          cv.width = 220; cv.height = 292;
          if (note?.pages?.[0] && typeof drawNoteThumbnail === 'function') drawNoteThumbnail(cv, note);
          card.innerHTML = `<div class="v16-ev-name">${v16EscHtml(m.displayName || 'メンバー')}</div><div class="v16-ev-meta">${isOnline ? 'オンライン' : 'オフライン'}</div>`;
          card.prepend(cv);
          grid.appendChild(card);
        });
        modal.classList.remove('hidden');
        return;
      }

      if (titleEl) titleEl.textContent = 'みんなの回答';
      if (ctx.role !== 'teacher') {
        if (sub) sub.textContent = 'クラス参加状況（「個別学習ページ」は先生のみ他の生徒分を確認できます）';
        const members = Array.isArray(ctx.meta?.members) ? ctx.meta.members : [];
        members.forEach((m) => {
          const pres = V16.latestPresenceMap.get(m.uid);
          const status = m.uid === V15.user?.uid ? V16.myPresenceStatus : (pres?.status || '');
          const isOnline = m.uid === V15.user?.uid || (pres?.active && (Date.now() - (pres.lastSeenMs || 0) < 90000));
          const badgeHtml = status === 'ok'
            ? '<span class="v16-ev-badge is-ok">◎</span>'
            : (status === 'help' ? '<span class="v16-ev-badge is-help">？</span>' : '');
          const card = document.createElement('div');
          card.className = 'v16-ev-card';
          card.innerHTML = `${badgeHtml}<div class="w-12 h-12 rounded-full bg-gray-100 flex items-center justify-center"><span class="material-symbols-rounded" style="font-size:28px;color:#6E6E74;">person</span></div><div class="v16-ev-name">${v16EscHtml(m.displayName || 'メンバー')}</div><div class="v16-ev-meta">${m.role === 'teacher' ? '先生' : '生徒'} ・ ${isOnline ? '閲覧中' : 'オフライン'}</div>`;
          grid.appendChild(card);
        });
        modal.classList.remove('hidden');
        return;
      }

      if (sub) sub.textContent = '生徒カードをタップするとその生徒の個別学習ページを確認できます';
      grid.innerHTML = '<div class="col-span-full flex items-center justify-center py-8 gap-2 text-sm text-gray-500"><div class="v9-ios-spinner"><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div><span>提出・進捗を取得しています…</span></div>';
      modal.classList.remove('hidden');

      try {
        const { collection, getDocs } = V15.fsMod;
        const students = (ctx.meta?.members || []).filter((m) => m.role !== 'teacher' && m.uid !== V15.user?.uid);
        const subSnap = await getDocs(collection(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions'));
        const subByUid = new Map();
        subSnap.forEach((d) => subByUid.set(d.id, d.data()));
        grid.innerHTML = '';

        if (!students.length) {
          grid.innerHTML = '<div class="col-span-full py-10 text-center text-sm text-gray-500">まだクラスに参加している生徒がいません。招待コード「' + v16EscHtml(ctx.code || '') + '」を生徒に共有してください。</div>';
          return;
        }

        for (const st of students) {
          const sData = subByUid.get(st.uid) || {};
          const pres = V16.latestPresenceMap.get(st.uid);
          const status = pres?.status || sData.status || '';
          const badgeHtml = status === 'ok'
            ? '<span class="v16-ev-badge is-ok">◎ できた</span>'
            : (status === 'help' ? '<span class="v16-ev-badge is-help">？ 質問</span>' : '');
          const card = document.createElement('div');
          card.className = 'v16-ev-card';
          const cv = document.createElement('canvas');
          cv.width = 220; cv.height = 292;

          let previewNote = note;
          try {
            const pSnap = await getDocs(collection(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions', st.uid, 'pages'));
            if (!pSnap.empty) {
              const stuPages = [];
              pSnap.forEach((pd) => stuPages.push({ ...pd.data(), id: pd.id }));
              stuPages.sort((a, b) => (a.order || 0) - (b.order || 0));
              previewNote = { ...note, pages: stuPages };
            }
          } catch (_) {}
          if (typeof drawNoteThumbnail === 'function') drawNoteThumbnail(cv, previewNote);

          card.innerHTML = `
            ${badgeHtml}
            <div class="v16-ev-name">${v16EscHtml(sData.displayName || st.displayName || '生徒')}</div>
            <div class="v16-ev-meta">${sData.updatedAt ? `更新: ${v16EscHtml(sData.updatedAt)}` : '未着手（配布原本）'}</div>
          `;
          card.prepend(cv);
          card.addEventListener('click', () => v16InspectStudentNote(st.uid, st.displayName || sData.displayName || '生徒'));
          grid.appendChild(card);
        }
      } catch (err) {
        console.warn('[v16] load everyone modal failed', err);
        grid.innerHTML = '<div class="col-span-full py-8 text-center text-sm text-red-600">生徒ノートの取得に失敗しました。</div>';
      }
    }

    async function v16OnEditorOpen(note) {
      v16DetachEditorRealtime();
      v16ExitInspectMode(false);
      V16.activeNoteId = note?.id || null;
      V16.activeBoxCtx = v16ResolveNoteCtx(note);
      V16.myPresenceStatus = note?.myStatus || '';

      const badge = document.getElementById('v14-editor-user-badge');
      if (badge) badge.textContent = v16GetUserDisplayName();
      v16SyncStatusButtonsUI();
      v16RenderDockParticipants();

      const ctx = V16.activeBoxCtx;
      if (!ctx || !V15.user || !V15.db || !V15.fsMod || !note) return;

      const { collection, doc, getDoc, getDocs, setDoc, onSnapshot } = V15.fsMod;
      const colRoot = ctx.kind === 'class' ? 'classes' : 'sharedBoxes';
      const myUid = V15.user.uid;

      // 1. プレゼンス登録＆リアルタイム購読
      v16WriteMyPresence(true);
      V16.presenceHeartbeat = setInterval(() => v16WriteMyPresence(true), 25000);
      V16.unsubPresence = onSnapshot(collection(V15.db, colRoot, ctx.boxId, 'notes', note.id, 'presence'), (snap) => {
        V16.latestPresenceMap.clear();
        snap.forEach((d) => V16.latestPresenceMap.set(d.id, d.data()));
        const myData = V16.latestPresenceMap.get(myUid);
        if (myData && typeof myData.status === 'string') V16.myPresenceStatus = myData.status;
        v16SyncStatusButtonsUI();
        v16RenderDockParticipants();
      });

      // 2. クラスボックス：生徒の個別コピー初期化・読み込み ／ 教師の提出状況監視
      if (ctx.kind === 'class') {
        if (ctx.role === 'student') {
          try {
            const subRef = doc(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions', myUid);
            const subSnap = await getDoc(subRef);
            if (subSnap.exists()) {
              const sData = subSnap.data();
              if (sData.status) { V16.myPresenceStatus = sData.status; v16SyncStatusButtonsUI(); }
              const pSnap = await getDocs(collection(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions', myUid, 'pages'));
              if (!pSnap.empty) {
                const pMap = new Map();
                pSnap.forEach((d) => pMap.set(d.id, { ...d.data(), id: d.id }));
                const stuPages = [];
                (Array.isArray(sData.pageOrder) ? sData.pageOrder : []).forEach((pid) => {
                  if (pMap.has(pid)) { stuPages.push(pMap.get(pid)); pMap.delete(pid); }
                });
                pMap.forEach((p) => stuPages.push(p));
                stuPages.forEach((p) => v4EnsureLayers(p));
                if ((sData.updatedMs || 0) >= (note.updatedMs || 0) || note.studentCopyUid !== myUid) {
                  V16.applyingRemote = true;
                  try {
                    note.pages = stuPages;
                    note.studentCopyUid = myUid;
                    saveState();
                    if (AppState.editorUi?.activeNoteId === note.id && !Step4State.isDrawing && typeof renderEditorAll === 'function') {
                      renderEditorAll();
                    }
                  } finally {
                    V16.applyingRemote = false;
                  }
                }
              }
            } else {
              // まだ生徒自身のコピーがない場合は配布マスターを初期複製して保存
              note.studentCopyUid = myUid;
              await v16PushBoxNoteFull(ctx, note, myUid);
            }
          } catch (err) {
            console.warn('[v16] load student submission failed', err);
          }
        } else if (ctx.role === 'teacher') {
          V16.unsubSubmissions = onSnapshot(collection(V15.db, 'classes', ctx.boxId, 'notes', note.id, 'submissions'), (snap) => {
            V16.latestSubmissionMap.clear();
            snap.forEach((d) => V16.latestSubmissionMap.set(d.id, d.data()));
            v16RenderDockParticipants();
          });
        }
        return;
      }

      // 3. 共有ボックス：全参加メンバーで同じ1ノートをリアルタイム同時共同編集
      if (ctx.kind === 'shared') {
        const scopeKey = `shared/${ctx.boxId}/${note.id}`;
        V16.unsubEditorMeta = onSnapshot(doc(V15.db, 'sharedBoxes', ctx.boxId, 'notes', note.id), (nSnap) => {
          if (!nSnap.exists() || nSnap.metadata.hasPendingWrites) return;
          const m = nSnap.data();
          if (m.title && m.title !== note.title) {
            V16.applyingRemote = true;
            try {
              note.title = m.title;
              if (AppState.editorUi?.activeNoteId === note.id) {
                const tEl = document.getElementById('editor-note-title');
                if (tEl) tEl.textContent = m.title;
                if (typeof renderEditorTabBar === 'function') renderEditorTabBar();
              }
            } finally {
              V16.applyingRemote = false;
            }
          }
        });

        V16.unsubEditorPages = onSnapshot(collection(V15.db, 'sharedBoxes', ctx.boxId, 'notes', note.id, 'pages'), (snap) => {
          if (snap.metadata.hasPendingWrites) return;
          let changed = false;
          snap.docChanges().forEach((ch) => {
            if (ch.type === 'removed') return;
            const d = ch.doc.data();
            if (v16MergeSharedPageIntoLocal(note, ch.doc.id, d, myUid)) changed = true;
          });
          if (changed && AppState.editorUi?.activeNoteId === note.id) {
            note.pages.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
            V16.applyingRemote = true;
            try {
              saveState();
              if (!Step4State.isDrawing) {
                if (typeof renderEditorCanvas === 'function') renderEditorCanvas();
                if (typeof renderEditorObjectsLayer === 'function') renderEditorObjectsLayer();
                if (typeof renderEditorThumbnailStrip === 'function') renderEditorThumbnailStrip();
              }
            } finally {
              V16.applyingRemote = false;
            }
          }
        });
      }
    }

    function v16OnEditorClose() {
      v16ExitInspectMode(false);
      if (V16.pushTimer) {
        clearTimeout(V16.pushTimer);
        V16.pushTimer = 0;
        const activeNote = typeof getActiveEditorNote === 'function' ? getActiveEditorNote() : null;
        if (activeNote && V16.activeBoxCtx && V15.user) {
          v16PushBoxNoteFull(V16.activeBoxCtx, activeNote).catch(() => {});
        }
      }
      v16WriteMyPresence(false);
      v16DetachEditorRealtime();
      V16.activeNoteId = null;
      V16.activeBoxCtx = null;
      v16SetDockExpanded(false);
    }

    async function v16LoadSingleRemoteBox(kind, boxId, roleHint) {
      if (!V15.db || !V15.fsMod || !V15.user) return null;
      const { doc, getDoc, collection, getDocs } = V15.fsMod;
      const colRoot = kind === 'class' ? 'classes' : 'sharedBoxes';
      const snap = await getDoc(doc(V15.db, colRoot, boxId));
      if (!snap.exists()) return null;
      const bData = { ...snap.data(), id: boxId };
      const role = kind === 'class'
        ? (bData.teacherUid === V15.user.uid ? 'teacher' : (roleHint || 'student'))
        : (bData.ownerUid === V15.user.uid ? 'owner' : (roleHint || 'member'));

      const memSnap = await getDocs(collection(V15.db, colRoot, boxId, 'members'));
      const members = [];
      memSnap.forEach((m) => members.push(m.data()));

      const meta = {
        ...bData,
        id: boxId,
        kind,
        role,
        members,
        subfolders: v16HydrateSubfolders(bData.subfolders || []),
      };
      if (kind === 'class') V16.classBoxes.set(boxId, meta);
      else V16.sharedBoxes.set(boxId, meta);
      return meta;
    }

    function v16RebuildBoxFolderTrees() {
      const classRoot = findFolderById('classbox');
      if (classRoot) {
        const list = [];
        V16.classBoxes.forEach((m) => {
          list.push({
            id: m.id,
            name: m.name || 'クラス',
            icon: 'inbox',
            type: 'class',
            boxKind: 'class',
            role: m.role,
            code: m.code,
            teacherUid: m.teacherUid,
            teacherName: m.teacherName,
            updatedAt: m.updatedAt || '',
            updatedMs: m.updatedMs || 0,
            disabled: false,
            children: v16HydrateSubfolders(m.subfolders || []),
          });
        });
        list.sort((a, b) => (b.updatedMs || 0) - (a.updatedMs || 0));
        classRoot.children = list;
      }

      const sharedRoot = findFolderById('sharedbox');
      if (sharedRoot) {
        const list = [];
        V16.sharedBoxes.forEach((m) => {
          list.push({
            id: m.id,
            name: m.name || '共有フォルダ',
            icon: 'folder_shared',
            type: 'shared',
            boxKind: 'shared',
            role: m.role,
            code: m.code,
            ownerUid: m.ownerUid,
            ownerName: m.ownerName,
            updatedAt: m.updatedAt || '',
            updatedMs: m.updatedMs || 0,
            disabled: false,
            children: v16HydrateSubfolders(m.subfolders || []),
          });
        });
        list.sort((a, b) => (b.updatedMs || 0) - (a.updatedMs || 0));
        sharedRoot.children = list;
      }
    }

    async function v16PullBoxNotes(meta) {
      if (!V15.db || !V15.fsMod || !V15.user || !meta) return false;
      const { collection, getDocs, doc, getDoc } = V15.fsMod;
      const colRoot = meta.kind === 'class' ? 'classes' : 'sharedBoxes';
      const myUid = V15.user.uid;
      const notesSnap = await getDocs(collection(V15.db, colRoot, meta.id, 'notes'));
      let changed = false;

      for (const nDoc of notesSnap.docs) {
        if (V16.syncCancelled || V15.syncCancelRequested) break;
        const rMeta = { ...nDoc.data(), id: nDoc.id };
        const idx = AppState.notes.findIndex((n) => n.id === rMeta.id);
        const localNote = idx >= 0 ? AppState.notes[idx] : null;
        if (rMeta.deleted) {
          if (localNote) {
            AppState.notes.splice(idx, 1);
            AppState.editorUi.openTabIds = (AppState.editorUi.openTabIds || []).filter((x) => x !== rMeta.id);
            changed = true;
          }
          continue;
        }

        // 学生が開いているクラスノートは個別コピーを優先して維持する
        if (meta.kind === 'class' && meta.role === 'student') {
          let useStudentPages = null;
          let stuUpdatedMs = 0;
          try {
            const subSnap = await getDoc(doc(V15.db, 'classes', meta.id, 'notes', rMeta.id, 'submissions', myUid));
            if (subSnap.exists()) {
              const sData = subSnap.data();
              stuUpdatedMs = sData.updatedMs || 0;
              if (!localNote || stuUpdatedMs > (localNote.updatedMs || 0)) {
                const spSnap = await getDocs(collection(V15.db, 'classes', meta.id, 'notes', rMeta.id, 'submissions', myUid, 'pages'));
                if (!spSnap.empty) {
                  const pMap = new Map();
                  spSnap.forEach((pd) => pMap.set(pd.id, { ...pd.data(), id: pd.id }));
                  const ordered = [];
                  (Array.isArray(sData.pageOrder) ? sData.pageOrder : []).forEach((pid) => {
                    if (pMap.has(pid)) { ordered.push(pMap.get(pid)); pMap.delete(pid); }
                  });
                  pMap.forEach((p) => ordered.push(p));
                  useStudentPages = ordered;
                }
              }
            }
          } catch (_) {}

          if (localNote && localNote.studentCopyUid === myUid && (!useStudentPages || (localNote.updatedMs || 0) >= stuUpdatedMs)) {
            localNote.title = rMeta.title || localNote.title;
            localNote.folderId = rMeta.folderId || localNote.folderId;
            localNote.creatorName = rMeta.creatorName || meta.teacherName || '先生';
            continue;
          }

          let pages = useStudentPages;
          if (!pages) {
            const mpSnap = await getDocs(collection(V15.db, 'classes', meta.id, 'notes', rMeta.id, 'pages'));
            const pMap = new Map();
            mpSnap.forEach((pd) => pMap.set(pd.id, { ...pd.data(), id: pd.id }));
            pages = [];
            (Array.isArray(rMeta.pageOrder) ? rMeta.pageOrder : []).forEach((pid) => {
              if (pMap.has(pid)) { pages.push(pMap.get(pid)); pMap.delete(pid); }
            });
            pMap.forEach((p) => pages.push(p));
          }
          if (!pages.length) pages = [createEmptyPage()];
          pages.forEach((p) => v4EnsureLayers(p));

          const built = {
            id: rMeta.id,
            folderId: rMeta.folderId || meta.id,
            boxId: meta.id,
            boxKind: 'class',
            boxRole: 'student',
            creatorUid: rMeta.creatorUid || meta.teacherUid || '',
            creatorName: rMeta.creatorName || meta.teacherName || '先生',
            title: rMeta.title || '配布ノート',
            updatedAt: rMeta.updatedAt || formatNowTimestamp(new Date()).updatedAt,
            dateKey: rMeta.dateKey || formatNowTimestamp(new Date()).dateKey,
            updatedMs: stuUpdatedMs || rMeta.updatedMs || Date.now(),
            shared: true,
            isSharedLesson: true,
            sharedLessonTitle: `${meta.name || 'クラス'} 配布ノート`,
            cloudSynced: true,
            studentCopyUid: useStudentPages ? myUid : undefined,
            pages,
          };
          if (idx >= 0) AppState.notes[idx] = built;
          else AppState.notes.unshift(built);
          changed = true;
          continue;
        }

        // 教師 or 共有ボックス
        if (!localNote || (rMeta.updatedMs || 0) > (localNote.updatedMs || 0) || meta.kind === 'shared') {
          const mpSnap = await getDocs(collection(V15.db, colRoot, meta.id, 'notes', rMeta.id, 'pages'));
          if (meta.kind === 'shared') {
            const baseNote = localNote || {
              id: rMeta.id,
              folderId: rMeta.folderId || meta.id,
              boxId: meta.id,
              boxKind: 'shared',
              boxRole: meta.role,
              creatorUid: rMeta.creatorUid || '',
              creatorName: rMeta.creatorName || meta.ownerName || 'メンバー',
              title: rMeta.title || '共有ノート',
              updatedAt: rMeta.updatedAt || formatNowTimestamp(new Date()).updatedAt,
              dateKey: rMeta.dateKey || formatNowTimestamp(new Date()).dateKey,
              updatedMs: rMeta.updatedMs || Date.now(),
              shared: true,
              isSharedLesson: true,
              cloudSynced: true,
              pages: [],
            };
            mpSnap.forEach((pd) => v16MergeSharedPageIntoLocal(baseNote, pd.id, pd.data(), myUid));
            baseNote.pages.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
            if (!baseNote.pages.length) baseNote.pages = [createEmptyPage()];
            baseNote.title = rMeta.title || baseNote.title;
            baseNote.folderId = rMeta.folderId || baseNote.folderId;
            if (idx < 0) AppState.notes.unshift(baseNote);
            changed = true;
          } else {
            const pMap = new Map();
            mpSnap.forEach((pd) => pMap.set(pd.id, { ...pd.data(), id: pd.id }));
            const pages = [];
            (Array.isArray(rMeta.pageOrder) ? rMeta.pageOrder : []).forEach((pid) => {
              if (pMap.has(pid)) { pages.push(pMap.get(pid)); pMap.delete(pid); }
            });
            pMap.forEach((p) => pages.push(p));
            if (!pages.length) pages = [createEmptyPage()];
            pages.forEach((p) => v4EnsureLayers(p));
            const built = {
              id: rMeta.id,
              folderId: rMeta.folderId || meta.id,
              boxId: meta.id,
              boxKind: 'class',
              boxRole: 'teacher',
              creatorUid: rMeta.creatorUid || myUid,
              creatorName: rMeta.creatorName || meta.teacherName || '先生',
              title: rMeta.title || '配布ノート',
              updatedAt: rMeta.updatedAt || formatNowTimestamp(new Date()).updatedAt,
              dateKey: rMeta.dateKey || formatNowTimestamp(new Date()).dateKey,
              updatedMs: rMeta.updatedMs || Date.now(),
              shared: true,
              isSharedLesson: true,
              cloudSynced: true,
              pages,
            };
            if (idx >= 0) AppState.notes[idx] = built;
            else AppState.notes.unshift(built);
            changed = true;
          }
        }
      }
      return changed;
    }

    function v16DetachBoxListeners() {
      V16.unsubBoxNotes.forEach((fn) => { try { fn(); } catch (_) {} });
      V16.unsubBoxNotes = [];
    }

    function v16AttachRealtimeBoxes() {
      v16DetachBoxListeners();
      if (!V15.user || !V15.db || !V15.fsMod) return;
      const { collection, doc, onSnapshot } = V15.fsMod;

      const subscribeBox = (meta) => {
        const colRoot = meta.kind === 'class' ? 'classes' : 'sharedBoxes';
        let firstMeta = true;
        const uMeta = onSnapshot(doc(V15.db, colRoot, meta.id), (dSnap) => {
          if (firstMeta) { firstMeta = false; return; }
          if (!dSnap.exists() || dSnap.metadata.hasPendingWrites) return;
          const d = dSnap.data();
          meta.subfolders = v16HydrateSubfolders(d.subfolders || []);
          if (d.name) meta.name = d.name;
          V16.applyingRemote = true;
          try {
            v16RebuildBoxFolderTrees();
            saveState();
            if (AppState.currentView === 'home' && typeof renderHomeView === 'function') renderHomeView();
          } finally {
            V16.applyingRemote = false;
          }
        });

        let firstNotes = true;
        const uNotes = onSnapshot(collection(V15.db, colRoot, meta.id, 'notes'), async (snap) => {
          if (firstNotes) { firstNotes = false; return; }
          if (snap.metadata.hasPendingWrites || V16.syncingBoxes) return;
          if (await v16PullBoxNotes(meta)) {
            V16.applyingRemote = true;
            try {
              saveState();
              if (AppState.currentView === 'home' && typeof renderHomeView === 'function') renderHomeView();
            } finally {
              V16.applyingRemote = false;
            }
          }
        });
        V16.unsubBoxNotes.push(uMeta, uNotes);
      };

      V16.classBoxes.forEach(subscribeBox);
      V16.sharedBoxes.forEach(subscribeBox);
    }

    window.v16SyncAllBoxes = async function (manual = false) {
      if (!V15.user || !V15.db || !V15.fsMod) return false;
      if (V16.syncingBoxes) return false;
      V16.syncingBoxes = true;
      V16.syncCancelled = false;
      try {
        const { collection, getDocs } = V15.fsMod;
        const mSnap = await getDocs(collection(V15.db, 'users', V15.user.uid, 'memberships'));
        V16.classBoxes.clear();
        V16.sharedBoxes.clear();

        const loaded = [];
        for (const mDoc of mSnap.docs) {
          if (V16.syncCancelled || V15.syncCancelRequested) break;
          const m = mDoc.data();
          const boxMeta = await v16LoadSingleRemoteBox(m.kind || 'class', m.boxId || mDoc.id, m.role);
          if (boxMeta) loaded.push(boxMeta);
        }

        V16.applyingRemote = true;
        try {
          v16RebuildBoxFolderTrees();
          for (const meta of loaded) {
            if (V16.syncCancelled || V15.syncCancelRequested) break;
            await v16PullBoxNotes(meta);
          }
          saveState();
        } finally {
          V16.applyingRemote = false;
        }

        v16AttachRealtimeBoxes();
        if (AppState.currentView === 'home' && typeof renderHomeView === 'function') renderHomeView();
        else if (V16.activeBoxCtx && typeof v16RenderDockParticipants === 'function') v16RenderDockParticipants();
        return true;
      } catch (err) {
        console.warn('[v16] syncAllBoxes failed', err);
        return false;
      } finally {
        V16.syncingBoxes = false;
      }
    };

    window.v16OnAuthChanged = function (user) {
      if (!user) return;
      if (V16.unsubMemberships) { try { V16.unsubMemberships(); } catch (_) {} V16.unsubMemberships = null; }
      if (V15.db && V15.fsMod) {
        const { collection, onSnapshot } = V15.fsMod;
        let first = true;
        V16.unsubMemberships = onSnapshot(collection(V15.db, 'users', user.uid, 'memberships'), () => {
          if (first) { first = false; return; }
          if (!V16.syncingBoxes) window.v16SyncAllBoxes(false);
        });
      }
      if (AppState.currentView === 'editor') {
        const badge = document.getElementById('v14-editor-user-badge');
        if (badge) badge.textContent = v16GetUserDisplayName();
      }
    };

    window.v16OnSignOut = function () {
      if (V16.unsubMemberships) { try { V16.unsubMemberships(); } catch (_) {} V16.unsubMemberships = null; }
      v16DetachBoxListeners();
      v16OnEditorClose();
      V16.classBoxes.clear();
      V16.sharedBoxes.clear();
      V16.syncedObjHashes.clear();
      V16.appliedMetaHashes.clear();
    };

    // 3段階スライドアニメーション付きクラウド同期（雲アイコンは絶対回転させない）
    let _v16SyncPromise = null;
    window.v16RunTopbarSync = async function () {
      if (_v16SyncPromise) {
        V15.syncCancelRequested = true;
        V16.syncCancelled = true;
        document.getElementById('v13-sync-cancel-badge')?.classList.add('hidden');
        return;
      }
      const statusEl = document.getElementById('v13-sync-status');
      const labelEl = document.getElementById('v13-sync-label');
      const cancelBadge = document.getElementById('v13-sync-cancel-badge');
      const iconEl = document.getElementById('icon-cloud-sync');
      iconEl?.classList.remove('is-spinning');

      const path = typeof getFolderPath === 'function' ? getFolderPath(AppState.selectedFolderId) : null;
      const boxName = path?.[0]?.name || 'マイボックス';
      V15.syncCancelRequested = false;
      V16.syncCancelled = false;

      const swapLabel = (txt) => {
        if (!labelEl) return;
        labelEl.classList.add('is-swap');
        setTimeout(() => {
          labelEl.textContent = txt;
          labelEl.classList.remove('is-swap');
        }, 120);
      };

      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

      _v16SyncPromise = (async () => {
        if (labelEl) labelEl.textContent = 'ユーザーの情報を確認しています…';
        cancelBadge?.classList.remove('hidden');
        if (statusEl) {
          statusEl.classList.remove('hidden', 'is-leaving');
          void statusEl.offsetWidth;
          statusEl.classList.add('is-visible');
        }

        const realWork = (async () => {
          if (V15.user && typeof v15FullSync === 'function') {
            await v15FullSync(true);
          } else {
            saveState();
          }
        })();

        await sleep(420);
        if (!V16.syncCancelled && !V15.syncCancelRequested) {
          swapLabel('サーバーに接続しています…');
          await sleep(420);
        }
        if (!V16.syncCancelled && !V15.syncCancelRequested) {
          swapLabel(`${boxName} を同期中です`);
          await Promise.all([sleep(520), realWork]);
        } else {
          await realWork.catch(() => {});
        }
      })();

      try {
        await _v16SyncPromise;
      } finally {
        _v16SyncPromise = null;
        cancelBadge?.classList.add('hidden');
        if (statusEl) {
          statusEl.classList.remove('is-visible');
          statusEl.classList.add('is-leaving');
          setTimeout(() => {
            if (!_v16SyncPromise) {
              statusEl.classList.add('hidden');
              statusEl.classList.remove('is-leaving');
            }
          }, 270);
        }
        if (AppState.currentView === 'home' && typeof renderHomeView === 'function') renderHomeView();
      }
    };

    // ボックス詳細＆招待コードモーダル
    async function v16OpenBoxInfoModal() {
      const ctx = v16ResolveBoxContext(AppState.selectedFolderId);
      const modal = document.getElementById('v16-box-info-modal');
      const titleEl = document.getElementById('v16-binfo-title');
      const bodyEl = document.getElementById('v16-binfo-body');
      if (!ctx || !modal || !bodyEl) return;

      if (titleEl) titleEl.textContent = `${ctx.boxNode?.name || ctx.meta?.name || 'ボックス'} の参加者`;
      bodyEl.innerHTML = '<div class="flex items-center justify-center py-6 gap-2 text-xs text-gray-500"><div class="v9-ios-spinner"><span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span></div><span>情報を読み込み中…</span></div>';
      modal.classList.remove('hidden');

      let members = Array.isArray(ctx.meta?.members) ? [...ctx.meta.members] : [];
      if (V15.user && V15.db && V15.fsMod) {
        try {
          const { collection, getDocs } = V15.fsMod;
          const colRoot = ctx.kind === 'class' ? 'classes' : 'sharedBoxes';
          const mSnap = await getDocs(collection(V15.db, colRoot, ctx.boxId, 'members'));
          members = [];
          mSnap.forEach((d) => members.push(d.data()));
          if (ctx.meta) ctx.meta.members = members;
        } catch (_) {}
      }

      const roleText = ctx.kind === 'class'
        ? (ctx.role === 'teacher' ? '先生（配布・全生徒閲覧可）' : '生徒（個別学習コピー）')
        : (ctx.role === 'owner' ? '作成者（リアルタイム共同編集）' : 'メンバー（リアルタイム共同編集）');

      bodyEl.innerHTML = `
        <div class="space-y-4">
          <div class="p-3 rounded-lg border text-center" style="border-color: var(--md-outline-variant); background: var(--md-surface-container-low);">
            <div class="text-xs font-medium mb-1.5" style="color: var(--md-on-surface-variant);">6桁 招待コード</div>
            <div class="v16-issued-code" style="font-size:24px;padding:6px 18px;">${v16EscHtml(ctx.code || '------')}</div>
            <div class="mt-2.5 flex items-center justify-center gap-2">
              <button type="button" id="v16-binfo-copy" class="v14-lg-rect-btn" style="height:34px;min-width:120px;width:auto;font-size:12.5px;">コードをコピー</button>
            </div>
          </div>
          <div class="text-xs px-1" style="color: var(--md-on-surface-variant);">あなたの役割：<strong>${v16EscHtml(roleText)}</strong></div>
          <div>
            <div class="text-xs font-bold mb-1.5 px-1">参加メンバー（${members.length}名）</div>
            <div class="step6-opt-group">
              ${members.map((m) => `
                <div class="step6-opt-row" style="min-height:40px;padding:6px 12px;">
                  <div class="flex items-center gap-2">
                    <span class="material-symbols-rounded" style="font-size:18px;color:#5E5E66;">person</span>
                    <span class="text-sm font-medium">${v16EscHtml(m.displayName || 'メンバー')}${m.uid === V15.user?.uid ? '（自分）' : ''}</span>
                  </div>
                  <span class="text-xs px-2 py-0.5 rounded-full" style="background:var(--md-surface-container-high);color:var(--md-on-surface-variant);">${m.role === 'teacher' ? '先生' : (m.role === 'owner' ? '作成者' : '参加者')}</span>
                </div>
              `).join('') || '<div class="p-3 text-xs text-gray-500">参加メンバー情報なし</div>'}
            </div>
          </div>
        </div>
      `;
      document.getElementById('v16-binfo-copy')?.addEventListener('click', async () => {
        if (!ctx.code) return;
        const ok = await v16CopyText(ctx.code);
        const btn = document.getElementById('v16-binfo-copy');
        if (ok && btn) {
          btn.textContent = 'コピーしました';
          setTimeout(() => { if (btn) btn.textContent = 'コードをコピー'; }, 1400);
        }
      });
    }

    // フォルダ／クラス／共有ボックス作成モーダル
    window.v16OpenCreateBoxModal = function (mode = 'folder') {
      let effMode = mode;
      const selId = AppState.selectedFolderId;
      if (effMode === 'folder') {
        if (selId === 'classbox') effMode = 'class';
        else if (selId === 'sharedbox') effMode = 'shared';
      }
      if (effMode === 'class' && !v16RequireGoogleLogin('クラスの作成')) return;
      if (effMode === 'shared' && !v16RequireGoogleLogin('共有フォルダの作成')) return;

      const ctx = effMode === 'folder' ? v16ResolveBoxContext(selId) : null;
      if (ctx?.kind === 'class' && ctx.role !== 'teacher') {
        v14ShowLiquidGlassAlert('先生のみ作成可能', 'クラス内のフォルダ作成は先生のみ行えます。');
        return;
      }
      if (ctx && !v16RequireGoogleLogin('クラス・共有フォルダの操作')) return;

      V16.createModalMode = effMode;
      const modal = document.getElementById('v16-create-box-modal');
      const title = document.getElementById('v16-cbox-title');
      const submit = document.getElementById('v16-cbox-submit');
      const label = document.getElementById('v16-cbox-label');
      const input = document.getElementById('v16-cbox-input');
      const desc = document.getElementById('v16-cbox-desc');
      const formView = document.getElementById('v16-cbox-form-view');
      const resView = document.getElementById('v16-cbox-result-view');
      if (!modal || !input) return;

      formView?.classList.remove('hidden');
      resView?.classList.add('hidden');
      submit?.classList.remove('hidden');
      if (submit) submit.disabled = false;

      if (effMode === 'class') {
        if (title) title.textContent = 'クラスを作成';
        if (submit) submit.textContent = '作成';
        if (label) label.textContent = '作成するクラス名';
        input.value = '';
        input.placeholder = '例：2年4組 数学';
        if (desc) desc.textContent = '重複しない6桁の招待コードを発行します。生徒が参加すると、配布したノートに各自が個別ページとして書き込めます。';
      } else if (effMode === 'shared') {
        if (title) title.textContent = '共有フォルダを作成';
        if (submit) submit.textContent = '作成';
        if (label) label.textContent = '作成する共有フォルダ名';
        input.value = '';
        input.placeholder = '例：班別課題ボード';
        if (desc) desc.textContent = '6桁の招待コードで参加したメンバー全員が、同じ1つのノートをリアルタイムで同時共同編集できます。';
      } else if (effMode === 'link') {
        if (title) title.textContent = 'ノート／コードを開く';
        if (submit) submit.textContent = '開く';
        if (label) label.textContent = 'ノート名 または 6桁の招待コード';
        input.value = '';
        input.placeholder = '例：6桁コード または ノート名';
        if (desc) desc.textContent = '6桁の数字を入力するとクラス・共有ボックスに参加します。ノート名やIDを入力すると該当ノートを開きます。';
      } else {
        if (title) title.textContent = 'フォルダを作成';
        if (submit) submit.textContent = '作成';
        if (label) label.textContent = '新しいフォルダ名';
        input.value = '';
        input.placeholder = '例：第1学期 プリント';
        const curName = findFolderById(selId)?.name || 'マイボックス';
        if (desc) desc.textContent = `「${curName}」の中にサブフォルダを作成し、サイドバーと一覧の先頭に表示します。`;
      }

      modal.classList.remove('hidden');
      setTimeout(() => input.focus(), 40);
    };

    async function v16IssueUniqueCode() {
      const { doc, getDoc } = V15.fsMod;
      for (let i = 0; i < 10; i += 1) {
        const code = String(Math.floor(100000 + Math.random() * 900000));
        const snap = await getDoc(doc(V15.db, 'inviteCodes', code));
        if (!snap.exists()) return code;
      }
      throw new Error('招待コードの発行に失敗しました');
    }

    async function v16SubmitCreateBoxModal() {
      const input = document.getElementById('v16-cbox-input');
      const submitBtn = document.getElementById('v16-cbox-submit');
      const raw = (input?.value || '').trim();
      const mode = V16.createModalMode;
      if (!raw) {
        v14ShowLiquidGlassAlert('入力を確認してください', '名前またはコードを入力してください。');
        return;
      }

      if (mode === 'link') {
        document.getElementById('v16-create-box-modal')?.classList.add('hidden');
        const digits = raw.replace(/\D/g, '');
        if (/^\d{6}$/.test(digits) && raw === digits) {
          v16JoinByInviteCode(digits);
          return;
        }
        const q = raw.toLowerCase();
        const found = (AppState.notes || []).find((n) => n.id === raw || (n.title || '').toLowerCase() === q || (n.title || '').toLowerCase().includes(q));
        if (found) openNoteEditor(found.id);
        else v14ShowLiquidGlassAlert('見つかりませんでした', `「${raw}」に一致するノートまたは招待コードが見つかりませんでした。`);
        return;
      }

      const nowInfo = formatNowTimestamp(new Date());
      const nowMs = Date.now();

      if (mode === 'folder') {
        let parent = findFolderById(AppState.selectedFolderId);
        if (!parent || parent.id === 'calendar' || parent.id === 'past_classbox' || parent.disabled) {
          parent = findFolderById('mybox');
        }
        if (!parent) return;
        const ctx = v16ResolveBoxContext(parent.id);
        const isBoxSub = !!ctx;
        const newFld = {
          id: generateId(isBoxSub ? 'bfld' : 'fld'),
          name: raw,
          icon: 'folder',
          type: 'subfolder',
          disabled: false,
          updatedAt: nowInfo.updatedAt,
          updatedMs: nowMs,
          children: [],
        };
        parent.children = parent.children || [];
        parent.children.push(newFld);
        if (!AppState.expandedFolderIds.includes(parent.id)) AppState.expandedFolderIds.push(parent.id);

        if (ctx && V15.user && V15.db && V15.fsMod) {
          if (submitBtn) submitBtn.disabled = true;
          try {
            const { doc, setDoc } = V15.fsMod;
            const colRoot = ctx.kind === 'class' ? 'classes' : 'sharedBoxes';
            const cleanSubs = v16SerializeSubfolders(ctx.boxNode?.children || []);
            if (ctx.meta) ctx.meta.subfolders = v16HydrateSubfolders(cleanSubs);
            await setDoc(doc(V15.db, colRoot, ctx.boxId), { subfolders: cleanSubs, updatedMs: nowMs }, { merge: true });
          } catch (err) {
            console.warn('[v16] save box subfolder failed', err);
            v14ShowLiquidGlassAlert('フォルダをクラウドに保存できませんでした', err?.message || '権限または通信環境を確認してください。');
          } finally {
            if (submitBtn) submitBtn.disabled = false;
          }
        }
        saveState();
        renderHomeView();
        document.getElementById('v16-create-box-modal')?.classList.add('hidden');
        return;
      }

      if (!v16RequireGoogleLogin(mode === 'class' ? 'クラスの作成' : '共有フォルダの作成')) return;
      if (submitBtn) submitBtn.disabled = true;
      showStep6WaitOverlay(mode === 'class' ? 'クラスを作成中...' : '共有フォルダを作成中...');
      try {
        const { doc, setDoc } = V15.fsMod;
        const uid = V15.user.uid;
        const myName = v16GetUserDisplayName();
        const code = await v16IssueUniqueCode();
        const boxId = generateId(mode === 'class' ? 'cls' : 'shr');
        const colRoot = mode === 'class' ? 'classes' : 'sharedBoxes';
        const role = mode === 'class' ? 'teacher' : 'owner';

        await setDoc(doc(V15.db, 'inviteCodes', code), {
          code,
          kind: mode,
          boxId,
          name: raw,
          ownerUid: uid,
          ownerName: myName,
          createdMs: nowMs,
        });

        const basePayload = {
          id: boxId,
          name: raw,
          code,
          updatedAt: nowInfo.updatedAt,
          updatedMs: nowMs,
          subfolders: [],
        };
        if (mode === 'class') {
          basePayload.teacherUid = uid;
          basePayload.teacherName = myName;
        } else {
          basePayload.ownerUid = uid;
          basePayload.ownerName = myName;
        }
        await setDoc(doc(V15.db, colRoot, boxId), basePayload);
        await setDoc(doc(V15.db, colRoot, boxId, 'members', uid), {
          uid,
          displayName: myName,
          email: V15.user.email || '',
          role,
          joinedMs: nowMs,
        });
        await setDoc(doc(V15.db, 'users', uid, 'memberships', boxId), {
          boxId,
          kind: mode,
          role,
          name: raw,
          code,
          joinedMs: nowMs,
        });

        await window.v16SyncAllBoxes(true);
        const parentKey = mode === 'class' ? 'classbox' : 'sharedbox';
        if (!AppState.expandedFolderIds.includes(parentKey)) AppState.expandedFolderIds.push(parentKey);
        AppState.selectedFolderId = boxId;
        saveState();
        renderHomeView();

        document.getElementById('v16-cbox-form-view')?.classList.add('hidden');
        document.getElementById('v16-cbox-submit')?.classList.add('hidden');
        document.getElementById('v16-cbox-result-view')?.classList.remove('hidden');
        const resTitle = document.getElementById('v16-cbox-res-title');
        const codeEl = document.getElementById('v16-cbox-issued-code');
        if (resTitle) resTitle.textContent = mode === 'class' ? `クラス「${raw}」を作成しました` : `共有フォルダ「${raw}」を作成しました`;
        if (codeEl) codeEl.textContent = code;
      } catch (err) {
        console.error('[v16] create class/shared failed', err);
        v14ShowLiquidGlassAlert('作成できませんでした', 'Firestore ルールおよびネットワーク接続をご確認ください。');
      } finally {
        hideStep6WaitOverlay();
        if (submitBtn) submitBtn.disabled = false;
      }
    }

    // 6桁招待コード テンキーモーダル＆参加処理
    function v16RenderCodeSlots() {
      const slots = document.querySelectorAll('#v16-code-boxes .v16-code-slot');
      slots.forEach((el, idx) => {
        const ch = V16.codeDigits[idx] || '';
        el.textContent = ch || '-';
        el.classList.toggle('is-filled', !!ch);
      });
    }

    window.v16OpenCodeModal = function () {
      if (!v16RequireGoogleLogin('招待コードでの参加')) return;
      V16.codeDigits = '';
      V16.codeSubmitting = false;
      v16RenderCodeSlots();
      document.getElementById('v16-code-loading')?.classList.add('hidden');
      document.getElementById('v16-code-error')?.classList.add('hidden');
      document.getElementById('v16-code-modal')?.classList.remove('hidden');
    };

    async function v16JoinByInviteCode(code) {
      if (!v16RequireGoogleLogin('クラス・共有ボックスへの参加')) return;
      if (V16.codeSubmitting) return;
      V16.codeSubmitting = true;
      const loadEl = document.getElementById('v16-code-loading');
      const errEl = document.getElementById('v16-code-error');
      loadEl?.classList.remove('hidden');
      errEl?.classList.add('hidden');

      try {
        const { doc, getDoc, setDoc } = V15.fsMod;
        const cSnap = await getDoc(doc(V15.db, 'inviteCodes', code));
        if (!cSnap.exists()) {
          if (errEl) {
            errEl.textContent = '招待コードが見つかりません。番号を確認してください。';
            errEl.classList.remove('hidden');
          } else {
            v14ShowLiquidGlassAlert('招待コードが見つかりません', '6桁の招待コードをご確認のうえ再度お試しください。');
          }
          V16.codeDigits = '';
          v16RenderCodeSlots();
          return;
        }
        const info = cSnap.data();
        const kind = info.kind === 'shared' ? 'shared' : 'class';
        const colRoot = kind === 'class' ? 'classes' : 'sharedBoxes';
        const boxId = info.boxId;
        const uid = V15.user.uid;
        const myName = v16GetUserDisplayName();
        const role = info.ownerUid === uid ? (kind === 'class' ? 'teacher' : 'owner') : (kind === 'class' ? 'student' : 'member');
        const nowMs = Date.now();

        await setDoc(doc(V15.db, colRoot, boxId, 'members', uid), {
          uid,
          displayName: myName,
          email: V15.user.email || '',
          role,
          joinedMs: nowMs,
        }, { merge: true });

        await setDoc(doc(V15.db, 'users', uid, 'memberships', boxId), {
          boxId,
          kind,
          role,
          name: info.name || 'ボックス',
          code,
          joinedMs: nowMs,
        }, { merge: true });

        await window.v16SyncAllBoxes(true);
        const parentKey = kind === 'class' ? 'classbox' : 'sharedbox';
        if (!AppState.expandedFolderIds.includes(parentKey)) AppState.expandedFolderIds.push(parentKey);
        AppState.selectedFolderId = boxId;
        AppState.currentView = 'home';
        saveState();
        renderHomeView();
        document.getElementById('v16-code-modal')?.classList.add('hidden');
      } catch (err) {
        console.warn('[v16] join by code failed', err);
        if (errEl) {
          errEl.textContent = '参加に失敗しました。接続と Firestore ルールを確認してください。';
          errEl.classList.remove('hidden');
        } else {
          v14ShowLiquidGlassAlert('参加できませんでした', '招待コードの照合中にエラーが発生しました。');
        }
      } finally {
        loadEl?.classList.add('hidden');
        V16.codeSubmitting = false;
      }
    }

    // ホーム上部クイックアクションバー＆参加者ボタン制御
    window.v16SyncHomeHeaderControls = function (pathNodes, folderNode) {
      const partBtn = document.getElementById('btn-box-participants');
      const bar = document.getElementById('v16-box-quick-actions');
      const rootId = pathNodes?.[0]?.id || 'mybox';
      const inBoxChild = (rootId === 'classbox' || rootId === 'sharedbox') && pathNodes.length >= 2;
      if (partBtn) partBtn.classList.toggle('hidden', !inBoxChild);
      if (!bar) return;

      bar.innerHTML = '';
      const addBtn = (text, icon, primary, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `v16-qact-btn ${primary ? 'is-primary' : ''}`;
        b.innerHTML = `<span class="material-symbols-outlined" style="font-size:17px;">${icon}</span><span>${v16EscHtml(text)}</span>`;
        b.addEventListener('click', onClick);
        bar.appendChild(b);
      };

      if (rootId === 'classbox' && pathNodes.length === 1) {
        addBtn('クラスを作成', 'school', true, () => window.v16OpenCreateBoxModal('class'));
        addBtn('クラスに参加', 'group_add', false, () => window.v16OpenCodeModal());
      } else if (rootId === 'sharedbox' && pathNodes.length === 1) {
        addBtn('共有フォルダを作成', 'folder_shared', true, () => window.v16OpenCreateBoxModal('shared'));
        addBtn('招待コードで参加', 'key', false, () => window.v16OpenCodeModal());
      } else if (inBoxChild) {
        const ctx = v16ResolveBoxContext(folderNode?.id);
        if (ctx?.kind === 'shared' || (ctx?.kind === 'class' && ctx.role === 'teacher')) {
          addBtn('フォルダ作成', 'create_new_folder', false, () => window.v16OpenCreateBoxModal('folder'));
        }
        if (ctx?.code) {
          addBtn(`招待コード：${ctx.code}`, 'key', false, () => v16OpenBoxInfoModal());
        }
      } else if (rootId === 'mybox') {
        addBtn('フォルダ作成', 'create_new_folder', false, () => window.v16OpenCreateBoxModal('folder'));
      }
      bar.classList.toggle('hidden', bar.children.length === 0);
    };

    window.v16ExportSupportLog = function () {
      const data = {
        app: 'AmiMoji ClassRoom',
        version: 'v15.1.0',
        exportedAt: new Date().toISOString(),
        online: navigator.onLine,
        loggedIn: !!V15.user,
        uid: V15.user?.uid || null,
        selectedFolderId: AppState.selectedFolderId,
        noteCount: (AppState.notes || []).length,
        classBoxCount: V16.classBoxes.size,
        sharedBoxCount: V16.sharedBoxes.size,
        theme: AppState.theme,
        mode: AppState.mode,
        systemOptions: AppState.systemOptions,
        userAgent: navigator.userAgent,
      };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      a.href = url;
      a.download = `AmiMoji_support_log_${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    window.v16ToggleTabHistoryMenu = function (anchorBtn) {
      const menu = document.getElementById('v16-tab-history-menu');
      if (!menu) return;
      const willShow = menu.classList.contains('hidden');
      if (!willShow) { menu.classList.add('hidden'); return; }

      const recent = [...(AppState.notes || [])]
        .sort((a, b) => (b.updatedMs || parseUpdatedAt(b.updatedAt)) - (a.updatedMs || parseUpdatedAt(a.updatedAt)))
        .slice(0, 12);

      menu.innerHTML = `<div class="v6-menu-sub-header" style="padding:4px 10px 6px;"><span class="v6-menu-sub-title">最近使ったノート履歴</span></div>`;
      if (!recent.length) {
        menu.innerHTML += '<div class="px-3 py-3 text-xs text-gray-500">ノート履歴はありません</div>';
      } else {
        recent.forEach((n) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'v5-menu-item';
          btn.innerHTML = `<span class="material-symbols-outlined">description</span><span class="flex-1 truncate">${v16EscHtml(n.title || '無題のノート')}</span><span class="text-[11px] opacity-60">${v16EscHtml((n.updatedAt || '').split(' ')[0])}</span>`;
          btn.addEventListener('click', () => {
            menu.classList.add('hidden');
            openNoteEditor(n.id);
          });
          menu.appendChild(btn);
        });
      }

      if (anchorBtn) {
        const br = anchorBtn.getBoundingClientRect();
        menu.style.top = `${Math.round(br.bottom + 6)}px`;
        menu.style.right = `${Math.max(8, Math.round(window.innerWidth - br.right - 2))}px`;
        menu.style.left = 'auto';
      }
      menu.classList.remove('hidden');
    };

    function initV16Features() {
      try {
        // 1. 画面下のスナックバー／ボトムダイアログを完全抑止
        const sbHost = document.getElementById('m3-snackbar-container');
        if (sbHost) sbHost.innerHTML = '';
        window.showSnackbar = function (message, options = {}) {
          if (options && options.forceAlert) {
            v14ShowLiquidGlassAlert(options.title || 'お知らせ', message, options);
          }
        };
        if (typeof showSnackbar !== 'undefined') showSnackbar = window.showSnackbar;

        document.getElementById('v16-lg-alert-action')?.addEventListener('click', () => {
          document.getElementById('v14-lg-alert-backdrop')?.classList.add('hidden');
          const fn = _v14AlertActionCb;
          _v14AlertActionCb = null;
          if (typeof fn === 'function') fn();
        });

        // 2. ダミーボタン解消：「書式」「言語の選択」「授業参加設定の参加ボタン」
        if (!AppState.systemOptions.textMode) AppState.systemOptions.textMode = {};
        if (!AppState.systemOptions.textMode.defaultStyle) AppState.systemOptions.textMode.defaultStyle = '標準';
        if (!AppState.systemOptions.textMode.language) AppState.systemOptions.textMode.language = '日本語 / English';

        const syncTextModeCustomLabels = () => {
          const sv = document.getElementById('v16-tm-style-val');
          const lv = document.getElementById('v16-tm-lang-val');
          if (sv) sv.textContent = AppState.systemOptions.textMode?.defaultStyle || '標準';
          if (lv) lv.textContent = AppState.systemOptions.textMode?.language || '日本語 / English';
        };
        syncTextModeCustomLabels();
        if (typeof syncSystemOptionsModalUI === 'function') {
          const _v16o_syncSys = syncSystemOptionsModalUI;
          syncSystemOptionsModalUI = function () {
            const r = _v16o_syncSys.apply(this, arguments);
            syncTextModeCustomLabels();
            return r;
          };
        }

        const styleList = ['標準', '見出し', 'ゴシック太字', '明朝'];
        document.getElementById('btn-v16-tm-style')?.addEventListener('click', () => {
          const cur = AppState.systemOptions.textMode?.defaultStyle || '標準';
          const next = styleList[(styleList.indexOf(cur) + 1) % styleList.length];
          AppState.systemOptions.textMode.defaultStyle = next;
          syncTextModeCustomLabels();
          saveState();
        });

        const langList = ['日本語 / English', '日本語のみ', 'English'];
        document.getElementById('btn-v16-tm-lang')?.addEventListener('click', () => {
          const cur = AppState.systemOptions.textMode?.language || '日本語 / English';
          const next = langList[(langList.indexOf(cur) + 1) % langList.length];
          AppState.systemOptions.textMode.language = next;
          syncTextModeCustomLabels();
          saveState();
        });

        document.getElementById('btn-sysopt-join-class')?.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          const codeInput = document.getElementById('opt-part-classCode');
          const raw = (codeInput?.value || '').trim();
          const digits = raw.replace(/\D/g, '');
          if (typeof closeStep6SystemOptionsModal === 'function') closeStep6SystemOptionsModal();
          if (/^\d{6}$/.test(digits)) {
            v16JoinByInviteCode(digits);
          } else {
            window.v16OpenCodeModal();
          }
        }, true);

        // 3. モーダル・ヘッダーイベント
        document.getElementById('btn-box-participants')?.addEventListener('click', () => v16OpenBoxInfoModal());
        document.getElementById('v16-binfo-close')?.addEventListener('click', () => {
          document.getElementById('v16-box-info-modal')?.classList.add('hidden');
        });
        document.getElementById('v16-box-info-modal')?.addEventListener('click', (e) => {
          if (e.target.id === 'v16-box-info-modal') e.target.classList.add('hidden');
        });

        document.getElementById('v16-cbox-cancel')?.addEventListener('click', () => {
          document.getElementById('v16-create-box-modal')?.classList.add('hidden');
        });
        document.getElementById('v16-cbox-close-ok')?.addEventListener('click', () => {
          document.getElementById('v16-create-box-modal')?.classList.add('hidden');
        });
        document.getElementById('v16-create-box-modal')?.addEventListener('click', (e) => {
          if (e.target.id === 'v16-create-box-modal') e.target.classList.add('hidden');
        });
        document.getElementById('v16-cbox-submit')?.addEventListener('click', () => v16SubmitCreateBoxModal());
        document.getElementById('v16-cbox-input')?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); v16SubmitCreateBoxModal(); }
        });
        document.getElementById('v16-cbox-copy-code')?.addEventListener('click', async () => {
          const code = (document.getElementById('v16-cbox-issued-code')?.textContent || '').trim();
          if (!code) return;
          const ok = await v16CopyText(code);
          const btn = document.getElementById('v16-cbox-copy-code');
          if (ok && btn) {
            btn.textContent = 'コピーしました';
            setTimeout(() => { if (btn) btn.textContent = 'コードをコピー'; }, 1400);
          }
        });

        // 6桁テンキーイベント
        document.getElementById('v16-code-cancel')?.addEventListener('click', () => {
          document.getElementById('v16-code-modal')?.classList.add('hidden');
        });
        document.getElementById('v16-code-modal')?.addEventListener('click', (e) => {
          if (e.target.id === 'v16-code-modal') e.target.classList.add('hidden');
        });
        document.getElementById('v16-keypad-grid')?.addEventListener('click', (e) => {
          const keyBtn = e.target.closest('[data-key]');
          if (!keyBtn || V16.codeSubmitting) return;
          const k = keyBtn.dataset.key;
          if (k === 'back') {
            V16.codeDigits = V16.codeDigits.slice(0, -1);
            document.getElementById('v16-code-error')?.classList.add('hidden');
            v16RenderCodeSlots();
            return;
          }
          if (/^\d$/.test(k) && V16.codeDigits.length < 6) {
            V16.codeDigits += k;
            document.getElementById('v16-code-error')?.classList.add('hidden');
            v16RenderCodeSlots();
            if (V16.codeDigits.length === 6) {
              v16JoinByInviteCode(V16.codeDigits);
            }
          }
        });
        window.addEventListener('keydown', (e) => {
          const modal = document.getElementById('v16-code-modal');
          if (!modal || modal.classList.contains('hidden') || V16.codeSubmitting) return;
          if (/^\d$/.test(e.key) && V16.codeDigits.length < 6) {
            e.preventDefault();
            V16.codeDigits += e.key;
            document.getElementById('v16-code-error')?.classList.add('hidden');
            v16RenderCodeSlots();
            if (V16.codeDigits.length === 6) v16JoinByInviteCode(V16.codeDigits);
          } else if (e.key === 'Backspace') {
            e.preventDefault();
            V16.codeDigits = V16.codeDigits.slice(0, -1);
            v16RenderCodeSlots();
          } else if (e.key === 'Escape') {
            modal.classList.add('hidden');
          }
        });

        // 「みんなの回答」＆閲覧バナー
        document.getElementById('v16-ev-close')?.addEventListener('click', () => {
          document.getElementById('v16-everyone-modal')?.classList.add('hidden');
        });
        document.getElementById('v16-ev-refresh')?.addEventListener('click', () => v16OpenEveryoneModal());
        document.getElementById('v16-everyone-modal')?.addEventListener('click', (e) => {
          if (e.target.id === 'v16-everyone-modal') e.target.classList.add('hidden');
        });
        document.getElementById('v16-btn-exit-inspect')?.addEventListener('click', () => v16ExitInspectMode(true));

        // 外側クリックで履歴メニューを閉じる
        document.addEventListener('click', (e) => {
          const hMenu = document.getElementById('v16-tab-history-menu');
          if (hMenu && !hMenu.classList.contains('hidden')) {
            if (!e.target.closest('#v16-tab-history-menu') && !e.target.closest('.v13-tab-history-btn')) {
              hMenu.classList.add('hidden');
            }
          }
        });

        // 4. 展開式右ドック＆プレゼンス制御（capture相で旧v14の簡易ハンドラに優先）
        const rightDock = document.getElementById('v14-right-dock');
        if (rightDock) {
          rightDock.addEventListener('click', (e) => {
            const btn = e.target.closest('button');
            if (!btn) return;
            const id = btn.id;

            if (id === 'v14-dock-toggle') {
              e.preventDefault(); e.stopImmediatePropagation();
              if (rightDock.classList.contains('is-collapsed')) {
                v16SetDockExpanded(false);
              } else {
                v16SetDockExpanded(!rightDock.classList.contains('is-expanded'));
              }
              return;
            }
            if (id === 'v14-dock-count') {
              e.preventDefault(); e.stopImmediatePropagation();
              v16SetDockExpanded(true);
              return;
            }
            if (id === 'v16-dock-collapse-btn') {
              e.preventDefault(); e.stopImmediatePropagation();
              v16SetDockExpanded(false);
              return;
            }
            if (id === 'v16-dock-tools-btn') {
              e.preventDefault(); e.stopImmediatePropagation();
              if (typeof v14ToggleDockFlyout === 'function') v14ToggleDockFlyout();
              return;
            }
            if (id === 'v14-dock-ok' || id === 'v16-dock-ok-exp') {
              e.preventDefault(); e.stopImmediatePropagation();
              V16.myPresenceStatus = V16.myPresenceStatus === 'ok' ? '' : 'ok';
              const activeNote = typeof getActiveEditorNote === 'function' ? getActiveEditorNote() : null;
              if (activeNote && !V16.inspectingStudentUid) activeNote.myStatus = V16.myPresenceStatus;
              v16SyncStatusButtonsUI();
              v16WriteMyPresence(true);
              v16RenderDockParticipants();
              return;
            }
            if (id === 'v14-dock-help' || id === 'v16-dock-help-exp') {
              e.preventDefault(); e.stopImmediatePropagation();
              V16.myPresenceStatus = V16.myPresenceStatus === 'help' ? '' : 'help';
              const activeNote = typeof getActiveEditorNote === 'function' ? getActiveEditorNote() : null;
              if (activeNote && !V16.inspectingStudentUid) activeNote.myStatus = V16.myPresenceStatus;
              v16SyncStatusButtonsUI();
              v16WriteMyPresence(true);
              v16RenderDockParticipants();
              return;
            }
            if (id === 'v16-dock-personal-btn') {
              e.preventDefault(); e.stopImmediatePropagation();
              v16ExitInspectMode(true);
              return;
            }
            if (id === 'v14-dock-everyone' || id === 'v16-dock-everyone-exp') {
              e.preventDefault(); e.stopImmediatePropagation();
              v16OpenEveryoneModal();
              return;
            }
            if (id === 'v14-dock-sync' || id === 'v16-dock-sync-exp') {
              e.preventDefault(); e.stopImmediatePropagation();
              const activeNote = typeof getActiveEditorNote === 'function' ? getActiveEditorNote() : null;
              if (V16.activeBoxCtx && activeNote && V15.user) {
                v16PushBoxNoteFull(V16.activeBoxCtx, activeNote).then(() => v16PullBoxNotes(V16.activeBoxCtx.meta)).catch(() => {});
              } else if (V15.user && typeof v15FullSync === 'function') {
                v15FullSync(true);
              } else {
                saveState();
              }
              return;
            }
          }, true);
        }

        // 5. 閲覧モード（生徒個別ページ読み取り専用）時のキャンバス編集ブロック
        const paperStage = document.getElementById('editor-paper-stage');
        paperStage?.addEventListener('pointerdown', (e) => {
          if (V16.inspectingStudentUid) {
            e.preventDefault();
            e.stopImmediatePropagation();
          }
        }, true);

        // 6. エディタ開閉・saveState・ノート削除フック
        if (typeof openStep3NoteEditor === 'function') {
          const _v16o_openEd = openStep3NoteEditor;
          openStep3NoteEditor = function () {
            const r = _v16o_openEd.apply(this, arguments);
            const activeNote = typeof getActiveEditorNote === 'function' ? getActiveEditorNote() : null;
            v16OnEditorOpen(activeNote);
            return r;
          };
        }
        if (typeof closeStep3NoteEditor === 'function') {
          const _v16o_closeEd = closeStep3NoteEditor;
          closeStep3NoteEditor = function () {
            v16OnEditorClose();
            return _v16o_closeEd.apply(this, arguments);
          };
        }

        const _v16o_saveState = saveState;
        saveState = function () {
          if (V16.inspectingStudentUid && !V16.applyingRemote) {
            return true;
          }
          const r = _v16o_saveState.apply(this, arguments);
          if (V15.user && !V15.applyingRemote && !V16.applyingRemote && AppState.currentView === 'editor') {
            const activeNote = typeof getActiveEditorNote === 'function' ? getActiveEditorNote() : null;
            if (activeNote && (activeNote.boxKind === 'class' || activeNote.boxKind === 'shared')) {
              v16ScheduleActiveBoxSave(activeNote, activeNote.boxKind === 'shared' ? 350 : 650);
            }
          }
          return r;
        };

        if (typeof deleteSelectedNotes === 'function') {
          const _v16o_delNotes = deleteSelectedNotes;
          deleteSelectedNotes = function () {
            const selIds = [...(AppState.homeUi?.selectedNoteIds || [])];
            const victims = selIds.map((id) => (AppState.notes || []).find((n) => n.id === id)).filter(Boolean);
            const blocked = victims.some((n) => {
              const c = v16ResolveNoteCtx(n);
              return c?.kind === 'class' && c.role !== 'teacher';
            });
            if (blocked) {
              v14ShowLiquidGlassAlert('削除できません', 'クラスで配布されたノートは先生のみ削除できます。');
              return;
            }
            const r = _v16o_delNotes.apply(this, arguments);
            if (V15.user && V15.db && V15.fsMod) {
              const { doc, setDoc } = V15.fsMod;
              victims.forEach((n) => {
                const ctx = v16ResolveNoteCtx(n);
                if (!ctx) return;
                const colRoot = ctx.kind === 'class' ? 'classes' : 'sharedBoxes';
                setDoc(doc(V15.db, colRoot, ctx.boxId, 'notes', n.id), { deleted: true, updatedMs: Date.now() }, { merge: true }).catch(() => {});
              });
            }
            return r;
          };
        }

        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') {
            v16WriteMyPresence(false);
          } else if (AppState.currentView === 'editor' && V16.activeBoxCtx) {
            v16WriteMyPresence(true);
          }
        });

        window.V16Collab = {
          syncAll: () => window.v16SyncAllBoxes(true),
          runTopbarSync: () => window.v16RunTopbarSync(),
          openCreateBox: (m) => window.v16OpenCreateBoxModal(m),
          openCodeModal: () => window.v16OpenCodeModal(),
          exitInspect: () => v16ExitInspectMode(true),
        };
      } catch (err) {
        console.error('[v16] init failed', err);
      }
    }

    /* =========================================================================
       v15.1.0: AmiMoji ClassRoom 再現度向上＆総合アップグレード
       ========================================================================= */
    window.AMIMOJI_APP_VERSION = '15.1.0';

    const V151 = {
      prevTool: 'view',
      textPromptDismissed: false,
      lastPaperKey: null,
      sel: {
        textIds: [],
        imageIds: [],
        clipboard: null,
        savedItems: [],
        groupSeq: 1,
      },
      selOp: null,
      selSubMode: null,
      textClipboard: null,
      textSubState: { tab: null, path: 'root' },
      userDict: [],
      qrDataUrl: '',
      nnTab: 'paper',
      nnEditMode: false,
    };

    try {
      const savedV151 = JSON.parse(localStorage.getItem('amimoji_v151_extras') || '{}');
      if (Array.isArray(savedV151.savedItems)) V151.sel.savedItems = savedV151.savedItems;
      if (Array.isArray(savedV151.userDict)) V151.userDict = savedV151.userDict;
    } catch (_) {}

    function v151SaveExtras() {
      try {
        localStorage.setItem('amimoji_v151_extras', JSON.stringify({
          savedItems: V151.sel.savedItems.slice(0, 20),
          userDict: V151.userDict.slice(0, 40),
        }));
      } catch (_) {}
    }

    function v151Esc(s) {
      return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function v151CenterPaperInViewport() {
      const vp = document.getElementById('editor-viewport');
      const stage = document.getElementById('editor-paper-stage');
      if (!vp || !stage || AppState.currentView !== 'editor') return;
      const cx = stage.offsetLeft + stage.offsetWidth / 2;
      const cy = stage.offsetTop + stage.offsetHeight / 2;
      vp.scrollLeft = Math.max(0, Math.round(cx - vp.clientWidth / 2));
      vp.scrollTop = Math.max(0, Math.round(cy - vp.clientHeight / 2));
    }

    function v151SyncTextTapPrompt() {
      const el = document.getElementById('v151-text-tap-prompt');
      if (!el) return;
      const inPres = document.body.classList.contains('v151-presentation-mode');
      const show = !inPres &&
        AppState.currentView === 'editor' &&
        AppState.editorUi?.activeTool === 'text' &&
        !Step5State?.selectedTextId &&
        !V151.textPromptDismissed;
      el.classList.toggle('hidden', !show);
    }

    function v151HasAnySelection() {
      return (
        (Step4State?.selectedStrokeIds?.length || 0) > 0 ||
        V151.sel.textIds.length > 0 ||
        V151.sel.imageIds.length > 0
      );
    }

    function v151ClearAllSelection() {
      if (Step4State) Step4State.selectedStrokeIds = [];
      V151.sel.textIds = [];
      V151.sel.imageIds = [];
      V151.selOp = null;
      V151.selSubMode = null;
      document.getElementById('v151-select-callout')?.classList.add('hidden');
      document.getElementById('v151-select-submenu')?.classList.add('hidden');
    }

    function v151GetSelectionBounds(page) {
      if (!page) return null;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      let count = 0;
      const strokeSet = new Set(Step4State?.selectedStrokeIds || []);
      const textSet = new Set(V151.sel.textIds);
      const imgSet = new Set(V151.sel.imageIds);

      (page.strokes || []).forEach((s) => {
        if (!strokeSet.has(s.id)) return;
        const pad = (s.width || 2) / 2 + 2;
        (s.points || []).forEach((p) => {
          count++;
          if (p.x - pad < minX) minX = p.x - pad;
          if (p.y - pad < minY) minY = p.y - pad;
          if (p.x + pad > maxX) maxX = p.x + pad;
          if (p.y + pad > maxY) maxY = p.y + pad;
        });
      });

      (page.texts || []).forEach((t) => {
        if (!textSet.has(t.id)) return;
        count++;
        const x = t.x || 40;
        const y = t.y || 40;
        const w = t.width || 220;
        const h = t.height || 84;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x + w > maxX) maxX = x + w;
        if (y + h > maxY) maxY = y + h;
      });

      (page.images || []).forEach((im) => {
        if (!imgSet.has(im.id)) return;
        count++;
        const x = im.x ?? 40;
        const y = im.y ?? 40;
        const w = im.width ?? 200;
        const h = im.height ?? 150;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x + w > maxX) maxX = x + w;
        if (y + h > maxY) maxY = y + h;
      });

      if (!count || !Number.isFinite(minX)) return null;
      const bw = Math.max(24, maxX - minX);
      const bh = Math.max(24, maxY - minY);
      return { minX, minY, maxX: minX + bw, maxY: minY + bh, width: bw, height: bh };
    }

    function v151PositionCalloutAboveRect(calloutEl, targetRect, gap = 14) {
      if (!calloutEl || !targetRect) return;
      calloutEl.classList.remove('hidden');
      const cw = calloutEl.offsetWidth || 320;
      const ch = calloutEl.offsetHeight || 46;
      const margin = 10;
      const left = Math.max(margin, Math.min(window.innerWidth - cw - margin, targetRect.left + targetRect.width / 2 - cw / 2));
      let top = targetRect.top - ch - gap;
      const caret = calloutEl.querySelector('.v151-callout-caret');
      if (top < 56) {
        top = Math.min(window.innerHeight - ch - margin, targetRect.bottom + gap);
        if (caret) caret.style.display = 'none';
      } else if (caret) {
        caret.style.display = '';
      }
      calloutEl.style.left = `${Math.round(left)}px`;
      calloutEl.style.top = `${Math.round(top)}px`;
    }

    window.v151PositionSelectCallout = function () {
      const callout = document.getElementById('v151-select-callout');
      if (!callout) return;
      if (
        AppState.currentView !== 'editor' ||
        AppState.editorUi?.activeTool !== 'select' ||
        document.body.classList.contains('v151-presentation-mode') ||
        !v151HasAnySelection()
      ) {
        callout.classList.add('hidden');
        document.getElementById('v151-select-submenu')?.classList.add('hidden');
        return;
      }
      const box = document.querySelector('#editor-objects-layer .v151-sel-box');
      if (!box) { callout.classList.add('hidden'); return; }
      v151PositionCalloutAboveRect(callout, box.getBoundingClientRect(), 16);
    };

    window.v151SyncTextCallout = function () {
      const callout = document.getElementById('v151-text-callout');
      if (!callout) return;
      v151SyncTextTapPrompt();
      const tId = Step5State?.selectedTextId;
      if (
        AppState.currentView !== 'editor' ||
        AppState.editorUi?.activeTool !== 'text' ||
        document.body.classList.contains('v151-presentation-mode') ||
        !tId
      ) {
        callout.classList.add('hidden');
        document.getElementById('v151-text-submenu')?.classList.add('hidden');
        return;
      }
      const boxEl = document.querySelector(`[data-step5-textbox="${CSS.escape(tId)}"]`);
      if (!boxEl) { callout.classList.add('hidden'); return; }
      v151PositionCalloutAboveRect(callout, boxEl.getBoundingClientRect(), 16);
    };

    window.v151RescaleObjectsLayerDom = function (zoom) {
      const layer = document.getElementById('editor-objects-layer');
      const page = v4SafeActivePage?.() || getActiveEditorPage?.();
      if (!layer || !page) return;
      const z = zoom || AppState.editorUi?.zoom || 1.0;

      (page.texts || []).forEach((t) => {
        const box = layer.querySelector(`[data-step5-textbox="${CSS.escape(t.id)}"]`);
        if (!box) return;
        const ed = box.querySelector('.step5-textbox-editor');
        if (ed && typeof applyDomStylesToTextBox === 'function') {
          applyDomStylesToTextBox(box, ed, t);
        } else {
          box.style.left = `${(t.x || 40) * z}px`;
          box.style.top = `${(t.y || 40) * z}px`;
          box.style.width = `${(t.width || 220) * z}px`;
          box.style.height = `${(t.height || 84) * z}px`;
        }
      });

      (page.images || []).forEach((im) => {
        const fr = layer.querySelector(`[data-step5-image-id="${CSS.escape(im.id)}"]`);
        if (!fr) return;
        fr.style.left = `${(im.x ?? 40) * z}px`;
        fr.style.top = `${(im.y ?? 40) * z}px`;
        fr.style.width = `${(im.width ?? 200) * z}px`;
        fr.style.height = `${(im.height ?? 150) * z}px`;
      });

      (page.audios || []).forEach((au) => {
        const ch = layer.querySelector(`[data-step5-audio-id="${CSS.escape(au.id)}"]`);
        if (!ch) return;
        ch.style.left = `${(au.x || 48) * z}px`;
        ch.style.top = `${(au.y || 48) * z}px`;
      });

      window.v151RenderSelectionOverlayUI?.();
    };

    function v151TransformSelectionItems(fn) {
      const page = getActiveEditorPage();
      if (!page) return;
      const sSet = new Set(Step4State?.selectedStrokeIds || []);
      const tSet = new Set(V151.sel.textIds);
      const iSet = new Set(V151.sel.imageIds);
      (page.strokes || []).forEach((s) => { if (sSet.has(s.id)) fn('stroke', s); });
      (page.texts || []).forEach((t) => { if (tSet.has(t.id)) fn('text', t); });
      (page.images || []).forEach((im) => { if (iSet.has(im.id)) fn('image', im); });
    }

    function v151RotateSelectionBy(deg) {
      const page = getActiveEditorPage();
      const b = v151GetSelectionBounds(page);
      if (!page || !b) return;
      pushEditorUndoSnapshot();
      const rad = (deg * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      const rotPt = (x, y) => ({
        x: cx + (x - cx) * cos - (y - cy) * sin,
        y: cy + (x - cx) * sin + (y - cy) * cos,
      });
      v151TransformSelectionItems((kind, obj) => {
        if (kind === 'stroke') {
          obj.points = (obj.points || []).map((p) => {
            const np = rotPt(p.x, p.y);
            return { ...p, x: np.x, y: np.y };
          });
        } else {
          const ox = (obj.x ?? 40) + (obj.width ?? 200) / 2;
          const oy = (obj.y ?? 40) + (obj.height ?? 100) / 2;
          const nc = rotPt(ox, oy);
          obj.x = nc.x - (obj.width ?? 200) / 2;
          obj.y = nc.y - (obj.height ?? 100) / 2;
          obj.rotation = ((obj.rotation || 0) + deg) % 360;
        }
      });
      const note = getActiveEditorNote();
      if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
    }

    function v151StartUnifiedTransform(e, mode, dir = '') {
      const page = getActiveEditorPage();
      const b = v151GetSelectionBounds(page);
      if (!page || !b) return;
      e.preventDefault();
      e.stopPropagation();

      const snapStrokes = new Map();
      const snapTexts = new Map();
      const snapImages = new Map();
      v151TransformSelectionItems((kind, obj) => {
        if (kind === 'stroke') snapStrokes.set(obj.id, { points: deepClone(obj.points || []), width: obj.width || 2 });
        if (kind === 'text') snapTexts.set(obj.id, { x: obj.x || 40, y: obj.y || 40, w: obj.width || 220, h: obj.height || 84, fontSize: obj.fontSize || 16 });
        if (kind === 'image') snapImages.set(obj.id, { x: obj.x ?? 40, y: obj.y ?? 40, w: obj.width ?? 200, h: obj.height ?? 150 });
      });

      V151.selOp = {
        mode,
        dir,
        startX: e.clientX,
        startY: e.clientY,
        origBounds: { ...b },
        snapStrokes,
        snapTexts,
        snapImages,
        preSnapshot: deepClone(page),
        didChange: false,
      };
    }

    window.v151RenderSelectionOverlayUI = function () {
      const layer = document.getElementById('editor-objects-layer');
      if (!layer) return;
      layer.querySelectorAll('.v151-sel-box').forEach((n) => n.remove());

      const page = getActiveEditorPage?.();
      if (
        !page ||
        AppState.currentView !== 'editor' ||
        AppState.editorUi?.activeTool !== 'select' ||
        !v151HasAnySelection()
      ) {
        document.getElementById('v151-select-callout')?.classList.add('hidden');
        document.getElementById('v151-select-submenu')?.classList.add('hidden');
        return;
      }

      const b = v151GetSelectionBounds(page);
      if (!b) return;
      const zoom = AppState.editorUi?.zoom || 1.0;
      const box = document.createElement('div');
      box.className = 'v151-sel-box';
      box.style.left = `${b.minX * zoom}px`;
      box.style.top = `${b.minY * zoom}px`;
      box.style.width = `${b.width * zoom}px`;
      box.style.height = `${b.height * zoom}px`;

      box.addEventListener('pointerdown', (e) => {
        if (e.target !== box) return;
        v151StartUnifiedTransform(e, 'move');
      });

      const dotPos = [
        { dir: 'nw', l: '0%', t: '0%' },
        { dir: 'n',  l: '50%', t: '0%' },
        { dir: 'ne', l: '100%', t: '0%' },
        { dir: 'e',  l: '100%', t: '50%' },
        { dir: 'se', l: '100%', t: '100%' },
        { dir: 's',  l: '50%', t: '100%' },
        { dir: 'sw', l: '0%', t: '100%' },
        { dir: 'w',  l: '0%', t: '50%' },
      ];
      dotPos.forEach((d) => {
        const dot = document.createElement('div');
        dot.className = 'v151-sel-dot';
        dot.dataset.dir = d.dir;
        dot.style.left = d.l;
        dot.style.top = d.t;
        dot.addEventListener('pointerdown', (e) => v151StartUnifiedTransform(e, 'resize', d.dir));
        box.appendChild(dot);
      });

      // 等比拡大縮小 ◎ ハンドル（左上内／右下内）
      [
        { dir: 'prop-nw', l: '14px', t: '14px' },
        { dir: 'prop-se', l: 'calc(100% - 14px)', t: 'calc(100% - 14px)' },
      ].forEach((p) => {
        const bEl = document.createElement('div');
        bEl.className = 'v151-sel-bullseye';
        bEl.title = 'ドラッグして縦横比を保って拡大縮小';
        bEl.style.left = p.l;
        bEl.style.top = p.t;
        bEl.addEventListener('pointerdown', (e) => v151StartUnifiedTransform(e, 'prop', p.dir));
        box.appendChild(bEl);
      });

      // 回転ボタン（左右の赤い曲線矢印、IMG_5684/5685 準拠）
      [
        { deg: -90, style: 'left:-26px;top:30%;', icon: 'rotate_left', title: '左へ90°回転' },
        { deg: -15, style: 'left:-26px;top:70%;', icon: 'undo', title: '左へ15°回転' },
        { deg: 90,  style: 'right:-26px;top:30%;', icon: 'rotate_right', title: '右へ90°回転' },
        { deg: 15,  style: 'right:-26px;top:70%;', icon: 'redo', title: '右へ15°回転' },
      ].forEach((r) => {
        const rb = document.createElement('button');
        rb.type = 'button';
        rb.className = 'v151-sel-rot-btn';
        rb.style.cssText = r.style;
        rb.title = r.title;
        rb.innerHTML = `<span class="material-symbols-rounded" style="font-size:18px;">${r.icon}</span>`;
        rb.addEventListener('pointerdown', (e) => e.stopPropagation());
        rb.addEventListener('click', (e) => {
          e.stopPropagation();
          v151RotateSelectionBy(r.deg);
        });
        box.appendChild(rb);
      });

      layer.appendChild(box);
      requestAnimationFrame(() => window.v151PositionSelectCallout());
    };

    function v151CopySelection() {
      const page = getActiveEditorPage();
      const b = v151GetSelectionBounds(page);
      if (!page || !b) return false;
      const strokes = [];
      const texts = [];
      const images = [];
      v151TransformSelectionItems((kind, obj) => {
        if (kind === 'stroke') strokes.push(deepClone(obj));
        if (kind === 'text') texts.push(deepClone(obj));
        if (kind === 'image') images.push(deepClone(obj));
      });
      V151.sel.clipboard = { strokes, texts, images, bounds: { ...b } };
      return true;
    }

    function v151DeleteSelection() {
      const page = getActiveEditorPage();
      const note = getActiveEditorNote();
      if (!page || !v151HasAnySelection()) return;
      pushEditorUndoSnapshot();
      const sSet = new Set(Step4State?.selectedStrokeIds || []);
      const tSet = new Set(V151.sel.textIds);
      const iSet = new Set(V151.sel.imageIds);
      page.strokes = (page.strokes || []).filter((s) => !sSet.has(s.id));
      page.texts = (page.texts || []).filter((t) => !tSet.has(t.id));
      page.images = (page.images || []).filter((im) => !iSet.has(im.id));
      v151ClearAllSelection();
      if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
      renderStep4Subbar();
    }

    function v151PasteSelection(customClip = null) {
      const clip = customClip || V151.sel.clipboard;
      const page = getActiveEditorPage();
      const note = getActiveEditorNote();
      if (!page || !clip) return;
      pushEditorUndoSnapshot();
      const off = 22;
      const newS = [];
      const newT = [];
      const newI = [];
      (clip.strokes || []).forEach((src) => {
        const c = deepClone(src);
        c.id = generateId('stroke');
        c.points = (c.points || []).map((p) => ({ ...p, x: p.x + off, y: p.y + off }));
        page.strokes.push(c);
        newS.push(c.id);
      });
      (clip.texts || []).forEach((src) => {
        const c = deepClone(src);
        c.id = generateId('txt');
        c.x = (c.x || 40) + off;
        c.y = (c.y || 40) + off;
        page.texts.push(c);
        newT.push(c.id);
      });
      (clip.images || []).forEach((src) => {
        const c = deepClone(src);
        c.id = generateId('img');
        c.x = (c.x ?? 40) + off;
        c.y = (c.y ?? 40) + off;
        page.images.push(c);
        newI.push(c.id);
      });
      if (Step4State) Step4State.selectedStrokeIds = newS;
      V151.sel.textIds = newT;
      V151.sel.imageIds = newI;
      if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
      renderStep4Subbar();
    }

    function v151GetItemBBox(kind, obj) {
      if (kind === 'stroke') {
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        (obj.points || []).forEach((p) => {
          if (p.x < minX) minX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.x > maxX) maxX = p.x;
          if (p.y > maxY) maxY = p.y;
        });
        return { kind, obj, minX, minY, maxX: Math.max(minX + 4, maxX), maxY: Math.max(minY + 4, maxY) };
      }
      const x = obj.x ?? 40;
      const y = obj.y ?? 40;
      const w = obj.width ?? (kind === 'image' ? 200 : 220);
      const h = obj.height ?? (kind === 'image' ? 150 : 84);
      return { kind, obj, minX: x, minY: y, maxX: x + w, maxY: y + h };
    }

    function v151ShiftItem(it, dx, dy) {
      if (it.kind === 'stroke') {
        it.obj.points = (it.obj.points || []).map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
      } else {
        it.obj.x = (it.obj.x ?? 40) + dx;
        it.obj.y = (it.obj.y ?? 40) + dy;
      }
    }

    function v151AlignSelection(dir) {
      const page = getActiveEditorPage();
      if (!page) return;
      const items = [];
      v151TransformSelectionItems((k, o) => items.push(v151GetItemBBox(k, o)));
      if (!items.length) return;

      pushEditorUndoSnapshot();
      const { width: pageW, height: pageH } = getPageLogicalSize(page);
      const b = v151GetSelectionBounds(page);
      const ref = items.length === 1
        ? { minX: 16, minY: 16, maxX: pageW - 16, maxY: pageH - 16 }
        : { minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY };
      const refCx = (ref.minX + ref.maxX) / 2;
      const refCy = (ref.minY + ref.maxY) / 2;

      if (dir === 'left') items.forEach((it) => v151ShiftItem(it, ref.minX - it.minX, 0));
      else if (dir === 'right') items.forEach((it) => v151ShiftItem(it, ref.maxX - it.maxX, 0));
      else if (dir === 'center-h') items.forEach((it) => v151ShiftItem(it, refCx - (it.minX + it.maxX) / 2, 0));
      else if (dir === 'top') items.forEach((it) => v151ShiftItem(it, 0, ref.minY - it.minY));
      else if (dir === 'bottom') items.forEach((it) => v151ShiftItem(it, 0, ref.maxY - it.maxY));
      else if (dir === 'center-v') items.forEach((it) => v151ShiftItem(it, 0, refCy - (it.minY + it.maxY) / 2));
      else if (dir === 'dist-h' && items.length >= 2) {
        const sorted = [...items].sort((a, z) => (a.minX + a.maxX) - (z.minX + z.maxX));
        const totalW = sorted.reduce((acc, it) => acc + (it.maxX - it.minX), 0);
        const span = Math.max(totalW, ref.maxX - ref.minX);
        const gap = sorted.length > 1 ? (span - totalW) / (sorted.length - 1) : 0;
        let curX = ref.minX;
        sorted.forEach((it) => {
          const dx = curX - it.minX;
          const dy = refCy - (it.minY + it.maxY) / 2;
          v151ShiftItem(it, dx, dy);
          curX += (it.maxX - it.minX) + gap;
        });
      } else if (dir === 'dist-v' && items.length >= 2) {
        const sorted = [...items].sort((a, z) => (a.minY + a.maxY) - (z.minY + z.maxY));
        const totalH = sorted.reduce((acc, it) => acc + (it.maxY - it.minY), 0);
        const span = Math.max(totalH, ref.maxY - ref.minY);
        const gap = sorted.length > 1 ? (span - totalH) / (sorted.length - 1) : 0;
        let curY = ref.minY;
        sorted.forEach((it) => {
          const dx = refCx - (it.minX + it.maxX) / 2;
          const dy = curY - it.minY;
          v151ShiftItem(it, dx, dy);
          curY += (it.maxY - it.minY) + gap;
        });
      }

      const note = getActiveEditorNote();
      if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
    }

    function v151OpenSelectSubmenu(mode, anchorBtn) {
      const sub = document.getElementById('v151-select-submenu');
      if (!sub) return;
      const r = anchorBtn?.getBoundingClientRect() || document.getElementById('v151-select-callout')?.getBoundingClientRect();
      V151.selSubMode = mode;

      const renderAlignList = () => {
        sub.innerHTML = `
          <div class="v151-dark-sub-head"><span>整列</span><span></span></div>
          <div class="v151-dark-sub-list">
            ${[
              ['left', '左寄せ', 'align_horizontal_left'],
              ['right', '右寄せ', 'align_horizontal_right'],
              ['center-h', '左右中央揃え', 'align_horizontal_center'],
              ['top', '上寄せ', 'align_vertical_top'],
              ['bottom', '下寄せ', 'align_vertical_bottom'],
              ['center-v', '上下中央揃え', 'align_vertical_center'],
              ['dist-h', '左右に整列', 'horizontal_distribute'],
              ['dist-v', '上下に整列', 'vertical_distribute'],
            ].map(([id, lbl, ic]) => `
              <button type="button" class="v151-dark-item" data-align-act="${id}">
                <span class="flex items-center gap-2"><span class="material-symbols-rounded" style="font-size:17px;">${ic}</span>${lbl}</span>
              </button>
            `).join('')}
          </div>`;
        sub.querySelectorAll('[data-align-act]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            v151AlignSelection(b.dataset.alignAct);
            sub.classList.add('hidden');
          });
        });
      };

      const renderStyleList = () => {
        const colors = ['#1C1B1F', '#D32F2F', '#1976D2', '#2E7D32', '#ED6C02', '#7B1FA2', '#E91E63'];
        sub.innerHTML = `
          <div class="v151-dark-sub-head">
            <button type="button" class="v151-dark-sub-back" id="v151-sel-style-back"><span class="material-symbols-rounded">chevron_left</span></button>
            <span>スタイルの変更</span>
            <span class="w-7"></span>
          </div>
          <div class="p-3 space-y-3">
            <div class="text-xs opacity-75">色を変更</div>
            <div class="flex flex-wrap gap-2">
              ${colors.map((hex) => `<button type="button" data-sel-color="${hex}" style="width:26px;height:26px;border-radius:50%;border:2px solid rgba(255,255,255,0.45);background:${hex};cursor:pointer;"></button>`).join('')}
            </div>
            <div class="text-xs opacity-75 pt-1">線の太さ（手書き）</div>
            <div class="grid grid-cols-4 gap-1.5">
              ${[['細', 2], ['中', 4], ['太', 7], ['極太', 12]].map(([lbl, w]) => `
                <button type="button" data-sel-width="${w}" class="v151-callout-btn justify-center" style="border:1px solid #4A4A52;border-radius:5px;padding:6px 4px;">${lbl}</button>
              `).join('')}
            </div>
          </div>`;
        sub.querySelector('#v151-sel-style-back')?.addEventListener('click', (e) => { e.stopPropagation(); renderMoreList(); });
        sub.querySelectorAll('[data-sel-color]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const hex = b.dataset.selColor;
            pushEditorUndoSnapshot();
            v151TransformSelectionItems((k, obj) => {
              if (k === 'stroke' || k === 'text') obj.color = hex;
            });
            saveState();
            renderEditorCanvas();
          });
        });
        sub.querySelectorAll('[data-sel-width]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const w = Number(b.dataset.selWidth) || 3;
            pushEditorUndoSnapshot();
            v151TransformSelectionItems((k, obj) => {
              if (k === 'stroke') obj.width = w;
            });
            saveState();
            renderEditorCanvas();
          });
        });
      };

      const renderMoreList = () => {
        const items = [];
        v151TransformSelectionItems((k, o) => items.push({ k, o }));
        const hasGroup = items.length > 0 && items.every((x) => x.o.groupId && x.o.groupId === items[0].o.groupId);
        const savedHtml = V151.sel.savedItems.slice(0, 4).map((si, idx) => `
          <button type="button" class="v151-dark-item" data-stamp-saved="${idx}">
            <span class="text-xs">登録アイテム ${idx + 1} を挿入</span>
            <span class="v151-dark-val">${(si.strokes?.length || 0) + (si.texts?.length || 0) + (si.images?.length || 0)}要素</span>
          </button>`).join('');

        sub.innerHTML = `
          <div class="v151-dark-sub-head"><span>その他</span><span></span></div>
          <div class="v151-dark-sub-list">
            <button type="button" class="v151-dark-item" data-more-act="group"><span>${hasGroup ? 'グループ解除' : 'グループ化'}</span></button>
            <button type="button" class="v151-dark-item" data-more-act="style"><span>スタイルの変更</span><span class="material-symbols-rounded" style="font-size:17px;">chevron_right</span></button>
            <button type="button" class="v151-dark-item" data-more-act="flip-h"><span>左右を反転</span></button>
            <button type="button" class="v151-dark-item" data-more-act="flip-v"><span>上下を反転</span></button>
            <button type="button" class="v151-dark-item" data-more-act="front"><span>前面へ</span></button>
            <button type="button" class="v151-dark-item" data-more-act="back"><span>背面へ</span></button>
            <button type="button" class="v151-dark-item" data-more-act="register"><span>アイテムの登録</span></button>
            <button type="button" class="v151-dark-item" data-more-act="ocr"><span>後から変換</span></button>
            <button type="button" class="v151-dark-item" data-more-act="text-unit"><span>テキストユニット化</span></button>
            <button type="button" class="v151-dark-item" data-more-act="info"><span>発言情報の表示</span></button>
            ${savedHtml}
          </div>`;

        sub.querySelectorAll('[data-stamp-saved]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const si = V151.sel.savedItems[Number(b.dataset.stampSaved)];
            if (si) v151PasteSelection(si);
            sub.classList.add('hidden');
          });
        });

        sub.querySelectorAll('[data-more-act]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const act = b.dataset.moreAct;
            const page = getActiveEditorPage();
            const note = getActiveEditorNote();
            if (!page) return;
            if (act === 'style') { renderStyleList(); return; }
            if (act === 'group') {
              pushEditorUndoSnapshot();
              if (hasGroup) {
                v151TransformSelectionItems((_, obj) => { delete obj.groupId; });
              } else {
                const gid = `grp_${Date.now()}_${V151.sel.groupSeq++}`;
                v151TransformSelectionItems((_, obj) => { obj.groupId = gid; });
              }
              saveState();
              v14ShowLiquidGlassAlert?.(hasGroup ? 'グループ解除' : 'グループ化', hasGroup ? '選択要素のグループを解除しました。' : '選択中の要素をグループ化しました。');
            } else if (act === 'flip-h' || act === 'flip-v') {
              const bd = v151GetSelectionBounds(page);
              if (bd) {
                pushEditorUndoSnapshot();
                const cx = (bd.minX + bd.maxX) / 2;
                const cy = (bd.minY + bd.maxY) / 2;
                v151TransformSelectionItems((k, obj) => {
                  if (k === 'stroke') {
                    obj.points = (obj.points || []).map((p) => ({
                      ...p,
                      x: act === 'flip-h' ? (2 * cx - p.x) : p.x,
                      y: act === 'flip-v' ? (2 * cy - p.y) : p.y,
                    }));
                  } else {
                    const w = obj.width ?? 200;
                    const h = obj.height ?? 100;
                    if (act === 'flip-h') obj.x = 2 * cx - ((obj.x ?? 40) + w);
                    if (act === 'flip-v') obj.y = 2 * cy - ((obj.y ?? 40) + h);
                  }
                });
                saveState();
                renderEditorCanvas();
              }
            } else if (act === 'front' || act === 'back') {
              pushEditorUndoSnapshot();
              const reorder = (arr, idSet) => {
                const keep = arr.filter((x) => !idSet.has(x.id));
                const sel = arr.filter((x) => idSet.has(x.id));
                return act === 'front' ? [...keep, ...sel] : [...sel, ...keep];
              };
              page.strokes = reorder(page.strokes || [], new Set(Step4State?.selectedStrokeIds || []));
              page.texts = reorder(page.texts || [], new Set(V151.sel.textIds));
              page.images = reorder(page.images || [], new Set(V151.sel.imageIds));
              saveState();
              renderEditorCanvas();
            } else if (act === 'register') {
              v151CopySelection();
              if (V151.sel.clipboard) {
                V151.sel.savedItems.unshift(deepClone(V151.sel.clipboard));
                v151SaveExtras();
                v14ShowLiquidGlassAlert?.('アイテムを登録しました', '現在の選択内容を再利用可能アイテムとして登録しました。「その他」下部からいつでも挿入できます。');
              }
            } else if (act === 'ocr') {
              sub.classList.add('hidden');
              if (typeof openStep6OcrModal === 'function') openStep6OcrModal();
              return;
            } else if (act === 'text-unit') {
              const bd = v151GetSelectionBounds(page);
              if (bd) {
                pushEditorUndoSnapshot();
                const tIds = new Set(V151.sel.textIds);
                const selectedTexts = (page.texts || []).filter((t) => tIds.has(t.id));
                const combined = selectedTexts.length
                  ? selectedTexts.sort((a, z) => (a.y || 0) - (z.y || 0)).map((t) => t.content || '').join('\n')
                  : '手書き変換テキスト';
                page.texts = (page.texts || []).filter((t) => !tIds.has(t.id));
                const unit = {
                  id: generateId('txt'),
                  layerId: typeof v4ActiveLayerId === 'function' ? v4ActiveLayerId() : 'student',
                  x: Math.round(bd.minX),
                  y: Math.round(bd.minY),
                  width: Math.max(180, Math.round(bd.width)),
                  height: Math.max(64, Math.round(bd.height)),
                  content: combined,
                  fontFamily: Step5State?.defaultStyle?.fontFamily || 'UDデジタル教科書体 ProN',
                  fontSize: Step5State?.defaultStyle?.fontSize || 18,
                  color: '#1C1B1F',
                  boxStyle: 'bordered',
                };
                page.texts.push(unit);
                V151.sel.textIds = [unit.id];
                saveState();
                renderEditorCanvas();
              }
            } else if (act === 'info') {
              const author = note?.authorName || AppState.user?.displayName || 'ゲストユーザー';
              const sCnt = Step4State?.selectedStrokeIds?.length || 0;
              const tCnt = V151.sel.textIds.length;
              const iCnt = V151.sel.imageIds.length;
              v14ShowLiquidGlassAlert?.(
                '発言情報',
                `作成者：${author}\n更新日時：${note?.updatedAt || '—'}\n選択要素：手書き ${sCnt}本 / テキスト ${tCnt}件 / 画像 ${iCnt}件`
              );
            }
            sub.classList.add('hidden');
          });
        });
      };

      if (mode === 'align') renderAlignList();
      else renderMoreList();

      sub.classList.remove('hidden');
      if (r) {
        const left = Math.max(10, Math.min(window.innerWidth - (sub.offsetWidth || 300) - 10, r.left));
        const top = Math.min(window.innerHeight - (sub.offsetHeight || 280) - 16, r.bottom + 8);
        sub.style.left = `${Math.round(left)}px`;
        sub.style.top = `${Math.round(Math.max(56, top))}px`;
      }
    }

    function v151BuildQrDataUrl(text) {
      const cv = document.getElementById('v151-qr-canvas');
      if (!cv) return '';
      const ctx = cv.getContext('2d');
      const N = 25;
      const cell = Math.floor(cv.width / (N + 4));
      const pad = Math.floor((cv.width - cell * N) / 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, cv.width, cv.height);

      const grid = Array.from({ length: N }, () => Array(N).fill(null));
      const putFinder = (r0, c0) => {
        for (let r = -1; r <= 7; r++) {
          for (let c = -1; c <= 7; c++) {
            const rr = r0 + r;
            const cc = c0 + c;
            if (rr < 0 || cc < 0 || rr >= N || cc >= N) continue;
            const border = r === -1 || r === 7 || c === -1 || c === 7;
            const outer = r === 0 || r === 6 || c === 0 || c === 6;
            const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
            grid[rr][cc] = border ? 0 : (outer || inner ? 1 : 0);
          }
        }
      };
      putFinder(0, 0);
      putFinder(0, N - 7);
      putFinder(N - 7, 0);
      for (let i = 8; i < N - 8; i++) {
        grid[6][i] = i % 2 === 0 ? 1 : 0;
        grid[i][6] = i % 2 === 0 ? 1 : 0;
      }
      for (let r = 16; r <= 20; r++) {
        for (let c = 16; c <= 20; c++) {
          grid[r][c] = (r === 16 || r === 20 || c === 16 || c === 20 || (r === 18 && c === 18)) ? 1 : 0;
        }
      }
      const bytes = Array.from(new TextEncoder().encode(text || 'AmiMoji ClassRoom'));
      let h = 2166136261;
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          if (grid[r][c] !== null) continue;
          const b = bytes[(r * N + c) % bytes.length] || 0x5A;
          h = Math.imul(h ^ (b + r * 31 + c * 17), 16777619) >>> 0;
          grid[r][c] = ((h >> ((r + c) % 16)) & 1);
        }
      }
      ctx.fillStyle = '#111113';
      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          if (grid[r][c]) ctx.fillRect(pad + c * cell, pad + r * cell, cell, cell);
        }
      }
      return cv.toDataURL('image/png');
    }

    function v151OpenTextSubmenu(mode, anchorBtn) {
      const sub = document.getElementById('v151-text-submenu');
      const t = typeof getSelectedTextObj === 'function' ? getSelectedTextObj() : null;
      if (!sub || !t) return;
      const r = anchorBtn?.getBoundingClientRect() || document.getElementById('v151-text-callout')?.getBoundingClientRect();

      const applyTextChange = (mutator) => {
        pushEditorUndoSnapshot();
        mutator(t);
        const note = getActiveEditorNote();
        if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
        saveState();
        renderEditorCanvas();
        renderStep5Toolbars?.();
      };

      const renderDecoFonts = () => {
        const fonts = ['UDデジタル教科書体 ProN', 'ゴシック', '明朝', '丸ゴシック', '手書き風', '等幅', 'Sans-serif'];
        sub.innerHTML = `
          <div class="v151-dark-sub-head">
            <button type="button" class="v151-dark-sub-back" id="v151-txt-back"><span class="material-symbols-rounded">chevron_left</span></button>
            <span>フォント</span><span class="w-7"></span>
          </div>
          <div class="v151-dark-sub-list">
            ${fonts.map((f) => `
              <button type="button" class="v151-dark-item" data-txt-font="${v151Esc(f)}">
                <span>${v151Esc(f)}</span>
                ${(t.fontFamily || 'UDデジタル教科書体 ProN') === f ? '<span class="material-symbols-rounded" style="font-size:17px;color:#4EA4FF;">check</span>' : ''}
              </button>`).join('')}
          </div>`;
        sub.querySelector('#v151-txt-back')?.addEventListener('click', (e) => { e.stopPropagation(); renderDecoMain(); });
        sub.querySelectorAll('[data-txt-font]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            applyTextChange((x) => { x.fontFamily = b.dataset.txtFont; });
            renderDecoFonts();
          });
        });
      };

      const renderDecoSize = () => {
        const sizes = [12, 14, 16, 18, 22, 26, 32, 40, 48, 64];
        sub.innerHTML = `
          <div class="v151-dark-sub-head">
            <button type="button" class="v151-dark-sub-back" id="v151-txt-back"><span class="material-symbols-rounded">chevron_left</span></button>
            <span>サイズ (${t.fontSize || 16}pt)</span><span class="w-7"></span>
          </div>
          <div class="p-3 space-y-2">
            <div class="flex items-center justify-between gap-2 pb-1">
              <button type="button" id="v151-sz-minus" class="v151-callout-btn justify-center flex-1" style="border:1px solid #4A4A52;border-radius:6px;">－ 小さく</button>
              <button type="button" id="v151-sz-plus" class="v151-callout-btn justify-center flex-1" style="border:1px solid #4A4A52;border-radius:6px;">＋ 大きく</button>
            </div>
            <div class="grid grid-cols-5 gap-1.5">
              ${sizes.map((sz) => `
                <button type="button" data-txt-size="${sz}" class="v151-callout-btn justify-center ${Number(t.fontSize || 16) === sz ? 'is-active' : ''}" style="border:1px solid #444;border-radius:5px;padding:6px 2px;">${sz}</button>`).join('')}
            </div>
          </div>`;
        sub.querySelector('#v151-txt-back')?.addEventListener('click', (e) => { e.stopPropagation(); renderDecoMain(); });
        sub.querySelector('#v151-sz-minus')?.addEventListener('click', (e) => {
          e.stopPropagation();
          applyTextChange((x) => { x.fontSize = Math.max(10, (Number(x.fontSize) || 16) - 2); });
          renderDecoSize();
        });
        sub.querySelector('#v151-sz-plus')?.addEventListener('click', (e) => {
          e.stopPropagation();
          applyTextChange((x) => { x.fontSize = Math.min(96, (Number(x.fontSize) || 16) + 2); });
          renderDecoSize();
        });
        sub.querySelectorAll('[data-txt-size]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            applyTextChange((x) => { x.fontSize = Number(b.dataset.txtSize) || 16; });
            renderDecoSize();
          });
        });
      };

      const renderDecoColors = (prop) => {
        const list = prop === 'color'
          ? ['#1C1B1F', '#D32F2F', '#1976D2', '#2E7D32', '#ED6C02', '#7B1FA2', '#E91E63', '#00838F', '#5D4037', '#FFFFFF']
          : ['transparent', '#FFF59D', '#FFECB3', '#E3F2FD', '#E8F5E9', '#FCE4EC', '#F3E5F5', '#ECEFF1'];
        sub.innerHTML = `
          <div class="v151-dark-sub-head">
            <button type="button" class="v151-dark-sub-back" id="v151-txt-back"><span class="material-symbols-rounded">chevron_left</span></button>
            <span>${prop === 'color' ? '文字色' : '背景色'}</span><span class="w-7"></span>
          </div>
          <div class="p-3 grid grid-cols-5 gap-2.5 place-items-center">
            ${list.map((hex) => `
              <button type="button" data-txt-clr="${hex}" title="${hex}"
                style="width:32px;height:32px;border-radius:50%;border:2px solid ${(t[prop] || 'transparent') === hex ? '#4EA4FF' : 'rgba(255,255,255,0.4)'};background:${hex === 'transparent' ? 'linear-gradient(135deg,#fff 45%,#d32f2f 46%,#d32f2f 54%,#fff 55%)' : hex};cursor:pointer;"></button>
            `).join('')}
          </div>`;
        sub.querySelector('#v151-txt-back')?.addEventListener('click', (e) => { e.stopPropagation(); renderDecoMain(); });
        sub.querySelectorAll('[data-txt-clr]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            applyTextChange((x) => { x[prop] = b.dataset.txtClr; });
            renderDecoColors(prop);
          });
        });
      };

      const renderDecoMain = () => {
        const ck = (on) => `<span class="v151-dark-check-sq ${on ? 'is-on' : ''}">${on ? '<span class="material-symbols-rounded" style="font-size:15px;color:#fff;">check</span>' : ''}</span>`;
        sub.innerHTML = `
          <div class="v151-dark-sub-head"><span>文字飾り</span><span></span></div>
          <div class="v151-dark-sub-list">
            <button type="button" class="v151-dark-item" data-deco-nav="font">
              <span>フォント</span>
              <span class="v151-dark-val"><span>${v151Esc(t.fontFamily || 'UDデジタル教科書体 ProN')}</span><span class="material-symbols-rounded" style="font-size:17px;">chevron_right</span></span>
            </button>
            <button type="button" class="v151-dark-item" data-deco-nav="size">
              <span>サイズ</span>
              <span class="v151-dark-val"><span>${t.fontSize || 16}</span><span class="material-symbols-rounded" style="font-size:17px;">chevron_right</span></span>
            </button>
            <button type="button" class="v151-dark-item" data-deco-nav="color">
              <span>文字色</span>
              <span class="v151-dark-val"><span style="width:18px;height:18px;border-radius:3px;border:1px solid #888;background:${t.color || '#1C1B1F'};"></span><span class="material-symbols-rounded" style="font-size:17px;">chevron_right</span></span>
            </button>
            <button type="button" class="v151-dark-item" data-deco-nav="bg">
              <span>背景色</span>
              <span class="v151-dark-val"><span style="width:18px;height:18px;border-radius:3px;border:1px solid #888;background:${t.textBgColor && t.textBgColor !== 'transparent' ? t.textBgColor : '#333'};"></span><span class="material-symbols-rounded" style="font-size:17px;">chevron_right</span></span>
            </button>
            <button type="button" class="v151-dark-item" data-deco-toggle="bold"><span>太字</span>${ck(!!t.bold)}</button>
            <button type="button" class="v151-dark-item" data-deco-toggle="italic"><span>斜体</span>${ck(!!t.italic)}</button>
            <button type="button" class="v151-dark-item" data-deco-toggle="underline"><span>下線</span>${ck(!!t.underline)}</button>
            <button type="button" class="v151-dark-item" data-deco-toggle="strike"><span>取り消し線</span>${ck(!!t.strike)}</button>
          </div>`;
        sub.querySelectorAll('[data-deco-nav]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const n = b.dataset.decoNav;
            if (n === 'font') renderDecoFonts();
            else if (n === 'size') renderDecoSize();
            else if (n === 'color') renderDecoColors('color');
            else if (n === 'bg') renderDecoColors('textBgColor');
          });
        });
        sub.querySelectorAll('[data-deco-toggle]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const k = b.dataset.decoToggle;
            applyTextChange((x) => { x[k] = !x[k]; });
            renderDecoMain();
          });
        });
      };

      const renderAlignMenu = () => {
        sub.innerHTML = `
          <div class="v151-dark-sub-head"><span>文字の配置</span><span></span></div>
          <div class="v151-dark-sub-list">
            ${[
              ['left', '左揃え'],
              ['center', '中央揃え'],
              ['right', '右揃え'],
              ['horizontal-tb', '横書き'],
              ['vertical-rl', '縦書き'],
            ].map(([val, lbl]) => `
              <button type="button" class="v151-dark-item" data-txt-align="${val}">
                <span>${lbl}</span>
                ${(t.align === val || t.writingMode === val) ? '<span class="material-symbols-rounded" style="font-size:17px;color:#4EA4FF;">check</span>' : ''}
              </button>`).join('')}
          </div>`;
        sub.querySelectorAll('[data-txt-align]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const val = b.dataset.txtAlign;
            applyTextChange((x) => {
              if (val === 'horizontal-tb' || val === 'vertical-rl') x.writingMode = val;
              else x.align = val;
            });
            sub.classList.add('hidden');
          });
        });
      };

      const renderBulletMenu = () => {
        sub.innerHTML = `
          <div class="v151-dark-sub-head"><span>箇条書き</span><span></span></div>
          <div class="v151-dark-sub-list">
            ${[
              ['none', 'なし'],
              ['dot', '・ 黒丸'],
              ['num', '1. 番号付き'],
              ['check', '□ チェックボックス'],
            ].map(([val, lbl]) => `
              <button type="button" class="v151-dark-item" data-txt-bullet="${val}"><span>${lbl}</span></button>`).join('')}
          </div>`;
        sub.querySelectorAll('[data-txt-bullet]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const kind = b.dataset.txtBullet;
            applyTextChange((x) => {
              const lines = String(x.content || '').split('\n').map((l) => l.replace(/^([・□☑]\s*|\d+\.\s*)/, ''));
              if (kind === 'none') x.content = lines.join('\n');
              else if (kind === 'dot') x.content = lines.map((l) => `・ ${l}`).join('\n');
              else if (kind === 'num') x.content = lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
              else if (kind === 'check') x.content = lines.map((l) => `□ ${l}`).join('\n');
            });
            const ed = document.querySelector(`[data-step5-text-editor="${CSS.escape(t.id)}"]`);
            if (ed) ed.innerText = t.content;
            sub.classList.add('hidden');
          });
        });
      };

      const renderMoreMenu = () => {
        const dictHtml = V151.userDict.slice(0, 4).map((w) => `
          <button type="button" class="v151-dark-item" data-insert-dict="${v151Esc(w)}">
            <span class="text-xs opacity-90">登録単語を挿入: ${v151Esc(w)}</span>
          </button>`).join('');
        sub.innerHTML = `
          <div class="v151-dark-sub-head"><span>その他</span><span></span></div>
          <div class="v151-dark-sub-list">
            <button type="button" class="v151-dark-item" data-txt-more="convert"><span>後から変換</span></button>
            <button type="button" class="v151-dark-item" data-txt-more="reconvert"><span>再変換</span></button>
            <button type="button" class="v151-dark-item" data-txt-more="datetime"><span>日時を挿入</span></button>
            <button type="button" class="v151-dark-item" data-txt-more="divider"><span>行区切りを挿入</span></button>
            <button type="button" class="v151-dark-item" data-txt-more="register-word"><span>単語登録</span></button>
            <button type="button" class="v151-dark-item" data-txt-more="qr"><span>QR コードを表示</span></button>
            ${dictHtml}
          </div>`;
        sub.querySelectorAll('[data-insert-dict]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const word = b.dataset.insertDict;
            applyTextChange((x) => { x.content = (x.content || '') + word; });
            const ed = document.querySelector(`[data-step5-text-editor="${CSS.escape(t.id)}"]`);
            if (ed) ed.innerText = t.content;
            sub.classList.add('hidden');
          });
        });
        sub.querySelectorAll('[data-txt-more]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const act = b.dataset.txtMore;
            if (act === 'convert') {
              sub.classList.add('hidden');
              if (typeof openStep6OcrModal === 'function') openStep6OcrModal();
              return;
            }
            if (act === 'reconvert') {
              applyTextChange((x) => {
                const s = String(x.content || '');
                x.content = /[\u3041-\u3096]/.test(s)
                  ? s.replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
                  : s.replace(/[\u30A1-\u30F6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
              });
            } else if (act === 'datetime') {
              const ts = formatNowTimestamp(new Date()).updatedAt;
              applyTextChange((x) => { x.content = x.content ? `${x.content} ${ts}` : ts; });
            } else if (act === 'divider') {
              applyTextChange((x) => { x.content = x.content ? `${x.content}\n──────────\n` : '──────────\n'; });
            } else if (act === 'register-word') {
              const snippet = String(t.content || '').trim();
              if (snippet) {
                V151.userDict = [snippet, ...V151.userDict.filter((x) => x !== snippet)];
                v151SaveExtras();
                v14ShowLiquidGlassAlert?.('単語を登録しました', `「${snippet.slice(0, 32)}」を単語辞書へ登録しました。`);
              } else {
                v14ShowLiquidGlassAlert?.('単語登録', '登録する文字を入力してから「単語登録」を選択してください。');
              }
            } else if (act === 'qr') {
              sub.classList.add('hidden');
              const txt = (t.content || '').trim() || getActiveEditorNote()?.title || 'AmiMoji ClassRoom';
              V151.qrDataUrl = v151BuildQrDataUrl(txt);
              const qTxt = document.getElementById('v151-qr-text');
              if (qTxt) qTxt.textContent = txt;
              document.getElementById('v151-qr-modal')?.classList.remove('hidden');
              return;
            }
            const ed = document.querySelector(`[data-step5-text-editor="${CSS.escape(t.id)}"]`);
            if (ed) ed.innerText = t.content;
            sub.classList.add('hidden');
          });
        });
      };

      if (mode === 'deco') renderDecoMain();
      else if (mode === 'align') renderAlignMenu();
      else if (mode === 'bullet') renderBulletMenu();
      else renderMoreMenu();

      sub.classList.remove('hidden');
      if (r) {
        const left = Math.max(10, Math.min(window.innerWidth - (sub.offsetWidth || 300) - 10, r.left));
        const top = Math.min(window.innerHeight - (sub.offsetHeight || 280) - 16, r.bottom + 8);
        sub.style.left = `${Math.round(left)}px`;
        sub.style.top = `${Math.round(Math.max(56, top))}px`;
      }
    }

    function initV151Features() {
      try {
        // 1. 起動・ページ切替・全体表示時のみ用紙を中央配置（ズーム確定時は4隅固定のため中央に戻さない）
        const _v151o_renderEditorAll = renderEditorAll;
        renderEditorAll = function () {
          const noteId = AppState.editorUi?.activeNoteId || '';
          const pageIdx = AppState.editorUi?.activePageIndex || 0;
          const nextKey = `${noteId}:${pageIdx}`;
          const changed = AppState.currentView === 'editor' && nextKey !== V151.lastPaperKey;
          if (AppState.currentView === 'editor') V151.lastPaperKey = nextKey;
          const r = _v151o_renderEditorAll.apply(this, arguments);
          if (changed) requestAnimationFrame(v151CenterPaperInViewport);
          v151SyncTextTapPrompt();
          return r;
        };

        if (typeof closeStep3NoteEditor === 'function') {
          const _v151o_closeEd = closeStep3NoteEditor;
          closeStep3NoteEditor = function () {
            V151.lastPaperKey = null;
            document.body.classList.remove('v151-presentation-mode');
            document.getElementById('v151-fs-controls')?.classList.add('hidden');
            document.getElementById('v151-select-callout')?.classList.add('hidden');
            document.getElementById('v151-text-callout')?.classList.add('hidden');
            document.getElementById('v151-select-submenu')?.classList.add('hidden');
            document.getElementById('v151-text-submenu')?.classList.add('hidden');
            document.getElementById('v151-text-tap-prompt')?.classList.add('hidden');
            return _v151o_closeEd.apply(this, arguments);
          };
        }

        if (typeof fitEditorPaperToViewport === 'function') {
          const _v151o_fit = fitEditorPaperToViewport;
          fitEditorPaperToViewport = function () {
            const r = _v151o_fit.apply(this, arguments);
            requestAnimationFrame(v151CenterPaperInViewport);
            return r;
          };
        }

        // 2. 全画面プレゼンテーションモード（IMG_5679）
        const togglePresentation = (force) => {
          const next = typeof force === 'boolean' ? force : !document.body.classList.contains('v151-presentation-mode');
          document.body.classList.toggle('v151-presentation-mode', next);
          AppState.editorUi.isFullscreen = next;
          const fsCtrl = document.getElementById('v151-fs-controls');
          const fsLaser = document.getElementById('v151-fs-laser');
          const rightMenu = document.getElementById('editor-right-dropdown');
          if (rightMenu) { rightMenu.classList.add('hidden'); if (typeof EditorRuntime !== 'undefined') EditorRuntime.rightMenuOpen = false; }
          document.getElementById('v151-select-callout')?.classList.add('hidden');
          document.getElementById('v151-text-callout')?.classList.add('hidden');
          document.getElementById('v151-select-submenu')?.classList.add('hidden');
          document.getElementById('v151-text-submenu')?.classList.add('hidden');
          if (next) {
            V151.prevTool = AppState.editorUi.activeTool || 'view';
            if (typeof setEditorActiveTool === 'function') setEditorActiveTool('view');
            fsCtrl?.classList.remove('hidden');
            fsLaser?.setAttribute('aria-pressed', 'false');
          } else {
            fsCtrl?.classList.add('hidden');
            fsLaser?.setAttribute('aria-pressed', 'false');
            if (V151.prevTool && typeof setEditorActiveTool === 'function') setEditorActiveTool(V151.prevTool);
          }
          renderEditorToolbar?.();
          v151SyncTextTapPrompt();
          requestAnimationFrame(v151CenterPaperInViewport);
        };

        document.addEventListener('click', (e) => {
          if (e.target.closest?.('#btn-editor-fullscreen, [data-v14-slot="fullscreen"], [data-right-action="fullscreen"]')) {
            e.preventDefault();
            e.stopImmediatePropagation();
            togglePresentation();
          }
        }, true);
        document.getElementById('v151-fs-exit')?.addEventListener('click', () => togglePresentation(false));
        document.getElementById('v151-fs-laser')?.addEventListener('click', () => {
          const isLaser = AppState.editorUi.activeTool === 'pointer';
          if (typeof setEditorActiveTool === 'function') setEditorActiveTool(isLaser ? 'view' : 'pointer');
          document.getElementById('v151-fs-laser')?.setAttribute('aria-pressed', isLaser ? 'false' : 'true');
        });
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && document.body.classList.contains('v151-presentation-mode')) {
            e.preventDefault();
            togglePresentation(false);
          }
        }, true);

        // 3. 送る > OS共有シート（Web Share API）＆ メール送信
        document.getElementById('btn-send-native-share')?.addEventListener('click', async () => {
          const note = getActiveEditorNote();
          const page = getActiveEditorPage();
          if (!note || !page) return;
          document.getElementById('step6-send-modal')?.classList.add('hidden');
          showStep6WaitOverlay?.('共有シートを準備中...');
          try {
            const cv = await renderCompositePageToCanvas(page, 2.0);
            const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
            const pNo = (AppState.editorUi.activePageIndex || 0) + 1;
            const fileName = `${note.title || 'AmiMoji'}_p${pNo}.png`;
            hideStep6WaitOverlay?.();
            if (blob && typeof File !== 'undefined' && navigator.canShare && navigator.canShare({ files: [new File([blob], fileName, { type: 'image/png' })] })) {
              const f = new File([blob], fileName, { type: 'image/png' });
              await navigator.share({ files: [f], title: note.title, text: 'AmiMoji ClassRoom ノート' });
              return;
            }
            if (navigator.share) {
              await navigator.share({ title: note.title || 'AmiMoji ClassRoom', text: `${note.title}（${pNo}ページ目）` });
              return;
            }
            if (blob) {
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = fileName;
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
              v14ShowLiquidGlassAlert?.('共有（画像保存）', 'このブラウザではOS共有シートを直接起動できないため、PNG画像をダウンロード保存しました。');
            }
          } catch (err) {
            hideStep6WaitOverlay?.();
            if (err && err.name === 'AbortError') return;
            console.warn('[v151 share]', err);
          }
        });

        document.getElementById('btn-send-mail')?.addEventListener('click', () => {
          const note = getActiveEditorNote();
          const page = getActiveEditorPage();
          if (!note) return;
          document.getElementById('step6-send-modal')?.classList.add('hidden');
          const txtBody = (page?.texts || []).map((x) => x.content || '').filter(Boolean).join('\n\n');
          const subject = `[AmiMoji ClassRoom] ${note.title || 'ノート'}`;
          const body = `${note.title || 'ノート'}（${(AppState.editorUi.activePageIndex || 0) + 1} / ${(note.pages || []).length} ページ）\n\n${txtBody}`;
          const a = document.createElement('a');
          a.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
          document.body.appendChild(a);
          a.click();
          a.remove();
        });

        // 4. ツール切替フック（文字モードのガイド制御・選択クリア）
        if (typeof setEditorActiveTool === 'function') {
          const _v151o_setTool = setEditorActiveTool;
          setEditorActiveTool = function (tool) {
            if (tool !== 'select') v151ClearAllSelection();
            if (tool === 'text') {
              V151.textPromptDismissed = !!(Step5State?.selectedTextId);
            } else {
              document.getElementById('v151-text-tap-prompt')?.classList.add('hidden');
            }
            const r = _v151o_setTool.apply(this, arguments);
            v151SyncTextTapPrompt();
            window.v151RenderSelectionOverlayUI();
            window.v151SyncTextCallout();
            return r;
          };
        }

        // 5. 選ぶモード：2丸フローティングバー・ストローク＋文字＋画像の統合囲い選択・リサイズ/移動/反転/整列
        if (typeof renderSelectFloatingBar === 'function') {
          renderSelectFloatingBar = function (host) {
            const selMode = AppState.editorUi.selectMode === 'rect' ? 'rect' : 'lasso';
            host.innerHTML = `
              <div class="v151-eraser-pill pointer-events-auto" role="toolbar" aria-label="選択方法切替">
                <button type="button" class="v151-eraser-circle ${selMode === 'lasso' ? 'is-active' : ''}" data-step4-select-mode="lasso" title="投げ縄選択">
                  <span class="material-symbols-outlined" style="font-size:21px;color:#333;">lasso_select</span>
                </button>
                <button type="button" class="v151-eraser-circle ${selMode === 'rect' ? 'is-active' : ''}" data-step4-select-mode="rect" title="矩形選択">
                  <span class="material-symbols-outlined" style="font-size:21px;color:#333;">select</span>
                </button>
              </div>`;
            host.querySelectorAll('[data-step4-select-mode]').forEach((btn) => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                AppState.editorUi.selectMode = btn.dataset.step4SelectMode;
                saveState();
                renderStep4Subbar();
              });
            });
          };
        }

        if (typeof renderStep4Overlay === 'function') {
          const _v151o_renderOverlay = renderStep4Overlay;
          renderStep4Overlay = function () {
            const origGetBounds = typeof getSelectedStrokesBounds === 'function' ? getSelectedStrokesBounds : null;
            if (origGetBounds) getSelectedStrokesBounds = () => null;
            try {
              return _v151o_renderOverlay.apply(this, arguments);
            } finally {
              if (origGetBounds) getSelectedStrokesBounds = origGetBounds;
            }
          };
        }

        if (typeof clearStrokeSelection === 'function') {
          const _v151o_clearSel = clearStrokeSelection;
          clearStrokeSelection = function () {
            v151ClearAllSelection();
            const r = _v151o_clearSel.apply(this, arguments);
            window.v151RenderSelectionOverlayUI();
            return r;
          };
        }

        if (typeof handleStep4PointerDown === 'function') {
          const _v151o_s4Down = handleStep4PointerDown;
          handleStep4PointerDown = function (e) {
            if (AppState.editorUi?.activeTool === 'select') {
              document.getElementById('v151-select-submenu')?.classList.add('hidden');
              if (e.target.closest?.('.v151-sel-box, #v151-select-callout, #v151-select-submenu')) return;
              V151.sel.textIds = [];
              V151.sel.imageIds = [];
              if (Step4State) Step4State.selectedStrokeIds = [];
              document.getElementById('v151-select-callout')?.classList.add('hidden');
            }
            return _v151o_s4Down.apply(this, arguments);
          };
        }

        if (typeof finalizeSelectionArea === 'function') {
          const _v151o_finalizeSel = finalizeSelectionArea;
          finalizeSelectionArea = function () {
            const page = getActiveEditorPage();
            const selMode = AppState.editorUi?.selectMode === 'rect' ? 'rect' : 'lasso';
            const poly = Step4State?.lassoPoints ? [...Step4State.lassoPoints] : [];
            const rect = Step4State?.selectRect ? { ...Step4State.selectRect } : null;

            _v151o_finalizeSel.apply(this, arguments);

            const hitTextIds = [];
            const hitImageIds = [];
            const L = typeof v4EnsureLayers === 'function' && page ? v4EnsureLayers(page) : null;
            const isLocked = (obj) => L && typeof v4LayerOf === 'function' && L[v4LayerOf(obj)]?.locked;
            const isHidden = (obj) => L && typeof v4LayerOf === 'function' && L[v4LayerOf(obj)]?.visible === false;

            if (page && selMode === 'lasso' && poly.length >= 3) {
              const rectHitPoly = (x, y, w, h) => {
                const pts = [[x + w / 2, y + h / 2], [x + 4, y + 4], [x + w - 4, y + 4], [x + 4, y + h - 4], [x + w - 4, y + h - 4]];
                return pts.some(([px, py]) => isPointInPolygon(px, py, poly));
              };
              (page.texts || []).forEach((t) => {
                if (isLocked(t) || isHidden(t)) return;
                if (rectHitPoly(t.x || 40, t.y || 40, t.width || 220, t.height || 84)) hitTextIds.push(t.id);
              });
              (page.images || []).forEach((im) => {
                if (isLocked(im) || isHidden(im)) return;
                if (rectHitPoly(im.x ?? 40, im.y ?? 40, im.width ?? 200, im.height ?? 150)) hitImageIds.push(im.id);
              });
            } else if (page && rect) {
              const rxMin = Math.min(rect.x1, rect.x2);
              const rxMax = Math.max(rect.x1, rect.x2);
              const ryMin = Math.min(rect.y1, rect.y2);
              const ryMax = Math.max(rect.y1, rect.y2);
              if (rxMax - rxMin > 3 || ryMax - ryMin > 3) {
                const intersects = (x, y, w, h) => x <= rxMax && x + w >= rxMin && y <= ryMax && y + h >= ryMin;
                (page.texts || []).forEach((t) => {
                  if (isLocked(t) || isHidden(t)) return;
                  if (intersects(t.x || 40, t.y || 40, t.width || 220, t.height || 84)) hitTextIds.push(t.id);
                });
                (page.images || []).forEach((im) => {
                  if (isLocked(im) || isHidden(im)) return;
                  if (intersects(im.x ?? 40, im.y ?? 40, im.width ?? 200, im.height ?? 150)) hitImageIds.push(im.id);
                });
              }
            }

            // タップのみで選択対象を探す（囲みが極小のとき）
            if (
              page &&
              (Step4State?.selectedStrokeIds?.length || 0) === 0 &&
              hitTextIds.length === 0 &&
              hitImageIds.length === 0 &&
              (poly.length >= 1 || rect)
            ) {
              const tapPt = poly[0] || { x: rect.x1, y: rect.y1 };
              for (let i = (page.texts || []).length - 1; i >= 0; i--) {
                const t = page.texts[i];
                if (isLocked(t) || isHidden(t)) continue;
                const tx = t.x || 40, ty = t.y || 40, tw = t.width || 220, th = t.height || 84;
                if (tapPt.x >= tx && tapPt.x <= tx + tw && tapPt.y >= ty && tapPt.y <= ty + th) {
                  hitTextIds.push(t.id);
                  break;
                }
              }
              if (!hitTextIds.length) {
                for (let i = (page.images || []).length - 1; i >= 0; i--) {
                  const im = page.images[i];
                  if (isLocked(im) || isHidden(im)) continue;
                  const ix = im.x ?? 40, iy = im.y ?? 40, iw = im.width ?? 200, ih = im.height ?? 150;
                  if (tapPt.x >= ix && tapPt.x <= ix + iw && tapPt.y >= iy && tapPt.y <= iy + ih) {
                    hitImageIds.push(im.id);
                    break;
                  }
                }
              }
              if (!hitTextIds.length && !hitImageIds.length) {
                for (let i = (page.strokes || []).length - 1; i >= 0; i--) {
                  const st = page.strokes[i];
                  if (isLocked(st) || isHidden(st)) continue;
                  if (typeof isStrokeHitByPoint === 'function' && isStrokeHitByPoint(st, tapPt.x, tapPt.y, 12)) {
                    Step4State.selectedStrokeIds = [st.id];
                    break;
                  }
                }
              }
            }

            // groupId を持つ要素が選ばれたら同グループを自動展開
            if (page) {
              const grpIds = new Set();
              const sSel = new Set(Step4State?.selectedStrokeIds || []);
              const tSel = new Set(hitTextIds);
              const iSel = new Set(hitImageIds);
              (page.strokes || []).forEach((s) => { if (sSel.has(s.id) && s.groupId) grpIds.add(s.groupId); });
              (page.texts || []).forEach((t) => { if (tSel.has(t.id) && t.groupId) grpIds.add(t.groupId); });
              (page.images || []).forEach((im) => { if (iSel.has(im.id) && im.groupId) grpIds.add(im.groupId); });
              if (grpIds.size > 0) {
                (page.strokes || []).forEach((s) => { if (!isLocked(s) && grpIds.has(s.groupId)) sSel.add(s.id); });
                (page.texts || []).forEach((t) => { if (!isLocked(t) && grpIds.has(t.groupId)) tSel.add(t.id); });
                (page.images || []).forEach((im) => { if (!isLocked(im) && grpIds.has(im.groupId)) iSel.add(im.id); });
                if (Step4State) Step4State.selectedStrokeIds = [...sSel];
                hitTextIds.splice(0, hitTextIds.length, ...tSel);
                hitImageIds.splice(0, hitImageIds.length, ...iSel);
              }
            }

            V151.sel.textIds = hitTextIds;
            V151.sel.imageIds = hitImageIds;
            window.v151RenderSelectionOverlayUI();
          };
        }

        // 統一選択ドラッグ／リサイズ（ストローク＋テキスト＋画像を一括スケーリング）
        window.addEventListener('pointermove', (e) => {
          const op = V151.selOp;
          if (!op) return;
          const page = getActiveEditorPage();
          if (!page) return;
          const zoom = AppState.editorUi?.zoom || 1.0;
          const dx = (e.clientX - op.startX) / zoom;
          const dy = (e.clientY - op.startY) / zoom;
          if (Math.hypot(dx, dy) > 1.2) op.didChange = true;

          const ob = op.origBounds;
          if (op.mode === 'move') {
            v151TransformSelectionItems((k, obj) => {
              if (k === 'stroke') {
                const snap = op.snapStrokes.get(obj.id);
                if (snap) obj.points = snap.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
              } else if (k === 'text') {
                const snap = op.snapTexts.get(obj.id);
                if (snap) { obj.x = snap.x + dx; obj.y = snap.y + dy; }
              } else if (k === 'image') {
                const snap = op.snapImages.get(obj.id);
                if (snap) { obj.x = snap.x + dx; obj.y = snap.y + dy; }
              }
            });
          } else {
            let nl = ob.minX, nt = ob.minY, nr = ob.maxX, nb = ob.maxY;
            if (op.mode === 'prop') {
              const cx = (ob.minX + ob.maxX) / 2;
              const cy = (ob.minY + ob.maxY) / 2;
              const anchorX = op.dir === 'prop-se' ? ob.minX : ob.maxX;
              const anchorY = op.dir === 'prop-se' ? ob.minY : ob.maxY;
              const curW = op.dir === 'prop-se' ? (ob.width + dx) : (ob.width - dx);
              const curH = op.dir === 'prop-se' ? (ob.height + dy) : (ob.height - dy);
              const ratio = Math.max(0.18, Math.min(6, Math.max(curW / Math.max(12, ob.width), curH / Math.max(12, ob.height))));
              const rw = ob.width * ratio;
              const rh = ob.height * ratio;
              if (op.dir === 'prop-se') { nl = anchorX; nr = anchorX + rw; nt = anchorY; nb = anchorY + rh; }
              else { nr = anchorX; nl = anchorX - rw; nb = anchorY; nt = anchorY - rh; }
              void cx; void cy;
            } else {
              const d = op.dir;
              if (d.includes('w')) nl = Math.min(ob.maxX - 18, ob.minX + dx);
              if (d.includes('e')) nr = Math.max(ob.minX + 18, ob.maxX + dx);
              if (d.includes('n')) nt = Math.min(ob.maxY - 18, ob.minY + dy);
              if (d.includes('s')) nb = Math.max(ob.minY + 18, ob.maxY + dy);
            }
            const sx = (nr - nl) / Math.max(1, ob.width);
            const sy = (nb - nt) / Math.max(1, ob.height);
            const sAvg = (Math.abs(sx) + Math.abs(sy)) / 2;

            v151TransformSelectionItems((k, obj) => {
              if (k === 'stroke') {
                const snap = op.snapStrokes.get(obj.id);
                if (!snap) return;
                obj.points = snap.points.map((p) => ({
                  ...p,
                  x: nl + (p.x - ob.minX) * sx,
                  y: nt + (p.y - ob.minY) * sy,
                }));
                obj.width = Math.max(0.8, Math.min(48, snap.width * sAvg));
              } else if (k === 'text') {
                const snap = op.snapTexts.get(obj.id);
                if (!snap) return;
                obj.x = nl + (snap.x - ob.minX) * sx;
                obj.y = nt + (snap.y - ob.minY) * sy;
                obj.width = Math.max(36, snap.w * sx);
                obj.height = Math.max(24, snap.h * sy);
                obj.fontSize = Math.max(8, Math.min(96, Math.round(snap.fontSize * sAvg * 10) / 10));
              } else if (k === 'image') {
                const snap = op.snapImages.get(obj.id);
                if (!snap) return;
                obj.x = nl + (snap.x - ob.minX) * sx;
                obj.y = nt + (snap.y - ob.minY) * sy;
                obj.width = Math.max(24, snap.w * sx);
                obj.height = Math.max(24, snap.h * sy);
              }
            });
          }

          V6.skipHeavyInRender = true;
          try { renderEditorCanvas(); } finally { V6.skipHeavyInRender = false; }
          window.v151RescaleObjectsLayerDom(zoom);
          window.v151PositionSelectCallout();
        }, true);

        const finishUnifiedTransform = () => {
          const op = V151.selOp;
          if (!op) return;
          V151.selOp = null;
          if (op.didChange) {
            if (op.preSnapshot) pushEditorUndoSnapshot(op.preSnapshot);
            const note = getActiveEditorNote();
            if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
            saveState();
          }
          renderEditorCanvas();
        };
        window.addEventListener('pointerup', finishUnifiedTransform, true);
        window.addEventListener('pointercancel', finishUnifiedTransform, true);

        document.querySelectorAll('#v151-select-callout [data-sel-act]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const act = b.dataset.selAct;
            document.getElementById('v151-select-submenu')?.classList.add('hidden');
            if (act === 'copy') v151CopySelection();
            else if (act === 'cut') { if (v151CopySelection()) v151DeleteSelection(); }
            else if (act === 'paste') v151PasteSelection();
            else if (act === 'delete') v151DeleteSelection();
          });
        });
        document.querySelectorAll('#v151-select-callout [data-sel-sub]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            v151OpenSelectSubmenu(b.dataset.selSub, b);
          });
        });

        // 6. 文字モード：案内プロンプト消去・5丸ピル・黒コールアウト・QRモーダル
        if (typeof handleStep5PointerDown === 'function') {
          const _v151o_s5Down = handleStep5PointerDown;
          handleStep5PointerDown = function () {
            V151.textPromptDismissed = true;
            document.getElementById('v151-text-tap-prompt')?.classList.add('hidden');
            return _v151o_s5Down.apply(this, arguments);
          };
        }

        if (typeof renderStep5TextSubbar === 'function') {
          const _v151o_textSub = renderStep5TextSubbar;
          renderStep5TextSubbar = function () {
            _v151o_textSub.apply(this, arguments);
            const host = document.getElementById('editor-floating-subbar-host');
            const t = typeof getSelectedTextObj === 'function' ? getSelectedTextObj() : null;
            if (!host || AppState.editorUi?.activeTool !== 'text') return;
            const boxStyle = typeof getNormalizedBoxStyle === 'function' ? getNormalizedBoxStyle(t) : 'transparent';
            const isVert = (t ? t.writingMode : Step5State?.defaultStyle?.writingMode) === 'vertical-rl';

            host.innerHTML = `
              <div class="v151-eraser-pill pointer-events-auto" role="toolbar" aria-label="文字モード書式">
                <button type="button" class="v151-eraser-circle ${boxStyle === 'transparent' ? 'is-active' : ''}" data-v151-tstyle="transparent" title="標準テキスト">
                  <span style="font-family:serif;font-size:22px;color:#222;">T</span>
                </button>
                <button type="button" class="v151-eraser-circle ${boxStyle === 'bordered' ? 'is-active' : ''}" data-v151-tstyle="bordered" title="枠付きテキスト">
                  <span style="font-family:serif;font-size:17px;border:1.4px solid #333;padding:1px 5px;border-radius:2px;color:#222;">T</span>
                </button>
                <button type="button" class="v151-eraser-circle ${boxStyle === 'sticky' ? 'is-active' : ''}" data-v151-tstyle="sticky" title="付箋メモ">
                  <span style="width:20px;height:20px;background:#FFF176;border:1px solid #C8B428;border-radius:2px;display:inline-flex;align-items:center;justify-content:center;font-family:serif;font-size:14px;color:#222;">T</span>
                </button>
                <button type="button" class="v151-eraser-circle ${isVert ? 'is-active' : ''}" id="v151-btn-tvert" title="縦書き / 横書き切替">
                  <span class="material-symbols-outlined" style="font-size:20px;color:#333;">${isVert ? 'text_rotation_down' : 'format_textdirection_l_to_r'}</span>
                </button>
                <button type="button" class="v151-eraser-circle" id="v151-btn-tfont-quick" title="フォント・文字飾り">
                  <span style="font-size:15px;font-weight:700;color:#C83232;">Aa</span>
                </button>
              </div>`;

            host.querySelectorAll('[data-v151-tstyle]').forEach((btn) => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const st = btn.dataset.v151Tstyle;
                if (t) {
                  pushEditorUndoSnapshot();
                  t.boxStyle = st;
                  t.isSticky = st === 'sticky';
                  saveState();
                  renderEditorCanvas();
                } else if (Step5State?.defaultStyle) {
                  Step5State.defaultStyle.boxStyle = st;
                }
                renderStep5TextSubbar();
              });
            });
            host.querySelector('#v151-btn-tvert')?.addEventListener('click', (e) => {
              e.stopPropagation();
              const nextMode = isVert ? 'horizontal-tb' : 'vertical-rl';
              if (t) {
                pushEditorUndoSnapshot();
                t.writingMode = nextMode;
                saveState();
                renderEditorCanvas();
              } else if (Step5State?.defaultStyle) {
                Step5State.defaultStyle.writingMode = nextMode;
              }
              renderStep5TextSubbar();
            });
            host.querySelector('#v151-btn-tfont-quick')?.addEventListener('click', (e) => {
              e.stopPropagation();
              if (t) v151OpenTextSubmenu('deco', e.currentTarget);
              else v14ShowLiquidGlassAlert?.('文字飾り', 'キャンバスをタップしてテキストボックスを作成または選択してください。');
            });
          };
        }

        document.querySelectorAll('#v151-text-callout [data-txt-act]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const act = b.dataset.txtAct;
            const page = getActiveEditorPage();
            const t = typeof getSelectedTextObj === 'function' ? getSelectedTextObj() : null;
            document.getElementById('v151-text-submenu')?.classList.add('hidden');
            if (!page || !t) return;
            const selStr = window.getSelection?.().toString() || '';
            if (act === 'copy') {
              V151.textClipboard = selStr ? { kind: 'string', text: selStr } : { kind: 'box', data: deepClone(t) };
              navigator.clipboard?.writeText?.(selStr || t.content || '').catch(() => {});
            } else if (act === 'cut') {
              if (selStr) {
                V151.textClipboard = { kind: 'string', text: selStr };
                pushEditorUndoSnapshot();
                t.content = String(t.content || '').replace(selStr, '');
              } else {
                V151.textClipboard = { kind: 'box', data: deepClone(t) };
                pushEditorUndoSnapshot();
                page.texts = (page.texts || []).filter((x) => x.id !== t.id);
                Step5State.selectedTextId = null;
              }
              saveState();
              renderEditorCanvas();
            } else if (act === 'paste') {
              if (V151.textClipboard?.kind === 'string') {
                pushEditorUndoSnapshot();
                t.content = (t.content || '') + V151.textClipboard.text;
              } else if (V151.textClipboard?.kind === 'box') {
                pushEditorUndoSnapshot();
                const cp = deepClone(V151.textClipboard.data);
                cp.id = generateId('txt');
                cp.x = (cp.x || 40) + 22;
                cp.y = (cp.y || 40) + 22;
                page.texts.push(cp);
                Step5State.selectedTextId = cp.id;
              } else {
                navigator.clipboard?.readText?.().then((txt) => {
                  if (!txt) return;
                  pushEditorUndoSnapshot();
                  t.content = (t.content || '') + txt;
                  saveState();
                  renderEditorCanvas();
                }).catch(() => {});
                return;
              }
              saveState();
              renderEditorCanvas();
            } else if (act === 'delete') {
              pushEditorUndoSnapshot();
              page.texts = (page.texts || []).filter((x) => x.id !== t.id);
              Step5State.selectedTextId = null;
              saveState();
              renderEditorCanvas();
            }
          });
        });

        document.querySelectorAll('#v151-text-callout [data-txt-sub]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            v151OpenTextSubmenu(b.dataset.txtSub, b);
          });
        });

        document.getElementById('v151-qr-close')?.addEventListener('click', () => {
          document.getElementById('v151-qr-modal')?.classList.add('hidden');
        });
        document.getElementById('v151-qr-modal')?.addEventListener('click', (e) => {
          if (e.target.id === 'v151-qr-modal') e.target.classList.add('hidden');
        });
        document.getElementById('v151-qr-insert')?.addEventListener('click', () => {
          document.getElementById('v151-qr-modal')?.classList.add('hidden');
          if (V151.qrDataUrl && typeof v4PlaceImageOnActivePage === 'function') {
            v4PlaceImageOnActivePage(V151.qrDataUrl, 160, 160);
          }
        });

        document.addEventListener('click', (e) => {
          if (!e.target.closest?.('#v151-select-callout, #v151-select-submenu')) {
            document.getElementById('v151-select-submenu')?.classList.add('hidden');
          }
          if (!e.target.closest?.('#v151-text-callout, #v151-text-submenu')) {
            document.getElementById('v151-text-submenu')?.classList.add('hidden');
          }
        });

        document.getElementById('editor-viewport')?.addEventListener('scroll', () => {
          if (AppState.editorUi?.activeTool === 'select' && v151HasAnySelection()) window.v151PositionSelectCallout();
          if (AppState.editorUi?.activeTool === 'text' && Step5State?.selectedTextId) window.v151SyncTextCallout();
        }, { passive: true });

        // 7. 最近使ったノート ポップオーバー（IMG_5693 準拠）
        window.v16ToggleTabHistoryMenu = function (anchorBtn) {
          const menu = document.getElementById('v16-tab-history-menu');
          if (!menu) return;
          const willShow = menu.classList.contains('hidden');
          if (!willShow) { menu.classList.add('hidden'); return; }

          menu.classList.add('v151-recent-pop');
          if (!Array.isArray(AppState.editorUi.dismissedRecentIds)) AppState.editorUi.dismissedRecentIds = [];
          const dismissed = new Set(AppState.editorUi.dismissedRecentIds);
          const recent = [...(AppState.notes || [])]
            .filter((n) => !dismissed.has(n.id))
            .sort((a, b) => (b.updatedMs || parseUpdatedAt(b.updatedAt)) - (a.updatedMs || parseUpdatedAt(a.updatedAt)))
            .slice(0, 12);

          menu.innerHTML = `<div class="v151-recent-head"><span>最近使ったノート</span></div><div class="v151-recent-list"></div>`;
          const list = menu.querySelector('.v151-recent-list');
          if (!recent.length) {
            list.innerHTML = '<div class="px-4 py-4 text-xs text-center text-gray-500">最近使ったノートはありません</div>';
          } else {
            recent.forEach((n) => {
              const isShared = !!(n.isSharedLesson || n.shared || n.folderId === 'sharedbox');
              const row = document.createElement('div');
              row.className = 'v151-recent-row';
              row.innerHTML = `
                <button type="button" class="v151-recent-rm" title="履歴から閉じる" aria-label="履歴から削除">
                  <span class="material-symbols-outlined" style="font-size:17px;">cancel</span>
                </button>
                <span class="flex-1 truncate">${v151Esc(n.title || '無題のノート')}</span>
                ${isShared ? '<span class="material-symbols-outlined" style="font-size:18px;color:#AEAEB6;">group</span>' : ''}
              `;
              row.querySelector('.v151-recent-rm')?.addEventListener('click', (ev) => {
                ev.stopPropagation();
                if (!AppState.editorUi.dismissedRecentIds.includes(n.id)) AppState.editorUi.dismissedRecentIds.push(n.id);
                saveState();
                row.remove();
              });
              row.addEventListener('click', () => {
                menu.classList.add('hidden');
                openNoteEditor(n.id);
              });
              list.appendChild(row);
            });
          }

          if (anchorBtn) {
            const br = anchorBtn.getBoundingClientRect();
            menu.style.top = `${Math.round(br.bottom + 8)}px`;
            menu.style.right = `${Math.max(8, Math.round(window.innerWidth - br.right - 2))}px`;
            menu.style.left = 'auto';
          }
          menu.classList.remove('hidden');
        };

        // 8. アカウント情報モーダル（IMG_5695 準拠）
        window.v151OpenAccountModal = function () {
          const modal = document.getElementById('v151-account-modal');
          if (!modal) return;
          const schoolEl = document.getElementById('v151-acc-school');
          const uidEl = document.getElementById('v151-acc-userid');
          const nameEl = document.getElementById('v151-acc-name');
          const actBtn = document.getElementById('v151-acc-logout');
          const u = typeof V15 !== 'undefined' ? V15.user : null;

          if (schoolEl) schoolEl.textContent = u ? 'AmiMoji ClassRoom（Cloud）' : 'AmiMoji ClassRoom（Personal）';
          if (uidEl) uidEl.textContent = u?.email || u?.uid || '未ログイン（ゲスト）';
          if (nameEl) nameEl.textContent = u?.displayName || AppState.user?.displayName || 'ゲストユーザー';
          if (actBtn) {
            actBtn.textContent = u ? '強制的にログアウトする' : 'Google でログインする';
            actBtn.style.color = u ? '#D9383A' : '#1F1F23';
          }
          modal.classList.remove('hidden');
        };
        document.getElementById('v151-acc-close')?.addEventListener('click', () => {
          document.getElementById('v151-account-modal')?.classList.add('hidden');
        });
        document.getElementById('v151-account-modal')?.addEventListener('click', (e) => {
          if (e.target.id === 'v151-account-modal') e.target.classList.add('hidden');
        });
        document.getElementById('v151-acc-logout')?.addEventListener('click', () => {
          document.getElementById('v151-account-modal')?.classList.add('hidden');
          const u = typeof V15 !== 'undefined' ? V15.user : null;
          if (u) document.getElementById('step6-logout-modal')?.classList.remove('hidden');
          else if (typeof v15ShowLoginScreen === 'function') v15ShowLoginScreen();
        });

        // 9. ホーム 新規ノート作成 プリセット＆テンプレートモーダル（IMG_5697 準拠）
        const NN_PAPERS = [
          {
            sec: '白紙・カラー用紙',
            items: [
              { id: 'plain-p', label: '白紙（縦）', template: 'plain', color: '#FFFFFF', orientation: 'portrait', spec: '標準ノート縦（600×840）' },
              { id: 'plain-l', label: '白紙（横）', template: 'plain', color: '#FFFFFF', orientation: 'landscape', spec: '標準ノート横（840×600）' },
              { id: 'cream-p', label: 'クリーム（縦）', template: 'plain', color: '#FFFDF2', orientation: 'portrait', spec: '目に優しいクリーム紙・縦' },
              { id: 'cream-l', label: 'クリーム（横）', template: 'plain', color: '#FFFDF2', orientation: 'landscape', spec: '目に優しいクリーム紙・横' },
              { id: 'blue-p', label: 'ライトブルー（縦）', template: 'plain', color: '#F0F7FF', orientation: 'portrait', spec: 'ライトブルー紙・縦' },
              { id: 'green-p', label: 'ライトグリーン（縦）', template: 'plain', color: '#F4FAF4', orientation: 'portrait', spec: 'ライトグリーン紙・縦' },
            ],
          },
          {
            sec: '罫線・方眼・原稿用紙',
            items: [
              { id: 'ruled', label: '横罫（標準）', template: 'ruled', color: '#FFFFFF', orientation: 'portrait', spec: '28px幅 横罫線＋左マージン' },
              { id: 'ruled-w', label: '横罫（ワイド）', template: 'ruled-wide', color: '#FFFFFF', orientation: 'portrait', spec: '34px幅 ワイド横罫線' },
              { id: 'grid', label: '5mm 方眼', template: 'grid', color: '#FFFFFF', orientation: 'portrait', spec: '5mm等間隔 方眼用紙' },
              { id: 'dot', label: 'ドット方眼', template: 'dot', color: '#FFFFFF', orientation: 'portrait', spec: '24pxドット方眼' },
              { id: 'split', label: '2分割ノート', template: 'split', color: '#FFFFFF', orientation: 'portrait', spec: '左右2分割比較ノート' },
              { id: 'genko', label: '原稿用紙（縦）', template: 'genko', color: '#FFFDF8', orientation: 'portrait', spec: '縦書き原稿用紙マス目' },
              { id: 'music', label: '五線譜', template: 'music', color: '#FFFFFF', orientation: 'landscape', spec: '横向き五線譜ノート' },
            ],
          },
        ];

        const NN_TEMPLATES = [
          {
            sec: '授業・学習テンプレート',
            items: [
              {
                id: 'tpl-lesson', label: '授業ノート（めあて・まとめ）', titlePrefix: '授業ノート',
                template: 'ruled', color: '#FFFFFF', orientation: 'portrait', spec: '単元名・めあて・板書・まとめ欄',
                initialTexts: [
                  { x: 40, y: 36, width: 520, height: 50, content: '単元名：　　　　　　　　　　日付：', fontSize: 16, bold: true, boxStyle: 'bordered' },
                  { x: 40, y: 102, width: 520, height: 74, content: '◎ 今日のめあて\n', fontSize: 15, bold: true, boxStyle: 'sticky', bgColor: '#FFF8D6' },
                  { x: 40, y: 650, width: 520, height: 120, content: '★ 本時のまとめ・気づき\n', fontSize: 15, bold: true, boxStyle: 'bordered' },
                ],
              },
              {
                id: 'tpl-lab', label: '実験・観察レポート', titlePrefix: '実験レポート',
                template: 'grid', color: '#FFFFFF', orientation: 'portrait', spec: '課題・予想・結果・考察フレーム',
                initialTexts: [
                  { x: 40, y: 36, width: 520, height: 56, content: '実験テーマ：', fontSize: 17, bold: true, boxStyle: 'bordered' },
                  { x: 40, y: 112, width: 250, height: 160, content: '【予想】\n', fontSize: 14, boxStyle: 'bordered' },
                  { x: 310, y: 112, width: 250, height: 160, content: '【方法・道具】\n', fontSize: 14, boxStyle: 'bordered' },
                  { x: 40, y: 580, width: 520, height: 190, content: '【考察・結論】\n', fontSize: 15, boxStyle: 'bordered' },
                ],
              },
              {
                id: 'tpl-vocab', label: '単語・用語まとめ（2分割）', titlePrefix: '用語まとめ',
                template: 'split', color: '#FFFFFF', orientation: 'portrait', spec: '左に用語・右に意味を書ける2分割',
                initialTexts: [
                  { x: 44, y: 34, width: 240, height: 34, content: '用語・キーワード', fontSize: 15, bold: true },
                  { x: 320, y: 34, width: 240, height: 34, content: '意味・ポイント', fontSize: 15, bold: true },
                ],
              },
              {
                id: 'tpl-read', label: '読書・資料メモ', titlePrefix: '読書メモ',
                template: 'ruled-wide', color: '#FFFDF2', orientation: 'portrait', spec: '引用と考えを整理する学習メモ',
                initialTexts: [
                  { x: 44, y: 34, width: 512, height: 50, content: '書籍・資料名：', fontSize: 16, bold: true, boxStyle: 'bordered' },
                  { x: 44, y: 108, width: 512, height: 220, content: '■ 大切な引用・キーワード\n', fontSize: 14, boxStyle: 'sticky', bgColor: '#FFF59D' },
                  { x: 44, y: 360, width: 512, height: 340, content: '■ 自分の考え・感想\n', fontSize: 14 },
                ],
              },
              {
                id: 'tpl-reflect', label: '振り返りシート', titlePrefix: '振り返り',
                template: 'plain', color: '#F0F7FF', orientation: 'portrait', spec: 'できたこと・課題・次やること',
                initialTexts: [
                  { x: 40, y: 40, width: 520, height: 220, content: '✅ よくできたこと (Keep)\n', fontSize: 15, bold: true, boxStyle: 'bordered' },
                  { x: 40, y: 290, width: 520, height: 220, content: '⚠️ 課題・質問したいこと (Problem)\n', fontSize: 15, bold: true, boxStyle: 'bordered' },
                  { x: 40, y: 540, width: 520, height: 220, content: '🚀 次にチャレンジすること (Try)\n', fontSize: 15, bold: true, boxStyle: 'bordered' },
                ],
              },
              {
                id: 'tpl-meeting', label: 'ミーティング議事録', titlePrefix: '議事録',
                template: 'dot', color: '#FFFFFF', orientation: 'landscape', spec: '横長フォーマットの議題・TODO管理',
                initialTexts: [
                  { x: 40, y: 36, width: 760, height: 50, content: '日時：　　　　　参加者：　　　　　議題：', fontSize: 15, bold: true, boxStyle: 'bordered' },
                  { x: 40, y: 110, width: 470, height: 420, content: '● 話し合った内容\n', fontSize: 14, boxStyle: 'bordered' },
                  { x: 530, y: 110, width: 270, height: 420, content: '☑ 決定事項・TODO\n□ ', fontSize: 14, boxStyle: 'sticky', bgColor: '#FFF59D' },
                ],
              },
            ],
          },
        ];

        const drawNnThumb = (cv, item) => {
          const isLand = item.orientation === 'landscape';
          cv.width = isLand ? 148 : 106;
          cv.height = isLand ? 106 : 148;
          const ctx = cv.getContext('2d');
          if (!ctx) return;
          const lw = isLand ? 840 : 600;
          const lh = isLand ? 600 : 840;
          ctx.save();
          ctx.scale(cv.width / lw, cv.height / lh);
          if (typeof renderPaperTemplate === 'function') {
            renderPaperTemplate(ctx, { paper: { template: item.template, color: item.color, orientation: item.orientation } }, lw, lh);
          } else {
            ctx.fillStyle = item.color || '#FFFFFF';
            ctx.fillRect(0, 0, lw, lh);
          }
          if (Array.isArray(item.initialTexts)) {
            item.initialTexts.forEach((t) => {
              ctx.save();
              ctx.fillStyle = t.boxStyle === 'sticky' ? (t.bgColor || '#FFF59D') : (t.boxStyle === 'bordered' ? 'rgba(255,255,255,0.92)' : 'transparent');
              if (t.boxStyle === 'sticky' || t.boxStyle === 'bordered') {
                ctx.fillRect(t.x, t.y, t.width, t.height);
                ctx.strokeStyle = t.boxStyle === 'sticky' ? 'rgba(190,160,30,0.6)' : '#8E8E96';
                ctx.lineWidth = 4;
                ctx.strokeRect(t.x, t.y, t.width, t.height);
              }
              ctx.fillStyle = '#3A3A44';
              ctx.fillRect(t.x + 18, t.y + 18, Math.min(t.width - 36, 220), 16);
              ctx.restore();
            });
          }
          ctx.restore();
        };

        const renderNewNoteModalBody = () => {
          const body = document.getElementById('v151-nn-body');
          const footSpec = document.getElementById('v151-nn-spec');
          if (!body) return;
          document.querySelectorAll('#v151-nn-tabs [data-nn-tab]').forEach((b) => {
            const on = b.dataset.nnTab === V151.nnTab;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-selected', on ? 'true' : 'false');
          });

          const groups = V151.nnTab === 'template' ? NN_TEMPLATES : NN_PAPERS;
          body.innerHTML = '';
          groups.forEach((g) => {
            const sec = document.createElement('div');
            sec.className = 'v151-nn-sec-title';
            sec.textContent = g.sec;
            body.appendChild(sec);

            const grid = document.createElement('div');
            grid.className = 'v151-nn-grid';
            g.items.forEach((item) => {
              const card = document.createElement('button');
              card.type = 'button';
              card.className = 'v151-nn-item';
              card.dataset.nnPreset = item.id;
              const cv = document.createElement('canvas');
              const lbl = document.createElement('span');
              lbl.className = 'v151-nn-item-label';
              lbl.textContent = item.label;
              card.appendChild(cv);
              card.appendChild(lbl);
              drawNnThumb(cv, item);

              let lpTimer = 0;
              let didLp = false;
              card.addEventListener('pointerdown', () => {
                didLp = false;
                clearTimeout(lpTimer);
                lpTimer = setTimeout(() => {
                  didLp = true;
                  if (footSpec) footSpec.textContent = `${item.label}：${item.spec}`;
                  v14ShowLiquidGlassAlert?.(item.label, item.spec);
                }, 520);
              });
              const cancelLp = () => clearTimeout(lpTimer);
              card.addEventListener('pointerup', cancelLp);
              card.addEventListener('pointercancel', cancelLp);
              card.addEventListener('pointermove', cancelLp);
              card.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                if (footSpec) footSpec.textContent = `${item.label}：${item.spec}`;
              });
              card.addEventListener('click', () => {
                if (didLp) { didLp = false; return; }
                document.getElementById('v151-new-note-modal')?.classList.add('hidden');
                createNewNote(null, {
                  template: item.template,
                  color: item.color,
                  orientation: item.orientation,
                  titlePrefix: item.titlePrefix || '',
                  initialTexts: item.initialTexts || null,
                });
              });
              grid.appendChild(card);
            });
            body.appendChild(grid);
          });
        };

        window.v151OpenNewNoteModal = function () {
          const modal = document.getElementById('v151-new-note-modal');
          if (!modal) { createNewNote(); return; }
          renderNewNoteModalBody();
          modal.classList.remove('hidden');
        };

        document.querySelectorAll('#v151-nn-tabs [data-nn-tab]').forEach((b) => {
          b.addEventListener('click', () => {
            V151.nnTab = b.dataset.nnTab;
            renderNewNoteModalBody();
          });
        });
        document.getElementById('v151-nn-cancel')?.addEventListener('click', () => {
          document.getElementById('v151-new-note-modal')?.classList.add('hidden');
        });
        document.getElementById('v151-new-note-modal')?.addEventListener('click', (e) => {
          if (e.target.id === 'v151-new-note-modal') e.target.classList.add('hidden');
        });
        document.getElementById('v151-nn-download')?.addEventListener('click', () => {
          document.getElementById('v151-new-note-modal')?.classList.add('hidden');
          document.getElementById('v5-note-pdf-input')?.click();
        });
        document.getElementById('v151-nn-edit')?.addEventListener('click', () => {
          V151.nnEditMode = !V151.nnEditMode;
          v14ShowLiquidGlassAlert?.('テンプレート一覧', '各用紙アイコンをタップすると即座に作成、長押しで用紙サイズと仕様を確認できます。PDFを取り込む場合は「ダウンロード」を押してください。');
        });
      } catch (err) {
        console.error('[v151] init failed', err);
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
        if (typeof initV16Features === 'function') initV16Features(); // v16.0
        if (typeof initV151Features === 'function') initV151Features(); // v15.1.0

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
