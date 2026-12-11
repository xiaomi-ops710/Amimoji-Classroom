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
        const x = img.x || 40, y = img.y || 40, w = img.width || 200, h = img.height || 150;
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
          const rs = Math.min(3, 1700 / Math.max(vp1.width, vp1.height));   // 高解像度（長辺約1700px）
          const vp = pg.getViewport({ scale: rs });
          const cv = document.createElement('canvas');
          cv.width = Math.ceil(vp.width);
          cv.height = Math.ceil(vp.height);
          const cctx = cv.getContext('2d');
          cctx.fillStyle = '#FFFFFF';
          cctx.fillRect(0, 0, cv.width, cv.height);
          await pg.render({ canvasContext: cctx, viewport: vp }).promise;
          const src = cv.toDataURL('image/jpeg', 0.82);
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
      const maxSide = 1600;
      const ratio = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(v.videoWidth * ratio);
      cv.height = Math.round(v.videoHeight * ratio);
      cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
      const dataUrl = cv.toDataURL('image/jpeg', 0.9);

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

