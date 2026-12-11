    // === SLOT: STEP 3 ===

    /* =========================================================================
       Step 3: ノートエディタ基盤・タブバー・用紙テンプレート描画・基本3モード
       ========================================================================= */

    /** Step 3 エディタランタイム状態 */
    const EditorRuntime = {
      MAX_HISTORY: 30,
      undoStacks: new Map(),      // Map<pageKey, Array<PageSnapshot>>
      redoStacks: new Map(),      // Map<pageKey, Array<PageSnapshot>>
      imageCache: new Map(),      // Map<src, HTMLImageElement>

      // レーザーポインター軌跡
      laserPoints: [],            // { x, y, t, breakBefore?: boolean }
      laserRafId: null,
      isLaserActive: false,

      // ビューポートパン状態（見る / 動かすの背景ドラッグ）
      isPanning: false,
      panStartClientX: 0,
      panStartClientY: 0,
      panStartScrollLeft: 0,
      panStartScrollTop: 0,

      // 動かすモードのオブジェクトドラッグ状態
      selectedMoveObjId: null,
      movingTarget: null,         // { kind: 'image'|'text', obj, origX, origY }
      moveStartCanvasX: 0,
      moveStartCanvasY: 0,
      movePreSnapshot: null,
      moveDidDrag: false,

      // ドロップダウン開閉状態
      insertMenuOpen: false,
      rightMenuOpen: false,
    };

    /**
     * 現在開いているノートオブジェクトを取得
     * @returns {Object|null}
     */
    function getActiveEditorNote() {
      let note = findNoteById(AppState.editorUi.activeNoteId);
      if (!note && AppState.notes.length > 0) {
        note = AppState.notes[0];
        AppState.editorUi.activeNoteId = note.id;
      }
      return note || null;
    }

    /**
     * 現在表示中のページオブジェクトを取得
     * @returns {Object|null}
     */
    function getActiveEditorPage() {
      const note = getActiveEditorNote();
      if (!note) return null;
      if (!Array.isArray(note.pages) || note.pages.length === 0) {
        note.pages = [createEmptyPage()];
      }
      let idx = Number(AppState.editorUi.activePageIndex) || 0;
      if (idx < 0) idx = 0;
      if (idx >= note.pages.length) idx = note.pages.length - 1;
      AppState.editorUi.activePageIndex = idx;
      return note.pages[idx];
    }

    /**
     * ページの論理サイズ（A4縦 600×840 / A4横 840×600）を返す
     * @param {Object} page
     * @returns {{ width: number, height: number }}
     */
    function getPageLogicalSize(page) {
      const isLandscape = page?.paper?.orientation === 'landscape';
      return isLandscape ? { width: 840, height: 600 } : { width: 600, height: 840 };
    }

    /**
     * 現在ページを一意に識別する履歴キーを返す
     * @returns {string}
     */
    function getPageHistoryKey() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page) return '';
      return `${note.id}::${page.id}`;
    }

    /**
     * Undo/Redo ボタンの活性状態を更新
     */
    function updateUndoRedoButtons() {
      const key = getPageHistoryKey();
      const undoStack = EditorRuntime.undoStacks.get(key) || [];
      const redoStack = EditorRuntime.redoStacks.get(key) || [];

      const undoBtn = document.getElementById('btn-editor-undo');
      const redoBtn = document.getElementById('btn-editor-redo');
      if (undoBtn) undoBtn.disabled = undoStack.length === 0;
      if (redoBtn) redoBtn.disabled = redoStack.length === 0;
    }

    /**
     * 現在ページの状態スナップショットを Undo スタックへ積む（最大30段階）
     * @param {Object|null} preSnapshot - 操作前に取得済みのスナップショットがあれば渡す
     */
    function pushEditorUndoSnapshot(preSnapshot = null) {
      const key = getPageHistoryKey();
      const page = getActiveEditorPage();
      if (!key || !page) return;

      const snapshot = preSnapshot ? deepClone(preSnapshot) : deepClone(page);
      let stack = EditorRuntime.undoStacks.get(key);
      if (!stack) {
        stack = [];
        EditorRuntime.undoStacks.set(key, stack);
      }
      stack.push(snapshot);
      if (stack.length > EditorRuntime.MAX_HISTORY) {
        stack.shift();
      }
      EditorRuntime.redoStacks.set(key, []);
      updateUndoRedoButtons();
    }

    /**
     * Undo（取り消し）を実行
     */
    function performEditorUndo() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      const key = getPageHistoryKey();
      if (!note || !page || !key) return;

      const undoStack = EditorRuntime.undoStacks.get(key);
      if (!undoStack || undoStack.length === 0) return;

      let redoStack = EditorRuntime.redoStacks.get(key);
      if (!redoStack) {
        redoStack = [];
        EditorRuntime.redoStacks.set(key, redoStack);
      }
      redoStack.push(deepClone(page));
      if (redoStack.length > EditorRuntime.MAX_HISTORY) {
        redoStack.shift();
      }

      const prev = undoStack.pop();
      note.pages[AppState.editorUi.activePageIndex] = prev;
      saveState();
      renderEditorAll();
      updateUndoRedoButtons();
    }

    /**
     * Redo（やり直し）を実行
     */
    function performEditorRedo() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      const key = getPageHistoryKey();
      if (!note || !page || !key) return;

      const redoStack = EditorRuntime.redoStacks.get(key);
      if (!redoStack || redoStack.length === 0) return;

      let undoStack = EditorRuntime.undoStacks.get(key);
      if (!undoStack) {
        undoStack = [];
        EditorRuntime.undoStacks.set(key, undoStack);
      }
      undoStack.push(deepClone(page));
      if (undoStack.length > EditorRuntime.MAX_HISTORY) {
        undoStack.shift();
      }

      const next = redoStack.pop();
      note.pages[AppState.editorUi.activePageIndex] = next;
      saveState();
      renderEditorAll();
      updateUndoRedoButtons();
    }

    /**
     * Step 2 から呼び出される：指定ノートでエディタ画面を開く
     * @param {string} noteId
     */
    function openStep3NoteEditor(noteId) {
      const note = findNoteById(noteId);
      if (!note) return;

      AppState.currentView = 'editor';
      AppState.editorUi.activeNoteId = note.id;
      if (!AppState.editorUi.openTabIds.includes(note.id)) {
        AppState.editorUi.openTabIds.unshift(note.id);
      }
      if (AppState.editorUi.activePageIndex >= (note.pages?.length || 1)) {
        AppState.editorUi.activePageIndex = 0;
      }

      EditorRuntime.selectedMoveObjId = null;
      saveState();

      document.getElementById('home-view')?.classList.add('hidden');
      document.getElementById('editor-view')?.classList.remove('hidden');

      renderEditorAll();
      updateUndoRedoButtons();
      if (typeof syncStep6AssistUi === 'function') {
        syncStep6AssistUi();
      }
    }

    /**
     * エディタを閉じてホーム画面に戻る
     */
    function closeStep3NoteEditor() {
      AppState.currentView = 'home';
      EditorRuntime.selectedMoveObjId = null;
      if (typeof stopStep5AudioPlayback === 'function') {
        stopStep5AudioPlayback();
      }
      if (typeof closeStep6NoteSearchBar === 'function') {
        closeStep6NoteSearchBar();
      }
      saveState();

      document.getElementById('editor-view')?.classList.add('hidden');
      document.getElementById('home-view')?.classList.remove('hidden');

      if (typeof renderHomeView === 'function') {
        renderHomeView();
      }
    }

    /**
     * 編集モードを切り替える
     * @param {'view'|'pointer'|'pen'|'eraser'|'select'|'text'|'move'} tool
     */
    function setEditorActiveTool(tool) {
      AppState.editorUi.activeTool = tool;
      if (tool !== 'move') {
        EditorRuntime.selectedMoveObjId = null;
      }
      saveState();
      renderEditorToolbar();
      renderEditorCanvas();

      if (typeof onEditorToolChanged === 'function') {
        onEditorToolChanged(tool);
      }
    }

    /**
     * 1. 最近使ったノートのタブバーを描画する
     */
    function renderEditorTabBar() {
      const wrap = document.getElementById('editor-tab-bar-wrap');
      if (!wrap) return;

      const showTabs = Boolean(AppState.systemOptions.showRecentTabs);
      wrap.classList.toggle('hidden', !showTabs);
      if (!showTabs) return;

      // 存在するノートIDのみ保持
      AppState.editorUi.openTabIds = (AppState.editorUi.openTabIds || []).filter((id) => Boolean(findNoteById(id)));
      const activeNote = getActiveEditorNote();
      if (activeNote && !AppState.editorUi.openTabIds.includes(activeNote.id)) {
        AppState.editorUi.openTabIds.unshift(activeNote.id);
      }

      wrap.innerHTML = '';

      AppState.editorUi.openTabIds.forEach((tabNoteId) => {
        const note = findNoteById(tabNoteId);
        if (!note) return;

        const isActive = note.id === AppState.editorUi.activeNoteId;
        const tabEl = document.createElement('div');
        tabEl.className = `editor-tab-item ${isActive ? 'is-active' : ''}`;
        tabEl.setAttribute('role', 'tab');
        tabEl.setAttribute('aria-selected', isActive ? 'true' : 'false');
        tabEl.title = note.title;

        tabEl.innerHTML = `
          <button type="button" class="editor-tab-close" data-close-tab="${note.id}" title="タブを閉じる" aria-label="タブを閉じる">
            <span class="material-symbols-outlined" style="font-size: 14px;">close</span>
          </button>
          <span class="truncate flex-1 pr-3">${note.title}</span>
          ${note.isSharedLesson ? '<span class="material-symbols-outlined editor-tab-shared-badge" title="共有授業ノート">groups</span>' : ''}
        `;

        tabEl.addEventListener('click', () => {
          if (note.id === AppState.editorUi.activeNoteId) return;
          AppState.editorUi.activeNoteId = note.id;
          AppState.editorUi.activePageIndex = 0;
          EditorRuntime.selectedMoveObjId = null;
          saveState();
          renderEditorAll();
          updateUndoRedoButtons();
        });

        tabEl.querySelector('[data-close-tab]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = AppState.editorUi.openTabIds.indexOf(note.id);
          if (idx >= 0) {
            AppState.editorUi.openTabIds.splice(idx, 1);
          }
          if (AppState.editorUi.openTabIds.length === 0) {
            closeStep3NoteEditor();
            return;
          }
          if (note.id === AppState.editorUi.activeNoteId) {
            AppState.editorUi.activeNoteId = AppState.editorUi.openTabIds[Math.max(0, idx - 1)] || AppState.editorUi.openTabIds[0];
            AppState.editorUi.activePageIndex = 0;
          }
          saveState();
          renderEditorAll();
          updateUndoRedoButtons();
        });

        wrap.appendChild(tabEl);
      });
    }

    /**
     * 2. M3 メインツールバー・ページ表示・ズーム表示・カーソル状態を同期する
     */
    function renderEditorToolbar() {
      const note = getActiveEditorNote();
      const activeTool = AppState.editorUi.activeTool || 'view';

      const titleEl = document.getElementById('editor-note-title');
      if (titleEl && note) {
        titleEl.textContent = note.title;
      }

      // 7モードボタンのアクティブ状態
      document.querySelectorAll('#editor-mode-bar [data-editor-tool]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.editorTool === activeTool);
      });

      // ビューポートのカーソルクラス反映
      const vp = document.getElementById('editor-viewport');
      if (vp) {
        vp.classList.remove(
          'cursor-grab',
          'cursor-grabbing',
          'cursor-laser',
          'cursor-move',
          'cursor-pen',
          'cursor-eraser',
          'cursor-select'
        );
        if (activeTool === 'view') vp.classList.add('cursor-grab');
        else if (activeTool === 'pointer') vp.classList.add('cursor-laser');
        else if (activeTool === 'move') vp.classList.add('cursor-move');
        else if (activeTool === 'pen') vp.classList.add('cursor-pen');
        else if (activeTool === 'eraser') vp.classList.add('cursor-eraser');
        else if (activeTool === 'select') vp.classList.add('cursor-select');
      }

      // 右メニュー内ラベルの同期
      const submitLabel = document.getElementById('right-menu-submit-label');
      if (submitLabel && note) {
        submitLabel.textContent = note.submitted ? '提出を取り消す（提出済）' : 'ノートを提出する';
      }
      const tabsLabel = document.getElementById('right-menu-tabs-label');
      if (tabsLabel) {
        tabsLabel.textContent = AppState.systemOptions.showRecentTabs ? 'タブバーを非表示にする' : 'タブバーを表示する';
      }

      // ページインジケーター＆前後ボタン
      const totalPages = note?.pages?.length || 1;
      const curIdx = Math.min(AppState.editorUi.activePageIndex || 0, totalPages - 1);
      const indEl = document.getElementById('editor-page-indicator');
      if (indEl) indEl.textContent = `${curIdx + 1}/${totalPages}`;

      const prevBtn = document.getElementById('btn-page-prev');
      const nextBtn = document.getElementById('btn-page-next');
      if (prevBtn) prevBtn.disabled = curIdx <= 0;
      if (nextBtn) nextBtn.disabled = curIdx >= totalPages - 1;

      // ズーム率表示
      const zoomResetBtn = document.getElementById('btn-zoom-reset');
      if (zoomResetBtn) {
        zoomResetBtn.textContent = `${Math.round((AppState.editorUi.zoom || 1) * 100)}%`;
      }

      // 全画面アイコン
      const fsIcon = document.getElementById('icon-editor-fullscreen');
      if (fsIcon) {
        fsIcon.textContent = document.fullscreenElement ? 'close_fullscreen' : 'open_in_full';
      }

      updateUndoRedoButtons();
    }

    /**
     * 3. 用紙テンプレート6種（白紙・横罫線・5mm方眼・ドット方眼・五線譜・縦書き原稿用紙）を描画
     * @param {CanvasRenderingContext2D} ctx
     * @param {number} w
     * @param {number} h
     * @param {Object} paper
     */
    function renderPaperTemplate(ctx, w, h, paper = {}) {
      const tpl = paper.template || 'plain';
      const bg = paper.color || '#FFFFFF';

      ctx.save();
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      if (tpl === 'ruled') {
        // 横罫線（ノート）
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.26)';
        ctx.lineWidth = 1;
        for (let y = 64; y < h - 32; y += 28) {
          ctx.beginPath();
          ctx.moveTo(36, y);
          ctx.lineTo(w - 36, y);
          ctx.stroke();
        }
        // 左マージン赤線
        ctx.strokeStyle = 'rgba(211, 47, 47, 0.22)';
        ctx.beginPath();
        ctx.moveTo(64, 36);
        ctx.lineTo(64, h - 36);
        ctx.stroke();
      } else if (tpl === 'grid') {
        // 5mm方眼（約20px間隔、5マスごと濃線）
        const step = 20;
        for (let x = step, idx = 1; x < w; x += step, idx++) {
          ctx.strokeStyle = idx % 5 === 0 ? 'rgba(71, 85, 105, 0.24)' : 'rgba(100, 116, 139, 0.14)';
          ctx.lineWidth = idx % 5 === 0 ? 1 : 0.75;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
        for (let y = step, idx = 1; y < h; y += step, idx++) {
          ctx.strokeStyle = idx % 5 === 0 ? 'rgba(71, 85, 105, 0.24)' : 'rgba(100, 116, 139, 0.14)';
          ctx.lineWidth = idx % 5 === 0 ? 1 : 0.75;
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      } else if (tpl === 'dot') {
        // ドット方眼
        const step = 24;
        ctx.fillStyle = 'rgba(100, 116, 139, 0.36)';
        for (let x = step; x < w; x += step) {
          for (let y = step; y < h; y += step) {
            ctx.beginPath();
            ctx.arc(x, y, 1.35, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (tpl === 'music') {
        // 五線譜
        ctx.strokeStyle = 'rgba(51, 65, 85, 0.45)';
        ctx.lineWidth = 1;
        const marginX = 44;
        const lineGap = 8;
        const staveGap = 78;
        for (let topY = 66; topY + lineGap * 4 < h - 40; topY += staveGap) {
          for (let i = 0; i < 5; i++) {
            const y = topY + i * lineGap;
            ctx.beginPath();
            ctx.moveTo(marginX, y);
            ctx.lineTo(w - marginX, y);
            ctx.stroke();
          }
          // 小節の両端縦線
          ctx.beginPath();
          ctx.moveTo(marginX, topY);
          ctx.lineTo(marginX, topY + lineGap * 4);
          ctx.moveTo(w - marginX, topY);
          ctx.lineTo(w - marginX, topY + lineGap * 4);
          ctx.stroke();
        }
      } else if (tpl === 'genko') {
        // 縦書き原稿用紙（緑系の罫線・20行×20字相当のマス目＋中央魚尾）
        const marginX = 38;
        const marginY = 44;
        const innerW = w - marginX * 2;
        const innerH = h - marginY * 2;
        const cols = 16;
        const rows = 20;
        const colW = innerW / cols;
        const rowH = innerH / rows;

        ctx.strokeStyle = 'rgba(46, 125, 50, 0.34)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(marginX, marginY, innerW, innerH);

        ctx.lineWidth = 0.8;
        for (let c = 1; c < cols; c++) {
          const x = marginX + c * colW;
          ctx.beginPath();
          ctx.moveTo(x, marginY);
          ctx.lineTo(x, marginY + innerH);
          ctx.stroke();

          // 行間ガイド（偶数境界に細い複線風）
          if (c % 2 === 0) {
            ctx.strokeStyle = 'rgba(46, 125, 50, 0.16)';
            ctx.beginPath();
            ctx.moveTo(x + 2, marginY);
            ctx.lineTo(x + 2, marginY + innerH);
            ctx.stroke();
            ctx.strokeStyle = 'rgba(46, 125, 50, 0.34)';
          }
        }
        for (let r = 1; r < rows; r++) {
          const y = marginY + r * rowH;
          ctx.beginPath();
          ctx.moveTo(marginX, y);
          ctx.lineTo(marginX + innerW, y);
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    /**
     * 動かすモードで選択中オブジェクトに選択枠を描画するヘルパー
     */
    function drawMoveSelectionFrameIfNeeded(ctx, objId, x, y, w, h) {
      if (AppState.editorUi.activeTool !== 'move' || EditorRuntime.selectedMoveObjId !== objId) return;
      ctx.save();
      ctx.strokeStyle = '#1976D2';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(x - 4, y - 4, w + 8, h + 8);
      ctx.setLineDash([]);
      ctx.fillStyle = '#FFFFFF';
      [
        [x - 4, y - 4],
        [x + w + 4, y - 4],
        [x - 4, y + h + 4],
        [x + w + 4, y + h + 4],
      ].forEach(([cx, cy]) => {
        ctx.beginPath();
        ctx.arc(cx, cy, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
      ctx.restore();
    }

    /**
     * メイン用紙＆全オブジェクトを高解像度 Canvas に描画する
     */
    /**
     * 【修正】空の文字ボックスの自動削除
     * 編集中（文字モードで選択中）以外の、内容が空のテキストボックスを破棄する。
     * 実機 ClassRoom と同様、文字を入力せずに別操作へ移ると空枠は残らない。
     */
    function pruneEmptyTextBoxes() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page || !Array.isArray(page.texts) || page.texts.length === 0) return false;
      const editingId =
        typeof Step5State !== 'undefined' && AppState.editorUi.activeTool === 'text'
          ? Step5State.selectedTextId
          : null;
      const before = page.texts.length;
      page.texts = page.texts.filter((t) => {
        const empty = !String(t.content || '').trim();
        return !(empty && t.id !== editingId);
      });
      if (page.texts.length !== before) {
        if (typeof Step5State !== 'undefined' && Step5State.selectedTextId &&
            !page.texts.some((t) => t.id === Step5State.selectedTextId)) {
          Step5State.selectedTextId = null;
        }
        saveState();
        return true;
      }
      return false;
    }

    function renderEditorCanvas() {
      pruneEmptyTextBoxes();
      const page = getActiveEditorPage();
      const stage = document.getElementById('editor-paper-stage');
      const mainCanvas = document.getElementById('editor-main-canvas');
      const overlayCanvas = document.getElementById('editor-overlay-canvas');
      const laserCanvas = document.getElementById('editor-laser-canvas');
      if (!page || !stage || !mainCanvas || !laserCanvas) return;

      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const zoom = AppState.editorUi.zoom || 1.0;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);

      // ステージの表示サイズ（ズーム反映）
      const displayW = Math.round(baseW * zoom);
      const displayH = Math.round(baseH * zoom);
      stage.style.width = `${displayW}px`;
      stage.style.height = `${displayH}px`;

      // 高解像度キャンバス内部ピクセル設定
      const pixelW = Math.round(displayW * dpr);
      const pixelH = Math.round(displayH * dpr);
      if (mainCanvas.width !== pixelW || mainCanvas.height !== pixelH) {
        mainCanvas.width = pixelW;
        mainCanvas.height = pixelH;
      }
      if (overlayCanvas && (overlayCanvas.width !== pixelW || overlayCanvas.height !== pixelH)) {
        overlayCanvas.width = pixelW;
        overlayCanvas.height = pixelH;
      }
      if (laserCanvas.width !== pixelW || laserCanvas.height !== pixelH) {
        laserCanvas.width = pixelW;
        laserCanvas.height = pixelH;
      }

      const ctx = mainCanvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, 0, 0);

      // 1. 用紙テンプレート描画
      renderPaperTemplate(ctx, baseW, baseH, page.paper);

      // 2. 配置画像描画
      (page.images || []).forEach((imgObj) => {
        if (!imgObj.src) return;
        let imgEl = EditorRuntime.imageCache.get(imgObj.src);
        if (!imgEl) {
          imgEl = new Image();
          imgEl.onload = () => renderEditorCanvas();
          imgEl.src = imgObj.src;
          EditorRuntime.imageCache.set(imgObj.src, imgEl);
        }
        if (imgEl.complete && imgEl.naturalWidth > 0) {
          ctx.save();
          ctx.drawImage(imgEl, imgObj.x || 40, imgObj.y || 40, imgObj.width || 200, imgObj.height || 150);
          ctx.restore();
        }
        drawMoveSelectionFrameIfNeeded(ctx, imgObj.id, imgObj.x || 40, imgObj.y || 40, imgObj.width || 200, imgObj.height || 150);
      });

      // 3. 手書きストローク・図形描画（Step 4 のベジェ曲線・図形描画関数を優先利用）
      (page.strokes || []).forEach((stroke) => {
        if (typeof drawStrokeOnContext === 'function') {
          drawStrokeOnContext(ctx, stroke);
        } else if (stroke.points && stroke.points.length >= 2) {
          ctx.save();
          ctx.strokeStyle = stroke.color || '#1C1B1F';
          ctx.globalAlpha = typeof stroke.opacity === 'number' ? stroke.opacity : 1;
          ctx.lineWidth = stroke.width || 2.5;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
          for (let i = 1; i < stroke.points.length; i++) {
            ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
          }
          ctx.stroke();
          ctx.restore();
        }
      });

      // 4. テキスト＆付箋オブジェクト描画
      (page.texts || []).forEach((t) => {
        // Step 5 文字モードで編集中のテキストボックスは DOM レイヤーで描画するためスキップ
        if (
          typeof Step5State !== 'undefined' &&
          AppState.editorUi.activeTool === 'text' &&
          Step5State.selectedTextId === t.id
        ) {
          return;
        }

        const tx = t.x || 40;
        const ty = t.y || 40;
        const tw = t.width || 240;
        const th = t.height || 80;
        const boxStyle = t.boxStyle || (t.isSticky ? 'sticky' : 'transparent');
        const isVertical = t.writingMode === 'vertical-rl';

        ctx.save();
        if (boxStyle === 'sticky') {
          ctx.shadowColor = 'rgba(0,0,0,0.14)';
          ctx.shadowBlur = 8;
          ctx.shadowOffsetY = 3;
          ctx.fillStyle = t.bgColor || '#FFF59D';
          ctx.fillRect(tx, ty, tw, th);
          ctx.shadowColor = 'transparent';
          ctx.strokeStyle = 'rgba(180,150,20,0.35)';
          ctx.lineWidth = 1;
          ctx.strokeRect(tx, ty, tw, th);
        } else if (boxStyle === 'bordered') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(tx, ty, tw, th);
          ctx.strokeStyle = '#49454F';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(tx, ty, tw, th);
        }

        const fontSize = Math.max(10, Number(t.fontSize) || 16);
        const resolvedFamily = (typeof resolveStep5FontFamily === 'function')
          ? resolveStep5FontFamily(t.fontFamily)
          : `"${t.fontFamily || 'Noto Sans JP'}", sans-serif`;
        const fontStyle = `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : '400 '}${fontSize}px ${resolvedFamily}`;
        ctx.font = fontStyle;
        ctx.fillStyle = t.color || '#1C1B1F';
        ctx.textBaseline = 'top';

        const lines = String(t.content || '').split('\n');

        if (isVertical) {
          // 縦書き（右から左へ行を進め、各行を上から下へ描画）
          ctx.textAlign = 'center';
          const colStep = fontSize * 1.48;
          const charStep = fontSize * 1.15;
          let colX = tx + tw - 10 - fontSize * 0.5;
          lines.forEach((line) => {
            let cy = ty + 10;
            for (const ch of Array.from(line)) {
              if (cy + fontSize > ty + th - 6) {
                colX -= colStep;
                cy = ty + 10;
              }
              if (colX < tx + 8) break;
              ctx.fillText(ch, colX, cy);
              cy += charStep;
            }
            colX -= colStep;
          });
        } else {
          const align = t.align || 'left';
          ctx.textAlign = align;
          const drawX = align === 'center' ? tx + tw / 2 : align === 'right' ? tx + tw - 10 : tx + 10;
          const lineHeight = fontSize * 1.48;
          lines.forEach((line, idx) => {
            const ly = ty + 8 + idx * lineHeight;
            ctx.fillText(line, drawX, ly, Math.max(20, tw - 20));

            if (t.underline || t.strike) {
              const mWidth = Math.min(ctx.measureText(line).width, Math.max(20, tw - 20));
              let lineStartX = drawX;
              if (align === 'center') lineStartX = drawX - mWidth / 2;
              else if (align === 'right') lineStartX = drawX - mWidth;

              ctx.strokeStyle = t.color || '#1C1B1F';
              ctx.lineWidth = Math.max(1, fontSize / 14);
              if (t.underline) {
                ctx.beginPath();
                ctx.moveTo(lineStartX, ly + fontSize + 1);
                ctx.lineTo(lineStartX + mWidth, ly + fontSize + 1);
                ctx.stroke();
              }
              if (t.strike) {
                ctx.beginPath();
                ctx.moveTo(lineStartX, ly + fontSize * 0.55);
                ctx.lineTo(lineStartX + mWidth, ly + fontSize * 0.55);
                ctx.stroke();
              }
            }
          });
        }
        ctx.restore();

        drawMoveSelectionFrameIfNeeded(ctx, t.id, tx, ty, tw, th);
      });

      ctx.restore();

      // Step 4 オーバーレイ（選択枠・プレビュー等）を同期再描画
      if (typeof renderStep4Overlay === 'function') {
        renderStep4Overlay();
      }

      // Step 5 DOM オブジェクト層（テキストボックス・画像ハンドル・音声メモチップ）を同期再描画
      if (typeof renderStep5ObjectsLayer === 'function') {
        renderStep5ObjectsLayer();
      }

      // Step 6 アシストUI（ポジションマップ・ディテールウィンドウ）を同期再描画
      if (typeof syncStep6AssistVisuals === 'function') {
        syncStep6AssistVisuals();
      }

      // レーザー軌跡があれば再描画
      if (EditorRuntime.laserPoints.length > 0) {
        renderLaserOverlay();
      }
    }

    /**
     * 画面クライアント座標を用紙キャンバス論理座標に変換する
     * @param {number} clientX
     * @param {number} clientY
     * @returns {{ x: number, y: number }}
     */
    function getEditorCanvasCoords(clientX, clientY) {
      const stage = document.getElementById('editor-paper-stage');
      if (!stage) return { x: 0, y: 0 };
      const rect = stage.getBoundingClientRect();
      const zoom = AppState.editorUi.zoom || 1.0;
      return {
        x: (clientX - rect.left) / zoom,
        y: (clientY - rect.top) / zoom,
      };
    }

    /**
     * 4. 指すモード：赤い発光レーザーポインターのフェードアウト描画ループ（約0.7秒）
     */
    function renderLaserOverlay() {
      const laserCanvas = document.getElementById('editor-laser-canvas');
      if (!laserCanvas) return;
      const ctx = laserCanvas.getContext('2d');
      if (!ctx) return;

      const now = performance.now();
      const FADE_MS = 700;

      // 期限切れポイントを除外
      EditorRuntime.laserPoints = EditorRuntime.laserPoints.filter((p) => now - p.t < FADE_MS);

      const zoom = AppState.editorUi.zoom || 1.0;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, laserCanvas.width, laserCanvas.height);

      if (EditorRuntime.laserPoints.length > 0) {
        ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, 0, 0);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        const pts = EditorRuntime.laserPoints;
        for (let i = 1; i < pts.length; i++) {
          const prev = pts[i - 1];
          const curr = pts[i];
          if (curr.breakBefore) continue;
          const age = now - curr.t;
          const alpha = Math.max(0, 1 - age / FADE_MS);

          // 外側の赤いグロー
          ctx.save();
          ctx.strokeStyle = `rgba(255, 23, 68, ${alpha * 0.45})`;
          ctx.shadowColor = 'rgba(255, 23, 68, 0.9)';
          ctx.shadowBlur = 14;
          ctx.lineWidth = 10 * alpha + 2;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();

          // 内側の明るい芯
          ctx.shadowBlur = 0;
          ctx.strokeStyle = `rgba(255, 235, 238, ${alpha * 0.95})`;
          ctx.lineWidth = 3.2 * alpha + 0.8;
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
          ctx.restore();
        }

        // 先端の赤い発光ドット
        const tip = pts[pts.length - 1];
        const tipAlpha = Math.max(0, 1 - (now - tip.t) / FADE_MS);
        ctx.save();
        ctx.shadowColor = '#FF1744';
        ctx.shadowBlur = 16;
        ctx.fillStyle = `rgba(255, 23, 68, ${tipAlpha})`;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(255, 255, 255, ${tipAlpha})`;
        ctx.beginPath();
        ctx.arc(tip.x, tip.y, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();

      if (EditorRuntime.laserPoints.length > 0) {
        EditorRuntime.laserRafId = requestAnimationFrame(renderLaserOverlay);
      } else {
        EditorRuntime.laserRafId = null;
      }
    }

    function ensureLaserLoopRunning() {
      if (!EditorRuntime.laserRafId) {
        EditorRuntime.laserRafId = requestAnimationFrame(renderLaserOverlay);
      }
    }

    /**
     * 動かすモード用：指定座標にあるオブジェクト（テキスト/付箋・画像）をヒットテスト
     */
    function hitTestMovableObject(pt) {
      const page = getActiveEditorPage();
      if (!page) return null;

      // テキスト＆付箋（最前面から逆順チェック）
      const texts = page.texts || [];
      for (let i = texts.length - 1; i >= 0; i--) {
        const t = texts[i];
        const x = t.x || 40;
        const y = t.y || 40;
        const w = t.width || 240;
        const h = t.height || 80;
        if (pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h) {
          return { kind: 'text', obj: t, origX: x, origY: y };
        }
      }

      // 画像
      const images = page.images || [];
      for (let i = images.length - 1; i >= 0; i--) {
        const img = images[i];
        const x = img.x || 40;
        const y = img.y || 40;
        const w = img.width || 200;
        const h = img.height || 150;
        if (pt.x >= x && pt.x <= x + w && pt.y >= y && pt.y <= y + h) {
          return { kind: 'image', obj: img, origX: x, origY: y };
        }
      }

      return null;
    }

    /**
     * キャンバスビューポートの統合 PointerDown ハンドラ
     */
    function handleEditorPointerDown(e) {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const vp = document.getElementById('editor-viewport');
      const tool = AppState.editorUi.activeTool || 'view';

      // Step 4 / Step 5 のモードハンドラが登録されていれば委譲
      if ((tool === 'pen' || tool === 'eraser' || tool === 'select') && typeof handleStep4PointerDown === 'function') {
        handleStep4PointerDown(e);
        return;
      }
      if (tool === 'text' && typeof handleStep5PointerDown === 'function') {
        handleStep5PointerDown(e);
        return;
      }

      if (tool === 'view') {
        EditorRuntime.isPanning = true;
        EditorRuntime.panStartClientX = e.clientX;
        EditorRuntime.panStartClientY = e.clientY;
        EditorRuntime.panStartScrollLeft = vp.scrollLeft;
        EditorRuntime.panStartScrollTop = vp.scrollTop;
        vp.classList.add('cursor-grabbing');
        try { vp.setPointerCapture(e.pointerId); } catch (_) {}
      } else if (tool === 'pointer') {
        const pt = getEditorCanvasCoords(e.clientX, e.clientY);
        EditorRuntime.isLaserActive = true;
        EditorRuntime.laserPoints.push({ x: pt.x, y: pt.y, t: performance.now(), breakBefore: true });
        try { vp.setPointerCapture(e.pointerId); } catch (_) {}
        ensureLaserLoopRunning();
      } else if (tool === 'move') {
        const pt = getEditorCanvasCoords(e.clientX, e.clientY);
        const hit = hitTestMovableObject(pt);
        if (hit) {
          const page = getActiveEditorPage();
          EditorRuntime.selectedMoveObjId = hit.obj.id;
          EditorRuntime.movingTarget = hit;
          EditorRuntime.moveStartCanvasX = pt.x;
          EditorRuntime.moveStartCanvasY = pt.y;
          EditorRuntime.movePreSnapshot = page ? deepClone(page) : null;
          EditorRuntime.moveDidDrag = false;
          try { vp.setPointerCapture(e.pointerId); } catch (_) {}
          renderEditorCanvas();
        } else {
          EditorRuntime.selectedMoveObjId = null;
          EditorRuntime.isPanning = true;
          EditorRuntime.panStartClientX = e.clientX;
          EditorRuntime.panStartClientY = e.clientY;
          EditorRuntime.panStartScrollLeft = vp.scrollLeft;
          EditorRuntime.panStartScrollTop = vp.scrollTop;
          vp.classList.add('cursor-grabbing');
          try { vp.setPointerCapture(e.pointerId); } catch (_) {}
          renderEditorCanvas();
        }
      }
    }

    /**
     * キャンバスビューポートの統合 PointerMove ハンドラ
     */
    function handleEditorPointerMove(e) {
      const vp = document.getElementById('editor-viewport');
      const tool = AppState.editorUi.activeTool || 'view';

      if ((tool === 'pen' || tool === 'eraser' || tool === 'select') && typeof handleStep4PointerMove === 'function') {
        handleStep4PointerMove(e);
        return;
      }
      if (tool === 'text' && typeof handleStep5PointerMove === 'function') {
        handleStep5PointerMove(e);
        return;
      }

      if (EditorRuntime.isPanning) {
        const dx = e.clientX - EditorRuntime.panStartClientX;
        const dy = e.clientY - EditorRuntime.panStartClientY;
        vp.scrollLeft = EditorRuntime.panStartScrollLeft - dx;
        vp.scrollTop = EditorRuntime.panStartScrollTop - dy;
      } else if (tool === 'pointer' && EditorRuntime.isLaserActive) {
        const pt = getEditorCanvasCoords(e.clientX, e.clientY);
        EditorRuntime.laserPoints.push({ x: pt.x, y: pt.y, t: performance.now() });
        ensureLaserLoopRunning();
      } else if (tool === 'move' && EditorRuntime.movingTarget) {
        const pt = getEditorCanvasCoords(e.clientX, e.clientY);
        const dx = pt.x - EditorRuntime.moveStartCanvasX;
        const dy = pt.y - EditorRuntime.moveStartCanvasY;
        if (Math.hypot(dx, dy) > 1.5) {
          EditorRuntime.moveDidDrag = true;
        }
        EditorRuntime.movingTarget.obj.x = Math.round(EditorRuntime.movingTarget.origX + dx);
        EditorRuntime.movingTarget.obj.y = Math.round(EditorRuntime.movingTarget.origY + dy);
        renderEditorCanvas();
      }
    }

    /**
     * キャンバスビューポートの統合 PointerUp / PointerCancel ハンドラ
     */
    function handleEditorPointerUp(e) {
      const vp = document.getElementById('editor-viewport');
      const tool = AppState.editorUi.activeTool || 'view';

      if ((tool === 'pen' || tool === 'eraser' || tool === 'select') && typeof handleStep4PointerUp === 'function') {
        handleStep4PointerUp(e);
        return;
      }
      if (tool === 'text' && typeof handleStep5PointerUp === 'function') {
        handleStep5PointerUp(e);
        return;
      }

      if (EditorRuntime.isPanning) {
        EditorRuntime.isPanning = false;
        vp?.classList.remove('cursor-grabbing');
      }

      if (EditorRuntime.isLaserActive) {
        EditorRuntime.isLaserActive = false;
      }

      if (EditorRuntime.movingTarget) {
        if (EditorRuntime.moveDidDrag && EditorRuntime.movePreSnapshot) {
          pushEditorUndoSnapshot(EditorRuntime.movePreSnapshot);
          const note = getActiveEditorNote();
          if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
        }
        EditorRuntime.movingTarget = null;
        EditorRuntime.movePreSnapshot = null;
        EditorRuntime.moveDidDrag = false;
      }

      if (vp) {
        try { vp.releasePointerCapture(e.pointerId); } catch (_) {}
      }
    }

    /**
     * ズーム倍率を変更（50% 〜 300%）
     */
    function setEditorZoom(nextZoom) {
      const clamped = Math.max(0.5, Math.min(3.0, Math.round(nextZoom * 100) / 100));
      AppState.editorUi.zoom = clamped;
      saveState();
      renderEditorToolbar();
      renderEditorCanvas();
    }

    /**
     * 新規ページを現在ノートの末尾に追加して切り替え
     */
    function addNewPageToActiveNote() {
      const note = getActiveEditorNote();
      const curPage = getActiveEditorPage();
      if (!note) return;

      const paperCopy = curPage?.paper ? deepClone(curPage.paper) : {};
      note.pages.push(createEmptyPage(paperCopy));
      AppState.editorUi.activePageIndex = note.pages.length - 1;
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorAll();
      showSnackbar(`ページ ${note.pages.length} を追加しました`);
    }

    /**
     * 付箋を現在ページに追加
     */
    function addStickyNoteToActivePage() {
      if (typeof addYellowStickyNoteStep5 === 'function') {
        addYellowStickyNoteStep5();
        return;
      }
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page) return;

      pushEditorUndoSnapshot();
      const offset = (page.texts.length % 5) * 24;

      const sticky = {
        id: generateId('sticky'),
        isSticky: true,
        boxStyle: 'sticky',
        bgColor: '#FFF59D',
        x: 72 + offset,
        y: 88 + offset,
        width: 210,
        height: 120,
        content: 'メモ付箋',
        fontFamily: 'UDデジタル教科書体 ProN',
        fontSize: 15,
        color: '#1C1B1F',
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        align: 'left',
        writingMode: 'horizontal-tb',
      };

      page.texts.push(sticky);
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      EditorRuntime.selectedMoveObjId = sticky.id;
      saveState();
      setEditorActiveTool('move');
      showSnackbar('付箋を追加しました');
    }

    /**
     * ページ一覧・追加・切替・削除モーダルを開いて描画
     */
    function openEditorPageManagerModal() {
      const modal = document.getElementById('editor-page-modal');
      if (!modal) return;
      modal.classList.remove('hidden');
      renderEditorPageModalGrid();
    }

    function renderEditorPageModalGrid() {
      const grid = document.getElementById('editor-page-modal-grid');
      const note = getActiveEditorNote();
      if (!grid || !note) return;

      grid.innerHTML = '';
      note.pages.forEach((pg, idx) => {
        const isActive = idx === AppState.editorUi.activePageIndex;
        const card = document.createElement('div');
        card.className = 'm3-card p-2.5 flex flex-col gap-2 cursor-pointer relative';
        if (isActive) {
          card.style.borderColor = 'var(--md-primary)';
          card.style.boxShadow = '0 0 0 2px color-mix(in srgb, var(--md-primary) 26%, transparent)';
        }

        const isLand = pg.paper?.orientation === 'landscape';
        const cw = isLand ? 168 : 126;
        const ch = isLand ? 120 : 168;

        card.innerHTML = `
          <div class="w-full h-[142px] flex items-center justify-center rounded-lg overflow-hidden"
               style="background-color: var(--md-surface-container);">
            <canvas width="${cw}" height="${ch}" class="max-w-full max-h-full shadow-sm rounded-sm"></canvas>
          </div>
          <div class="flex items-center justify-between gap-1 px-0.5">
            <span class="text-xs font-bold" style="color: ${isActive ? 'var(--md-primary)' : 'var(--md-on-surface)'};">
              ページ ${idx + 1}
            </span>
            ${note.pages.length > 1 ? `
              <button type="button"
                      class="w-7 h-7 rounded-full inline-flex items-center justify-center border-0 bg-transparent cursor-pointer"
                      style="color: var(--md-error);"
                      data-del-page-idx="${idx}"
                      title="このページを削除">
                <span class="material-symbols-outlined" style="font-size: 17px;">delete</span>
              </button>
            ` : ''}
          </div>
        `;

        // サムネイル簡易描画
        const c = card.querySelector('canvas');
        const cctx = c?.getContext('2d');
        if (c && cctx) {
          const { width: bw, height: bh } = getPageLogicalSize(pg);
          cctx.save();
          cctx.scale(c.width / bw, c.height / bh);
          renderPaperTemplate(cctx, bw, bh, pg.paper);

          // ストローク簡易プレビュー
          (pg.strokes || []).forEach((s) => {
            if (typeof drawStrokeOnContext === 'function') {
              drawStrokeOnContext(cctx, s);
            } else if (s.points && s.points.length >= 2) {
              cctx.strokeStyle = s.color || '#1C1B1F';
              cctx.lineWidth = s.width || 2;
              cctx.beginPath();
              cctx.moveTo(s.points[0].x, s.points[0].y);
              for (let i = 1; i < s.points.length; i++) cctx.lineTo(s.points[i].x, s.points[i].y);
              cctx.stroke();
            }
          });
          cctx.restore();
        }

        card.addEventListener('click', () => {
          AppState.editorUi.activePageIndex = idx;
          saveState();
          document.getElementById('editor-page-modal')?.classList.add('hidden');
          renderEditorAll();
          updateUndoRedoButtons();
        });

        card.querySelector('[data-del-page-idx]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (note.pages.length <= 1) return;
          note.pages.splice(idx, 1);
          if (AppState.editorUi.activePageIndex >= note.pages.length) {
            AppState.editorUi.activePageIndex = note.pages.length - 1;
          }
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
          renderEditorAll();
          renderEditorPageModalGrid();
          showSnackbar(`ページ ${idx + 1} を削除しました`);
        });

        grid.appendChild(card);
      });
    }

    /**
     * 用紙設定モーダルを開いて現在ページの設定を同期
     */
    function openEditorPaperSettingsModal() {
      const modal = document.getElementById('editor-paper-modal');
      if (!modal) return;
      modal.classList.remove('hidden');
      syncPaperModalSelectionUI();
    }

    function syncPaperModalSelectionUI() {
      const page = getActiveEditorPage();
      if (!page) return;
      const paper = page.paper || { template: 'plain', color: '#FFFFFF', orientation: 'portrait' };

      document.querySelectorAll('#paper-template-grid [data-paper-tpl]').forEach((btn) => {
        const isActive = btn.dataset.paperTpl === paper.template;
        btn.style.borderColor = isActive ? 'var(--md-primary)' : 'var(--md-outline-variant)';
        btn.style.backgroundColor = isActive ? 'var(--md-secondary-container)' : 'var(--md-surface-container-low)';
      });

      document.querySelectorAll('#paper-color-list [data-paper-color]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.paperColor.toLowerCase() === (paper.color || '#FFFFFF').toLowerCase());
      });

      document.querySelectorAll('#paper-orientation-segment [data-paper-orient]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.paperOrient === paper.orientation);
      });
    }

    /**
     * 現在ページを PNG 画像としてダウンロード保存
     */
    function exportCurrentPageAsPng() {
      const note = getActiveEditorNote();
      const canvas = document.getElementById('editor-main-canvas');
      if (!note || !canvas) return;
      try {
        const link = document.createElement('a');
        link.download = `${note.title}_p${(AppState.editorUi.activePageIndex || 0) + 1}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        showSnackbar('現在ページを PNG 画像として保存しました');
      } catch (err) {
        console.error('[Export PNG Error]', err);
        showSnackbar('PNG の書き出しに失敗しました');
      }
    }

    /**
     * エディタ画面全体（タブバー・ツールバー・サブバー・キャンバス・アシストUI）を再描画
     */
    function renderEditorAll() {
      renderEditorTabBar();
      renderEditorToolbar();
      if (typeof renderStep4Subbar === 'function') renderStep4Subbar();
      if (typeof renderStep5Toolbars === 'function') renderStep5Toolbars();
      renderEditorCanvas();
      if (typeof syncStep6AssistUi === 'function') syncStep6AssistUi();
    }

    /**
     * Step 3 エディタ画面の初期化＆イベントバインド
     */
    function initStep3Editor() {
      const editorView = document.getElementById('editor-view');
      if (!editorView || editorView.dataset.bound === 'true') return;
      editorView.dataset.bound = 'true';

      // ＜ 閉じるボタン（ホームへ戻る）
      document.getElementById('btn-editor-close')?.addEventListener('click', closeStep3NoteEditor);

      // ノートタイトルのインライン編集
      const titleSpan = document.getElementById('editor-note-title');
      const titleInput = document.getElementById('editor-note-title-input');
      if (titleSpan && titleInput) {
        const commitTitleEdit = () => {
          const note = getActiveEditorNote();
          const nextTitle = titleInput.value.trim();
          titleInput.classList.add('hidden');
          titleSpan.classList.remove('hidden');
          if (note && nextTitle && nextTitle !== note.title) {
            note.title = nextTitle;
            note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
            saveState();
            renderEditorTabBar();
            renderEditorToolbar();
            showSnackbar(`ノート名を「${nextTitle}」に変更しました`);
          }
        };

        titleSpan.addEventListener('click', () => {
          const note = getActiveEditorNote();
          if (!note) return;
          titleInput.value = note.title;
          titleSpan.classList.add('hidden');
          titleInput.classList.remove('hidden');
          titleInput.focus();
          titleInput.select();
        });

        titleInput.addEventListener('blur', commitTitleEdit);
        titleInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            titleInput.blur();
          } else if (e.key === 'Escape') {
            titleInput.classList.add('hidden');
            titleSpan.classList.remove('hidden');
          }
        });
      }

      // ＋ 挿入・用紙ドロップダウン＆≡ 右メニュー参照
      const insertBtn = document.getElementById('btn-editor-insert');
      const insertMenu = document.getElementById('editor-insert-menu');
      const rightBtn = document.getElementById('btn-editor-right-menu');
      const rightMenu = document.getElementById('editor-right-dropdown');

      insertBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        EditorRuntime.rightMenuOpen = false;
        rightMenu?.classList.add('hidden');
        EditorRuntime.insertMenuOpen = !EditorRuntime.insertMenuOpen;
        insertMenu?.classList.toggle('hidden', !EditorRuntime.insertMenuOpen);
      });

      insertMenu?.querySelectorAll('[data-insert-action]').forEach((item) => {
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          const action = item.dataset.insertAction;
          EditorRuntime.insertMenuOpen = false;
          insertMenu.classList.add('hidden');

          if (action === 'new-page') {
            addNewPageToActiveNote();
          } else if (action === 'insert-image') {
            document.getElementById('editor-image-file-input')?.click();
          } else if (action === 'add-sticky') {
            addStickyNoteToActivePage();
          } else if (action === 'record-audio') {
            if (typeof startStep5AudioRecording === 'function') {
              startStep5AudioRecording();
            }
          } else if (action === 'paper-settings') {
            openEditorPaperSettingsModal();
          }
        });
      });

      // 画像ファイル挿入処理（システムオプション「画像の追加時に画質を選択」連動）
      document.getElementById('editor-image-file-input')?.addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;

        const insertWithQuality = (qualityKey) => {
          const reader = new FileReader();
          reader.onload = () => {
            const note = getActiveEditorNote();
            const page = getActiveEditorPage();
            if (!note || !page) return;
            const img = new Image();
            img.onload = () => {
              let finalSrc = reader.result;
              try {
                const maxSide =
                  qualityKey === 'high' ? 1400 :
                  qualityKey === 'low' ? 480 :
                  (AppState.systemOptions.exportHighResolutionImage ? 1200 : 800);
                const jpegQuality = qualityKey === 'high' ? 0.92 : qualityKey === 'low' ? 0.72 : 0.85;
                if (img.naturalWidth > maxSide || img.naturalHeight > maxSide) {
                  const ratio = Math.min(maxSide / img.naturalWidth, maxSide / img.naturalHeight);
                  const off = document.createElement('canvas');
                  off.width = Math.round(img.naturalWidth * ratio);
                  off.height = Math.round(img.naturalHeight * ratio);
                  const octx = off.getContext('2d');
                  octx.drawImage(img, 0, 0, off.width, off.height);
                  finalSrc = off.toDataURL('image/jpeg', jpegQuality);
                }
              } catch (_) {
                finalSrc = reader.result;
              }

              const maxW = 280;
              const scale = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
              const w = Math.max(80, Math.round(img.naturalWidth * scale));
              const h = Math.max(60, Math.round(img.naturalHeight * scale));
              const offset = ((page.images || []).length % 4) * 20;
              pushEditorUndoSnapshot();
              const imgObj = {
                id: generateId('img'),
                x: 80 + offset,
                y: 100 + offset,
                width: w,
                height: h,
                src: finalSrc,
                rotation: 0,
              };
              page.images.push(imgObj);
              EditorRuntime.imageCache.set(imgObj.src, img);
              EditorRuntime.selectedMoveObjId = imgObj.id;
              if (typeof Step5State !== 'undefined') {
                Step5State.selectedImageId = imgObj.id;
                Step5State.selectedTextId = null;
              }
              note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
              saveState();
              setEditorActiveTool('move');
              showSnackbar('画像を配置しました（ドラッグで移動・ハンドルでサイズ変更・×で削除できます）');
            };
            img.src = reader.result;
          };
          reader.readAsDataURL(file);
        };

        if (AppState.systemOptions.selectImageQualityOnAdd && typeof openStep6ImageQualityModal === 'function') {
          openStep6ImageQualityModal(insertWithQuality);
        } else {
          insertWithQuality(AppState.systemOptions.exportHighResolutionImage ? 'high' : 'medium');
        }
      });

      // 中央7モード切替ボタン
      document.querySelectorAll('#editor-mode-bar [data-editor-tool]').forEach((btn) => {
        btn.addEventListener('click', () => {
          setEditorActiveTool(btn.dataset.editorTool);
        });
      });

      // Undo / Redo ボタン
      document.getElementById('btn-editor-undo')?.addEventListener('click', performEditorUndo);
      document.getElementById('btn-editor-redo')?.addEventListener('click', performEditorRedo);

      // ≡ 右メニュー開閉＆項目処理（Step 6 へ統合委譲）
      rightBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        EditorRuntime.insertMenuOpen = false;
        insertMenu?.classList.add('hidden');
        EditorRuntime.rightMenuOpen = !EditorRuntime.rightMenuOpen;
        rightMenu?.classList.toggle('hidden', !EditorRuntime.rightMenuOpen);
      });

      rightMenu?.querySelectorAll('[data-right-action]').forEach((item) => {
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          const action = item.dataset.rightAction;
          EditorRuntime.rightMenuOpen = false;
          rightMenu.classList.add('hidden');

          if (typeof handleStep6RightMenuAction === 'function') {
            handleStep6RightMenuAction(action);
          }
        });
      });

      // メニュー外クリックでドロップダウンを閉じる
      document.addEventListener('click', () => {
        if (EditorRuntime.insertMenuOpen) {
          EditorRuntime.insertMenuOpen = false;
          insertMenu?.classList.add('hidden');
        }
        if (EditorRuntime.rightMenuOpen) {
          EditorRuntime.rightMenuOpen = false;
          rightMenu?.classList.add('hidden');
        }
      });

      // 全画面表示切替（Fullscreen API）
      document.getElementById('btn-editor-fullscreen')?.addEventListener('click', async () => {
        try {
          if (!document.fullscreenElement) {
            await document.documentElement.requestFullscreen();
          } else {
            await document.exitFullscreen();
          }
        } catch (err) {
          console.warn('[Fullscreen API]', err);
          showSnackbar('このブラウザ環境では全画面切替が制限されています');
        }
      });

      document.addEventListener('fullscreenchange', () => {
        AppState.editorUi.isFullscreen = Boolean(document.fullscreenElement);
        renderEditorToolbar();
      });

      // 左下ページナビゲーション
      document.getElementById('btn-page-prev')?.addEventListener('click', () => {
        if (AppState.editorUi.activePageIndex > 0) {
          AppState.editorUi.activePageIndex -= 1;
          saveState();
          renderEditorAll();
          updateUndoRedoButtons();
        }
      });

      document.getElementById('btn-page-next')?.addEventListener('click', () => {
        const note = getActiveEditorNote();
        if (note && AppState.editorUi.activePageIndex < note.pages.length - 1) {
          AppState.editorUi.activePageIndex += 1;
          saveState();
          renderEditorAll();
          updateUndoRedoButtons();
        }
      });

      document.getElementById('btn-page-manager')?.addEventListener('click', openEditorPageManagerModal);

      // ページ一覧モーダルイベント
      const pageModal = document.getElementById('editor-page-modal');
      document.getElementById('btn-modal-add-page')?.addEventListener('click', () => {
        addNewPageToActiveNote();
        renderEditorPageModalGrid();
      });
      document.getElementById('btn-modal-close-pages')?.addEventListener('click', () => {
        pageModal?.classList.add('hidden');
      });
      pageModal?.addEventListener('click', (e) => {
        if (e.target === pageModal) pageModal.classList.add('hidden');
      });

      // 用紙設定モーダルイベント
      const paperModal = document.getElementById('editor-paper-modal');
      const closePaperModal = () => paperModal?.classList.add('hidden');
      document.getElementById('btn-modal-close-paper')?.addEventListener('click', closePaperModal);
      document.getElementById('btn-modal-done-paper')?.addEventListener('click', closePaperModal);
      paperModal?.addEventListener('click', (e) => {
        if (e.target === paperModal) closePaperModal();
      });

      document.querySelectorAll('#paper-template-grid [data-paper-tpl]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const note = getActiveEditorNote();
          const page = getActiveEditorPage();
          if (!note || !page) return;
          pushEditorUndoSnapshot();
          page.paper.template = btn.dataset.paperTpl;
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
          syncPaperModalSelectionUI();
          renderEditorCanvas();
        });
      });

      document.querySelectorAll('#paper-color-list [data-paper-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const note = getActiveEditorNote();
          const page = getActiveEditorPage();
          if (!note || !page) return;
          pushEditorUndoSnapshot();
          page.paper.color = btn.dataset.paperColor;
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
          syncPaperModalSelectionUI();
          renderEditorCanvas();
        });
      });

      document.querySelectorAll('#paper-orientation-segment [data-paper-orient]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const note = getActiveEditorNote();
          const page = getActiveEditorPage();
          if (!note || !page) return;
          pushEditorUndoSnapshot();
          page.paper.orientation = btn.dataset.paperOrient;
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
          syncPaperModalSelectionUI();
          renderEditorCanvas();
        });
      });

      // ズームボタン（50%〜300%）
      document.getElementById('btn-zoom-out')?.addEventListener('click', () => {
        setEditorZoom((AppState.editorUi.zoom || 1) - 0.15);
      });
      document.getElementById('btn-zoom-in')?.addEventListener('click', () => {
        setEditorZoom((AppState.editorUi.zoom || 1) + 0.15);
      });
      document.getElementById('btn-zoom-reset')?.addEventListener('click', () => {
        setEditorZoom(1.0);
      });

      // ビューポートのポインター＆ホイールズームイベント
      const vp = document.getElementById('editor-viewport');
      if (vp) {
        vp.addEventListener('pointerdown', handleEditorPointerDown);
        vp.addEventListener('pointermove', handleEditorPointerMove);
        vp.addEventListener('pointerup', handleEditorPointerUp);
        vp.addEventListener('pointercancel', handleEditorPointerUp);

        vp.addEventListener('scroll', () => {
          if (typeof updateStep6PositionMap === 'function') {
            updateStep6PositionMap();
          }
        }, { passive: true });

        vp.addEventListener('pointermove', (e) => {
          if (typeof handleStep6HoverMove === 'function') {
            handleStep6HoverMove(e);
          }
        }, { passive: true });

        vp.addEventListener(
          'wheel',
          (e) => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              const delta = e.deltaY < 0 ? 0.1 : -0.1;
              setEditorZoom((AppState.editorUi.zoom || 1) + delta);
            }
          },
          { passive: false }
        );
      }

      // リサイズ時に高解像度キャンバスを再同期
      window.addEventListener('resize', () => {
        if (AppState.currentView === 'editor') {
          renderEditorCanvas();
        }
      });

      // キーボードショートカット（Ctrl/Cmd+Z, Ctrl/Cmd+Y, Ctrl/Cmd+Shift+Z）
      document.addEventListener('keydown', (e) => {
        if (AppState.currentView !== 'editor') return;
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;

        if ((e.ctrlKey || e.metaKey) && !e.altKey) {
          const k = e.key.toLowerCase();
          if (k === 'z' && !e.shiftKey) {
            e.preventDefault();
            performEditorUndo();
          } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
            e.preventDefault();
            performEditorRedo();
          }
        }
      });

      // 前回終了時にエディタ画面だった場合は自動復元
      if (AppState.currentView === 'editor') {
        document.getElementById('home-view')?.classList.add('hidden');
        editorView.classList.remove('hidden');
        renderEditorAll();
      }
    }

