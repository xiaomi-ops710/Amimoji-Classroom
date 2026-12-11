    // === SLOT: STEP 2 ===

    /* =========================================================================
       Step 2: ホーム画面（ボックス管理・階層サイドバー・カレンダー）実装
       ========================================================================= */

    /** Step 2 内部UI状態（永続化不要の一時状態） */
    const Step2Ui = {
      drawerOpenDesktop: true,
      drawerOpenMobile: false,
      searchBarVisible: false,
      sortMenuOpen: false,
      isSyncing: false,
      lastDeletedBackup: null,
    };

    /**
     * 現在日時をフォーマットして返すヘルパー
     * @param {Date} date
     * @returns {{ updatedAt: string, dateKey: string }}
     */
    function formatNowTimestamp(date = new Date()) {
      const y = date.getFullYear();
      const m = String(date.getMonth() + 1).padStart(2, '0');
      const d = String(date.getDate()).padStart(2, '0');
      const hh = String(date.getHours()).padStart(2, '0');
      const mm = String(date.getMinutes()).padStart(2, '0');
      return {
        updatedAt: `${y}/${m}/${d} ${hh}:${mm}`,
        dateKey: `${y}-${m}-${d}`,
      };
    }

    /**
     * 更新日時文字列（YYYY/MM/DD HH:mm）を比較用タイムスタンプに変換
     * @param {string} str
     * @returns {number}
     */
    function parseUpdatedAt(str) {
      if (!str) return 0;
      const normalized = String(str).replace(/\//g, '-').replace(' ', 'T');
      const time = Date.parse(normalized);
      return Number.isNaN(time) ? 0 : time;
    }

    /**
     * ノートエディタを開くエントリポイント
     * Step 3 で `openStep3NoteEditor(noteId)` が定義されていればそちらへ委譲する
     * @param {string} noteId
     */
    function openNoteEditor(noteId) {
      const note = findNoteById(noteId);
      if (!note) {
        showSnackbar('指定されたノートが見つかりません。');
        return;
      }

      AppState.editorUi.activeNoteId = note.id;
      AppState.editorUi.activePageIndex = 0;

      // タブ一覧に含まれていなければ先頭に追加
      if (!AppState.editorUi.openTabIds.includes(note.id)) {
        AppState.editorUi.openTabIds.unshift(note.id);
      }

      if (typeof openStep3NoteEditor === 'function') {
        AppState.currentView = 'editor';
        saveState();
        openStep3NoteEditor(note.id);
      } else {
        // Step 3 未実装時の安全なプレースホルダー動作
        saveState();
        showSnackbar(`「${note.title}」を選択しました（Step 3 のエディタ実装後に開きます）`, {
          duration: 3000,
        });
      }
    }

    /**
     * システムオプションを開くエントリポイント
     * Step 6 で `openStep6SystemOptionsModal()` が定義されていればそちらへ委譲する
     */
    function openSystemOptions() {
      if (typeof openStep6SystemOptionsModal === 'function') {
        openStep6SystemOptionsModal();
      } else {
        showSnackbar('システムオプションは Step 6 で実装されます（右上の赤アイコンでテーマ切替が可能です）', {
          duration: 3400,
        });
      }
    }

    /**
     * クラウド同期アクション（アイコン回転 → 同期完了スナックバー）
     */
    function triggerCloudSync() {
      if (Step2Ui.isSyncing) return;
      Step2Ui.isSyncing = true;

      const iconEl = document.getElementById('icon-cloud-sync');
      if (iconEl) iconEl.classList.add('is-spinning');
      if (typeof showStep6WaitOverlay === 'function' && AppState.systemOptions.showProcessingWait) {
        showStep6WaitOverlay('クラウドと同期中...');
      }

      setTimeout(() => {
        // 未同期ノートをクラウド同期済みに更新
        AppState.notes.forEach((n) => {
          n.cloudSynced = true;
        });
        saveState();

        if (iconEl) iconEl.classList.remove('is-spinning');
        if (typeof hideStep6WaitOverlay === 'function') {
          hideStep6WaitOverlay();
        }
        Step2Ui.isSyncing = false;

        renderHomeView();
        showSnackbar('クラウド同期が完了しました（すべてのノートが最新です）');
      }, 950);
    }

    /**
     * 新規ノートを作成する
     * @param {string|null} customDateKey - カレンダーから日付指定作成する場合の YYYY-MM-DD
     */
    function createNewNote(customDateKey = null) {
      const nowInfo = formatNowTimestamp(new Date());
      const dateKey = customDateKey || nowInfo.dateKey;

      // 保存先フォルダ決定（カレンダーや無効フォルダ選択中はマイボックスへ）
      let targetFolderId = AppState.selectedFolderId;
      const folderNode = findFolderById(targetFolderId);
      if (!folderNode || folderNode.id === 'calendar' || folderNode.disabled) {
        targetFolderId = 'mybox';
      } else if (folderNode.id === 'sharedbox') {
        targetFolderId = 'mybox';
      }

      // 同名タイトルの重複回避
      let baseTitle = dateKey;
      let finalTitle = baseTitle;
      let suffix = 2;
      while (AppState.notes.some((n) => n.title === finalTitle && n.folderId === targetFolderId)) {
        finalTitle = `${baseTitle} (${suffix})`;
        suffix += 1;
      }

      const isShared = targetFolderId.startsWith('shared_');
      const newNote = {
        id: generateId('note'),
        title: finalTitle,
        folderId: targetFolderId,
        updatedAt: nowInfo.updatedAt,
        dateKey,
        cloudSynced: true,
        isSharedLesson: isShared,
        submitted: false,
        pages: [
          createEmptyPage({
            template: 'plain',
            color: '#FFFFFF',
            orientation: 'portrait',
          }),
        ],
      };

      AppState.notes.unshift(newNote);
      saveState();

      renderHomeView();
      showSnackbar(`新規ノート「${newNote.title}」を作成しました`, {
        actionLabel: '開く',
        onAction: () => openNoteEditor(newNote.id),
      });
    }

    /**
     * 選択中ノートを複製する
     */
    function duplicateSelectedNotes() {
      const selectedIds = AppState.homeUi.selectedNoteIds;
      if (!selectedIds.length) {
        showSnackbar('複製するノートを選択してください。');
        return;
      }

      const nowInfo = formatNowTimestamp(new Date());
      const created = [];

      selectedIds.forEach((id) => {
        const src = findNoteById(id);
        if (!src) return;
        const cloned = deepClone(src);
        cloned.id = generateId('note');
        cloned.title = `${src.title} のコピー`;
        cloned.updatedAt = nowInfo.updatedAt;
        cloned.submitted = false;
        cloned.pages = (cloned.pages || []).map((p) => ({ ...p, id: generateId('page') }));
        AppState.notes.unshift(cloned);
        created.push(cloned);
      });

      AppState.homeUi.selectionMode = false;
      AppState.homeUi.selectedNoteIds = [];
      saveState();
      renderHomeView();
      showSnackbar(`${created.length}件のノートを複製しました`);
    }

    /**
     * 選択中ノートを削除する（「元に戻す」スナックバー付き・alert/confirm不使用）
     */
    function deleteSelectedNotes() {
      const selectedIds = [...AppState.homeUi.selectedNoteIds];
      if (!selectedIds.length) {
        showSnackbar('削除するノートを選択してください。');
        return;
      }

      // 元に戻す用にバックアップ
      const removedNotes = AppState.notes.filter((n) => selectedIds.includes(n.id));
      Step2Ui.lastDeletedBackup = deepClone(removedNotes);

      AppState.notes = AppState.notes.filter((n) => !selectedIds.includes(n.id));
      AppState.editorUi.openTabIds = AppState.editorUi.openTabIds.filter((id) => !selectedIds.includes(id));

      AppState.homeUi.selectionMode = false;
      AppState.homeUi.selectedNoteIds = [];
      saveState();
      renderHomeView();

      showSnackbar(`${removedNotes.length}件のノートを削除しました`, {
        duration: 5000,
        actionLabel: '元に戻す',
        onAction: () => {
          if (Array.isArray(Step2Ui.lastDeletedBackup) && Step2Ui.lastDeletedBackup.length > 0) {
            AppState.notes = [...Step2Ui.lastDeletedBackup, ...AppState.notes];
            Step2Ui.lastDeletedBackup = null;
            saveState();
            renderHomeView();
            showSnackbar('削除したノートを復元しました');
          }
        },
      });
    }

    /**
     * 現在選択中のフォルダ・検索条件・ソート条件に合致するノート配列を取得
     * @returns {Array}
     */
    function getFilteredSortedNotes() {
      const selectedId = AppState.selectedFolderId;
      const folderNode = findFolderById(selectedId);
      const allowedFolderIds = folderNode ? collectDescendantFolderIds(folderNode) : [selectedId];

      const query = (AppState.homeUi.searchQuery || '').trim().toLowerCase();

      let list = AppState.notes.filter((note) => {
        if (!allowedFolderIds.includes(note.folderId)) return false;
        if (!query) return true;

        const titleMatch = (note.title || '').toLowerCase().includes(query);
        const dateMatch = (note.dateKey || '').toLowerCase().includes(query)
          || (note.updatedAt || '').toLowerCase().includes(query);
        const textMatch = (note.pages || []).some((page) =>
          (page.texts || []).some((t) => (t.content || '').toLowerCase().includes(query))
        );
        return titleMatch || dateMatch || textMatch;
      });

      const sortBy = AppState.homeUi.sortBy || 'updatedAt';
      const sortOrder = AppState.homeUi.sortOrder || 'desc';

      list.sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'title') {
          cmp = (a.title || '').localeCompare(b.title || '', 'ja');
        } else {
          cmp = parseUpdatedAt(a.updatedAt) - parseUpdatedAt(b.updatedAt);
        }
        return sortOrder === 'asc' ? cmp : -cmp;
      });

      return list;
    }

    /**
     * ノートの1ページ目をキャンバスへ縮小サムネイル描画する
     * @param {HTMLCanvasElement} canvas
     * @param {Object} note
     */
    function drawNoteThumbnail(canvas, note) {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const page = (note.pages && note.pages[0]) ? note.pages[0] : createEmptyPage();
      const paper = page.paper || { template: 'plain', color: '#FFFFFF', orientation: 'portrait' };
      const isLandscape = paper.orientation === 'landscape';

      const w = isLandscape ? 280 : 210;
      const h = isLandscape ? 196 : 276;
      canvas.width = w;
      canvas.height = h;

      // ベース用紙色
      ctx.fillStyle = paper.color || '#FFFFFF';
      ctx.fillRect(0, 0, w, h);

      // 用紙テンプレート描画
      ctx.save();
      if (paper.template === 'ruled') {
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.25)';
        ctx.lineWidth = 1;
        for (let y = 26; y < h - 12; y += 18) {
          ctx.beginPath();
          ctx.moveTo(14, y);
          ctx.lineTo(w - 14, y);
          ctx.stroke();
        }
      } else if (paper.template === 'grid') {
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.20)';
        ctx.lineWidth = 1;
        for (let x = 16; x < w; x += 16) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
        for (let y = 16; y < h; y += 16) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      } else if (paper.template === 'dot') {
        ctx.fillStyle = 'rgba(100, 116, 139, 0.35)';
        for (let x = 16; x < w; x += 18) {
          for (let y = 16; y < h; y += 18) {
            ctx.beginPath();
            ctx.arc(x, y, 1.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (paper.template === 'music') {
        ctx.strokeStyle = 'rgba(71, 85, 105, 0.38)';
        ctx.lineWidth = 0.9;
        for (let stave = 28; stave < h - 30; stave += 46) {
          for (let line = 0; line < 5; line++) {
            const y = stave + line * 5.5;
            ctx.beginPath();
            ctx.moveTo(16, y);
            ctx.lineTo(w - 16, y);
            ctx.stroke();
          }
        }
      }
      ctx.restore();

      // 基準キャンバス（A4想定 600x840 / 840x600）からの縮小率
      const baseW = isLandscape ? 840 : 600;
      const baseH = isLandscape ? 600 : 840;
      const sx = w / baseW;
      const sy = h / baseH;

      // ストローク縮小描画
      if (Array.isArray(page.strokes) && page.strokes.length > 0) {
        ctx.save();
        ctx.scale(sx, sy);
        page.strokes.forEach((stroke) => {
          if (typeof drawStrokeOnContext === 'function') {
            drawStrokeOnContext(ctx, stroke);
          } else if (stroke.points && stroke.points.length >= 2) {
            ctx.save();
            ctx.strokeStyle = stroke.color || '#1C1B1F';
            ctx.globalAlpha = typeof stroke.opacity === 'number' ? stroke.opacity : 1;
            ctx.lineWidth = Math.max(1.5, stroke.width || 2);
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
        ctx.restore();
      }

      // テキスト＆付箋縮小描画
      if (Array.isArray(page.texts) && page.texts.length > 0) {
        ctx.save();
        ctx.scale(sx, sy);
        page.texts.forEach((t) => {
          const tx = t.x || 40;
          const ty = t.y || 40;
          const tw = t.width || 240;
          const th = t.height || 80;
          if (t.isSticky) {
            ctx.fillStyle = t.bgColor || '#FFF59D';
            ctx.fillRect(tx, ty, tw, th);
            ctx.strokeStyle = 'rgba(0,0,0,0.12)';
            ctx.lineWidth = 2;
            ctx.strokeRect(tx, ty, tw, th);
          }
          ctx.fillStyle = t.color || '#1C1B1F';
          const weight = t.bold ? '700 ' : '500 ';
          const size = Math.max(12, t.fontSize || 16);
          ctx.font = `${weight}${size}px "Noto Sans JP", sans-serif`;
          const lines = String(t.content || '').split('\n');
          lines.slice(0, 6).forEach((line, idx) => {
            ctx.fillText(line.slice(0, 28), tx + 8, ty + size + idx * (size * 1.4) + 6, tw - 16);
          });
        });
        ctx.restore();
      }

      // 画像縮小描画
      if (Array.isArray(page.images) && page.images.length > 0) {
        page.images.forEach((imgObj) => {
          if (!imgObj.src) return;
          const img = new Image();
          img.onload = () => {
            ctx.save();
            ctx.scale(sx, sy);
            ctx.drawImage(img, imgObj.x || 40, imgObj.y || 40, imgObj.width || 200, imgObj.height || 150);
            ctx.restore();
          };
          img.src = imgObj.src;
        });
      }
    }

    /**
     * サイドバーのフォルダ階層ツリーを再帰描画する
     */
    function renderSidebarTree() {
      const container = document.getElementById('sidebar-folder-tree');
      if (!container) return;

      const buildBranchHtml = (nodes, depth = 0) => {
        return nodes
          .map((node) => {
            const hasChildren = Array.isArray(node.children) && node.children.length > 0;
            const isExpanded = AppState.expandedFolderIds.includes(node.id);
            const isSelected = AppState.selectedFolderId === node.id;
            const isDisabled = Boolean(node.disabled);
            const padLeft = 10 + depth * 18;

            const caretHtml = hasChildren
              ? `<button type="button"
                         class="m3-tree-caret ${isExpanded ? 'is-expanded' : ''}"
                         data-toggle-folder="${node.id}"
                         aria-label="${node.name}を展開または折りたたみ">
                   <span class="material-symbols-outlined" style="font-size: 18px;">arrow_right</span>
                 </button>`
              : `<span class="w-6 flex-shrink-0"></span>`;

            const iconClass = isSelected ? 'material-symbols-outlined filled' : 'material-symbols-outlined';
            const childrenHtml = hasChildren && isExpanded
              ? `<div class="space-y-0.5">${buildBranchHtml(node.children, depth + 1)}</div>`
              : '';

            return `
              <div>
                <div class="m3-nav-item ${isSelected ? 'is-selected' : ''} ${isDisabled ? 'is-disabled' : ''}"
                     style="padding-left: ${padLeft}px;"
                     data-select-folder="${node.id}"
                     role="button"
                     tabindex="${isDisabled ? '-1' : '0'}"
                     aria-disabled="${isDisabled ? 'true' : 'false'}">
                  ${caretHtml}
                  <span class="${iconClass}" style="font-size: 20px; flex-shrink: 0;">${node.icon || 'folder'}</span>
                  <span class="truncate flex-1">${node.name}</span>
                </div>
                ${childrenHtml}
              </div>
            `;
          })
          .join('');
      };

      container.innerHTML = buildBranchHtml(AppState.folders, 0);

      // 展開／折りたたみトグル
      container.querySelectorAll('[data-toggle-folder]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const fid = btn.dataset.toggleFolder;
          const idx = AppState.expandedFolderIds.indexOf(fid);
          if (idx >= 0) {
            AppState.expandedFolderIds.splice(idx, 1);
          } else {
            AppState.expandedFolderIds.push(fid);
          }
          saveState();
          renderSidebarTree();
        });
      });

      // フォルダ選択
      container.querySelectorAll('[data-select-folder]').forEach((item) => {
        item.addEventListener('click', () => {
          const fid = item.dataset.selectFolder;
          const node = findFolderById(fid);
          if (!node) return;
          if (node.disabled) {
            showSnackbar('「過去のクラスボックス」はアーカイブ済みのため閲覧専用です。');
            return;
          }

          AppState.selectedFolderId = fid;
          AppState.homeUi.selectionMode = false;
          AppState.homeUi.selectedNoteIds = [];
          saveState();

          // モバイル表示時はドロワーを閉じる
          if (window.innerWidth <= 900) {
            Step2Ui.drawerOpenMobile = false;
            syncDrawerVisualState();
          }

          renderHomeView();
        });
      });
    }

    /**
     * ドロワーの開閉ビジュアル状態を同期する
     */
    function syncDrawerVisualState() {
      const drawer = document.getElementById('home-drawer');
      const scrim = document.getElementById('home-drawer-scrim');
      if (!drawer) return;

      const isMobile = window.innerWidth <= 900;
      if (isMobile) {
        drawer.classList.remove('is-collapsed-desktop');
        drawer.classList.toggle('is-open-mobile', Step2Ui.drawerOpenMobile);
        if (scrim) scrim.classList.toggle('hidden', !Step2Ui.drawerOpenMobile);
      } else {
        drawer.classList.remove('is-open-mobile');
        drawer.classList.toggle('is-collapsed-desktop', !Step2Ui.drawerOpenDesktop);
        if (scrim) scrim.classList.add('hidden');
      }
    }

    /**
     * ホーム画面のダーク／ライト切替ボタン表示を同期
     */
    function syncHomeModeToggleUI() {
      const iconEl = document.getElementById('icon-sidebar-mode');
      const labelEl = document.getElementById('label-sidebar-mode');
      const isDark = AppState.mode === 'dark';
      if (iconEl) iconEl.textContent = isDark ? 'light_mode' : 'dark_mode';
      if (labelEl) labelEl.textContent = isDark ? 'ライト' : 'ダーク';
    }

    /**
     * ボックス内のノート一覧（グリッドまたはリスト）を描画する
     */
    function renderHomeNotesList() {
      const container = document.getElementById('home-notes-container');
      const countEl = document.getElementById('box-note-count');
      if (!container) return;

      const notes = getFilteredSortedNotes();
      if (countEl) {
        countEl.textContent = `ノート数 : ${notes.length}`;
      }

      // 最新更新日時を持つ1件を特定（青文字表示用）
      let latestNoteId = null;
      let latestTime = -1;
      notes.forEach((n) => {
        const t = parseUpdatedAt(n.updatedAt);
        if (t > latestTime) {
          latestTime = t;
          latestNoteId = n.id;
        }
      });

      const isGrid = AppState.homeUi.viewMode !== 'list';
      const isSelecting = Boolean(AppState.homeUi.selectionMode);
      const selectedSet = new Set(AppState.homeUi.selectedNoteIds || []);

      if (isGrid) {
        container.className = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5 sm:gap-6 items-start';
      } else {
        container.className = 'flex flex-col gap-2.5 max-w-4xl';
      }

      container.innerHTML = '';

      // 先頭に必ず「新規ノート作成」カードを配置
      const newCard = document.createElement('div');
      if (isGrid) {
        newCard.className = 'note-card-wrap flex flex-col items-center cursor-pointer group';
        newCard.innerHTML = `
          <div class="w-full flex items-center justify-center h-[156px]">
            <div class="new-note-cover">
              <div class="new-note-binding">
                <span></span><span></span><span></span><span></span>
              </div>
              <span class="material-symbols-outlined" style="font-size: 42px; color: #B5242B; font-weight: 300;">add</span>
            </div>
          </div>
          <div class="mt-2.5 text-center text-sm font-bold" style="color: var(--md-on-surface);">
            新規ノート作成
          </div>
        `;
      } else {
        newCard.className = 'm3-card px-4 py-3 flex items-center gap-4 cursor-pointer hover:shadow-sm';
        newCard.innerHTML = `
          <div class="w-11 h-12 rounded-md border flex items-center justify-center flex-shrink-0 bg-white relative"
               style="border-color: var(--md-outline-variant);">
            <span class="material-symbols-outlined" style="font-size: 26px; color: #B5242B;">add</span>
          </div>
          <div class="flex-1 min-w-0">
            <div class="text-sm font-bold">新規ノート作成</div>
            <div class="text-xs" style="color: var(--md-on-surface-variant);">現在のボックスに新しいノートを追加します</div>
          </div>
          <span class="material-symbols-outlined" style="color: var(--md-primary);">chevron_right</span>
        `;
      }
      newCard.addEventListener('click', () => {
        if (isSelecting) {
          showSnackbar('選択モードを解除すると新規ノートを作成できます。');
          return;
        }
        createNewNote();
      });
      container.appendChild(newCard);

      // 各ノートカード描画
      notes.forEach((note) => {
        const isChecked = selectedSet.has(note.id);
        const isLatest = note.id === latestNoteId;
        const firstPaper = note.pages?.[0]?.paper || { orientation: 'portrait' };
        const isLandscape = firstPaper.orientation === 'landscape';

        const card = document.createElement('div');
        card.dataset.noteId = note.id;

        const submittedBadgeHtml = note.submitted
          ? `<span class="inline-flex items-center gap-0.5 text-[10.5px] font-bold px-2 py-0.5 rounded-full"
                   style="background-color: var(--md-success-container); color: var(--md-success);">
               <span class="material-symbols-outlined filled" style="font-size: 12px;">check_circle</span>
               提出済
             </span>`
          : '';

        const cloudIconHtml = note.cloudSynced
          ? `<span class="material-symbols-outlined flex-shrink-0" style="font-size: 16px; color: #4A90E2;" title="クラウド同期済み">cloud_done</span>`
          : '';

        const checkboxHtml = isSelecting
          ? `<div class="absolute top-2 left-2 z-10 w-6 h-6 rounded-full flex items-center justify-center shadow"
                  style="background-color: ${isChecked ? 'var(--md-primary)' : 'rgba(255,255,255,0.92)'}; border: 2px solid ${isChecked ? 'var(--md-primary)' : 'var(--md-outline)'}; color: #FFFFFF;">
               ${isChecked ? '<span class="material-symbols-outlined" style="font-size: 16px;">check</span>' : ''}
             </div>`
          : '';

        if (isGrid) {
          card.className = `note-card-wrap flex flex-col items-center cursor-pointer ${isChecked ? 'is-checked' : ''}`;
          const frameSizeClass = isLandscape ? 'w-[144px] h-[104px]' : 'w-[112px] h-[146px]';
          card.innerHTML = `
            <div class="w-full flex items-center justify-center h-[156px]">
              <div class="note-thumb-frame ${frameSizeClass}">
                ${checkboxHtml}
                <canvas class="block w-full h-full" data-thumb-canvas="${note.id}"></canvas>
                ${note.isSharedLesson ? `
                  <span class="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center shadow-sm"
                        style="background-color: color-mix(in srgb, var(--md-surface-container-lowest) 92%, transparent); color: var(--md-primary);"
                        title="共有授業ノート">
                    <span class="material-symbols-outlined" style="font-size: 15px;">groups</span>
                  </span>
                ` : ''}
              </div>
            </div>
            <div class="mt-2 w-full px-1 text-center space-y-0.5">
              <div class="flex items-center justify-center gap-1">
                ${cloudIconHtml}
                <span class="text-xs sm:text-sm font-bold truncate" title="${note.title}">${note.title}</span>
              </div>
              <div class="text-[11.5px] tabular-nums ${isLatest ? 'note-date-latest' : ''}"
                   style="${isLatest ? '' : 'color: var(--md-on-surface-variant);'}">
                ${note.updatedAt || ''}
              </div>
              ${submittedBadgeHtml ? `<div class="pt-0.5 flex justify-center">${submittedBadgeHtml}</div>` : ''}
            </div>
          `;
        } else {
          card.className = `note-card-wrap m3-card px-4 py-2.5 flex items-center gap-3.5 cursor-pointer ${isChecked ? 'is-checked' : ''}`;
          card.innerHTML = `
            ${isSelecting ? `
              <div class="w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0"
                   style="background-color: ${isChecked ? 'var(--md-primary)' : 'transparent'}; border: 2px solid ${isChecked ? 'var(--md-primary)' : 'var(--md-outline)'}; color: #FFFFFF;">
                ${isChecked ? '<span class="material-symbols-outlined" style="font-size: 16px;">check</span>' : ''}
              </div>
            ` : ''}
            <div class="note-thumb-frame w-12 h-14 flex-shrink-0">
              <canvas class="block w-full h-full" data-thumb-canvas="${note.id}"></canvas>
            </div>
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-1.5">
                ${cloudIconHtml}
                <span class="text-sm font-bold truncate">${note.title}</span>
                ${submittedBadgeHtml}
              </div>
              <div class="text-xs mt-0.5 tabular-nums ${isLatest ? 'note-date-latest' : ''}"
                   style="${isLatest ? '' : 'color: var(--md-on-surface-variant);'}">
                更新: ${note.updatedAt || ''}　・　${(note.pages || []).length}ページ
              </div>
            </div>
            <span class="material-symbols-outlined" style="color: var(--md-on-surface-variant);">chevron_right</span>
          `;
        }

        card.addEventListener('click', () => {
          if (AppState.homeUi.selectionMode) {
            const list = AppState.homeUi.selectedNoteIds;
            const idx = list.indexOf(note.id);
            if (idx >= 0) {
              list.splice(idx, 1);
            } else {
              list.push(note.id);
            }
            saveState();
            renderHomeView();
          } else {
            openNoteEditor(note.id);
          }
        });

        container.appendChild(card);

        // サムネイルCanvasを描画
        const canvasEl = card.querySelector(`[data-thumb-canvas="${note.id}"]`);
        drawNoteThumbnail(canvasEl, note);
      });

      // 検索結果が0件のときの案内メッセージ
      if (notes.length === 0 && (AppState.homeUi.searchQuery || '').trim() !== '') {
        const emptyMsg = document.createElement('div');
        emptyMsg.className = 'col-span-full py-10 text-center text-sm';
        emptyMsg.style.color = 'var(--md-on-surface-variant)';
        emptyMsg.textContent = `「${AppState.homeUi.searchQuery}」に一致するノートは見つかりませんでした。`;
        container.appendChild(emptyMsg);
      }
    }

    /**
     * 月間カレンダービューを描画する
     */
    function renderCalendarView() {
      const titleEl = document.getElementById('calendar-month-title');
      const gridEl = document.getElementById('calendar-grid');
      if (!gridEl) return;

      const ymStr = AppState.homeUi.calendarMonth || '2026-02';
      const [yearStr, monthStr] = ymStr.split('-');
      const year = parseInt(yearStr, 10) || 2026;
      const month = parseInt(monthStr, 10) || 2; // 1-12

      if (titleEl) {
        titleEl.textContent = `${year}年 ${month}月`;
      }

      // 日付キーごとにノートをグルーピング
      const notesByDate = new Map();
      AppState.notes.forEach((n) => {
        const key = n.dateKey || '';
        if (!key) return;
        if (!notesByDate.has(key)) notesByDate.set(key, []);
        notesByDate.get(key).push(n);
      });

      const firstDay = new Date(year, month - 1, 1);
      const startDow = firstDay.getDay(); // 0=日..6=土
      const daysInMonth = new Date(year, month, 0).getDate();
      const prevMonthDays = new Date(year, month - 1, 0).getDate();

      const todayKey = formatNowTimestamp(new Date()).dateKey;
      const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;

      gridEl.innerHTML = '';

      for (let i = 0; i < totalCells; i++) {
        let cellYear = year;
        let cellMonth = month;
        let dayNum = 0;
        let isOtherMonth = false;

        if (i < startDow) {
          isOtherMonth = true;
          dayNum = prevMonthDays - startDow + 1 + i;
          cellMonth = month - 1;
          if (cellMonth < 1) {
            cellMonth = 12;
            cellYear -= 1;
          }
        } else if (i >= startDow + daysInMonth) {
          isOtherMonth = true;
          dayNum = i - (startDow + daysInMonth) + 1;
          cellMonth = month + 1;
          if (cellMonth > 12) {
            cellMonth = 1;
            cellYear += 1;
          }
        } else {
          dayNum = i - startDow + 1;
        }

        const dateKey = `${cellYear}-${String(cellMonth).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
        const isToday = dateKey === todayKey;
        const dayNotes = notesByDate.get(dateKey) || [];

        const cell = document.createElement('div');
        cell.className = `calendar-cell ${isOtherMonth ? 'is-other-month' : ''} ${isToday ? 'is-today' : ''}`;

        const dow = i % 7;
        const dayColor = isToday
          ? 'var(--md-on-primary)'
          : dow === 0
            ? 'var(--md-error)'
            : dow === 6
              ? '#1565C0'
              : 'var(--md-on-surface)';

        const dayHeader = document.createElement('div');
        dayHeader.className = 'flex items-center justify-between';
        dayHeader.innerHTML = `
          <span class="w-6 h-6 rounded-full inline-flex items-center justify-center text-xs font-bold"
                style="background-color: ${isToday ? 'var(--md-primary)' : 'transparent'}; color: ${dayColor};">
            ${dayNum}
          </span>
          <button type="button"
                  class="w-5 h-5 rounded-full inline-flex items-center justify-center opacity-0 hover:opacity-100 focus:opacity-100 transition-opacity"
                  style="color: var(--md-primary);"
                  title="${dateKey} に新規ノートを作成">
            <span class="material-symbols-outlined" style="font-size: 15px;">add</span>
          </button>
        `;
        dayHeader.querySelector('button')?.addEventListener('click', (e) => {
          e.stopPropagation();
          createNewNote(dateKey);
        });
        cell.appendChild(dayHeader);

        const chipsWrap = document.createElement('div');
        chipsWrap.className = 'flex flex-col gap-1 overflow-hidden';

        dayNotes.forEach((n) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = `calendar-note-chip ${n.isSharedLesson ? 'is-shared' : ''}`;
          chip.title = `${n.title} (${n.updatedAt})`;
          chip.innerHTML = `
            <span class="material-symbols-outlined flex-shrink-0" style="font-size: 13px;">
              ${n.isSharedLesson ? 'groups' : 'description'}
            </span>
            <span class="truncate">${n.title}</span>
          `;
          chip.addEventListener('click', (e) => {
            e.stopPropagation();
            openNoteEditor(n.id);
          });
          chipsWrap.appendChild(chip);
        });

        cell.appendChild(chipsWrap);
        gridEl.appendChild(cell);
      }
    }

    /**
     * ホーム画面全体を再描画する
     */
    function renderHomeView() {
      // プロフィール・クラス名同期
      const profileEl = document.getElementById('home-user-profile');
      if (profileEl) {
        profileEl.textContent = [AppState.user.studentCode, AppState.user.displayName, AppState.user.romajiName].filter(Boolean).join(' ') || 'ゲストユーザー';
      }
      const classEl = document.getElementById('sidebar-class-label');
      if (classEl) {
        classEl.textContent = AppState.user.className || 'マイクラス';
      }

      syncHomeModeToggleUI();
      renderSidebarTree();

      const isCalendar = AppState.selectedFolderId === 'calendar';
      const boxSec = document.getElementById('home-box-section');
      const calSec = document.getElementById('home-calendar-section');
      if (boxSec) boxSec.classList.toggle('hidden', isCalendar);
      if (calSec) calSec.classList.toggle('hidden', !isCalendar);

      if (isCalendar) {
        renderCalendarView();
        return;
      }

      // ボックス見出し更新
      const folderNode = findFolderById(AppState.selectedFolderId) || { name: 'マイボックス', icon: 'inbox' };
      const titleEl = document.getElementById('box-header-title');
      const iconEl = document.getElementById('box-header-icon');
      if (titleEl) titleEl.textContent = folderNode.name;
      if (iconEl) iconEl.textContent = folderNode.icon || 'folder';

      // 表示モードセグメント同期
      document.querySelectorAll('#home-viewmode-segment [data-view-mode]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.viewMode === AppState.homeUi.viewMode);
      });

      // ソートラベル＆メニュー同期
      const sortLabel = document.getElementById('label-current-sort');
      const sortBy = AppState.homeUi.sortBy || 'updatedAt';
      const sortOrder = AppState.homeUi.sortOrder || 'desc';
      if (sortLabel) {
        if (sortBy === 'title') sortLabel.textContent = '名前順';
        else sortLabel.textContent = sortOrder === 'asc' ? '更新古い順' : '更新新しい順';
      }
      document.querySelectorAll('#sort-dropdown-menu [data-sort-key]').forEach((item) => {
        const isMatch = item.dataset.sortKey === sortBy && item.dataset.sortOrder === sortOrder;
        item.classList.toggle('is-active', isMatch);
      });

      // 検索バー同期
      const searchWrap = document.getElementById('home-search-bar-wrap');
      const searchToggleBtn = document.getElementById('btn-toggle-search');
      const searchInput = document.getElementById('home-search-input');
      const clearBtn = document.getElementById('btn-clear-search');
      if (searchWrap) searchWrap.classList.toggle('hidden', !Step2Ui.searchBarVisible);
      if (searchToggleBtn) searchToggleBtn.classList.toggle('is-active', Step2Ui.searchBarVisible);
      if (searchInput && searchInput.value !== (AppState.homeUi.searchQuery || '')) {
        searchInput.value = AppState.homeUi.searchQuery || '';
      }
      if (clearBtn) clearBtn.classList.toggle('hidden', !(AppState.homeUi.searchQuery || '').length);

      // 選択モード＆下部アクションバー同期
      const selectBtn = document.getElementById('btn-toggle-select-mode');
      const selBar = document.getElementById('home-selection-bar');
      const selCount = document.getElementById('selection-count-label');
      const isSelecting = Boolean(AppState.homeUi.selectionMode);
      if (selectBtn) {
        selectBtn.textContent = isSelecting ? '完了' : '選択';
        selectBtn.classList.toggle('m3-btn-filled', isSelecting);
        selectBtn.classList.toggle('m3-btn-outlined', !isSelecting);
      }
      if (selBar) selBar.classList.toggle('hidden', !isSelecting);
      if (selCount) selCount.textContent = `${(AppState.homeUi.selectedNoteIds || []).length}件選択中`;

      renderHomeNotesList();
    }

    /**
     * Step 2 ホーム画面の初期化＆イベントバインド
     */
    function initStep2Home() {
      const homeView = document.getElementById('home-view');
      if (!homeView || homeView.dataset.bound === 'true') return;
      homeView.dataset.bound = 'true';

      // ドロワー開閉
      document.getElementById('btn-toggle-drawer')?.addEventListener('click', () => {
        if (window.innerWidth <= 900) {
          Step2Ui.drawerOpenMobile = !Step2Ui.drawerOpenMobile;
        } else {
          Step2Ui.drawerOpenDesktop = !Step2Ui.drawerOpenDesktop;
        }
        syncDrawerVisualState();
      });

      document.getElementById('home-drawer-scrim')?.addEventListener('click', () => {
        Step2Ui.drawerOpenMobile = false;
        syncDrawerVisualState();
      });

      window.addEventListener('resize', syncDrawerVisualState);

      // 上部バー操作
      document.getElementById('btn-cloud-sync')?.addEventListener('click', triggerCloudSync);
      document.getElementById('btn-topbar-new-note')?.addEventListener('click', () => createNewNote());
      document.getElementById('btn-topbar-options')?.addEventListener('click', openSystemOptions);

      // 赤い AmiMoJi アイコンクリックでテーマカラーを順に切替
      document.getElementById('btn-metamoji-brand')?.addEventListener('click', () => {
        const order = ['crimson', 'indigo', 'teal', 'violet'];
        const nextTheme = order[(order.indexOf(AppState.theme) + 1) % order.length];
        applyThemeAndMode(nextTheme, AppState.mode, true);
        showSnackbar(`テーマカラーを「${nextTheme}」に切り替えました`);
      });

      // サイドバー下部のライト／ダーク切替
      document.getElementById('btn-sidebar-mode-toggle')?.addEventListener('click', () => {
        const nextMode = AppState.mode === 'dark' ? 'light' : 'dark';
        applyThemeAndMode(AppState.theme, nextMode, true);
        syncHomeModeToggleUI();
        showSnackbar(nextMode === 'dark' ? 'ダークモードに切り替えました' : 'ライトモードに切り替えました');
      });

      // グリッド／リスト表示切替
      document.querySelectorAll('#home-viewmode-segment [data-view-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          AppState.homeUi.viewMode = btn.dataset.viewMode;
          saveState();
          renderHomeView();
        });
      });

      // 並び替えメニュー開閉＆選択
      const sortBtn = document.getElementById('btn-sort-menu');
      const sortMenu = document.getElementById('sort-dropdown-menu');
      sortBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        Step2Ui.sortMenuOpen = !Step2Ui.sortMenuOpen;
        sortMenu?.classList.toggle('hidden', !Step2Ui.sortMenuOpen);
      });

      sortMenu?.querySelectorAll('[data-sort-key]').forEach((item) => {
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          AppState.homeUi.sortBy = item.dataset.sortKey;
          AppState.homeUi.sortOrder = item.dataset.sortOrder;
          Step2Ui.sortMenuOpen = false;
          sortMenu.classList.add('hidden');
          saveState();
          renderHomeView();
        });
      });

      document.addEventListener('click', () => {
        if (Step2Ui.sortMenuOpen) {
          Step2Ui.sortMenuOpen = false;
          sortMenu?.classList.add('hidden');
        }
      });

      // 検索トグル＆入力
      const searchInput = document.getElementById('home-search-input');
      document.getElementById('btn-toggle-search')?.addEventListener('click', () => {
        Step2Ui.searchBarVisible = !Step2Ui.searchBarVisible;
        renderHomeView();
        if (Step2Ui.searchBarVisible) {
          setTimeout(() => searchInput?.focus(), 40);
        }
      });

      searchInput?.addEventListener('input', (e) => {
        AppState.homeUi.searchQuery = e.target.value;
        saveState();
        renderHomeNotesList();
        const clearBtn = document.getElementById('btn-clear-search');
        if (clearBtn) clearBtn.classList.toggle('hidden', !e.target.value.length);
      });

      document.getElementById('btn-clear-search')?.addEventListener('click', () => {
        AppState.homeUi.searchQuery = '';
        saveState();
        renderHomeView();
        searchInput?.focus();
      });

      // 選択モード切替＆アクションバー
      document.getElementById('btn-toggle-select-mode')?.addEventListener('click', () => {
        AppState.homeUi.selectionMode = !AppState.homeUi.selectionMode;
        if (!AppState.homeUi.selectionMode) {
          AppState.homeUi.selectedNoteIds = [];
        }
        saveState();
        renderHomeView();
      });

      document.getElementById('btn-selection-duplicate')?.addEventListener('click', duplicateSelectedNotes);
      document.getElementById('btn-selection-delete')?.addEventListener('click', deleteSelectedNotes);
      document.getElementById('btn-selection-cancel')?.addEventListener('click', () => {
        AppState.homeUi.selectionMode = false;
        AppState.homeUi.selectedNoteIds = [];
        saveState();
        renderHomeView();
      });

      // カレンダー月移動ボタン
      const shiftCalendarMonth = (delta) => {
        const [yStr, mStr] = (AppState.homeUi.calendarMonth || '2026-02').split('-');
        const d = new Date(parseInt(yStr, 10) || 2026, (parseInt(mStr, 10) || 2) - 1 + delta, 1);
        AppState.homeUi.calendarMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        saveState();
        renderCalendarView();
      };

      document.getElementById('btn-cal-prev')?.addEventListener('click', () => shiftCalendarMonth(-1));
      document.getElementById('btn-cal-next')?.addEventListener('click', () => shiftCalendarMonth(1));
      document.getElementById('btn-cal-today')?.addEventListener('click', () => {
        const now = new Date();
        AppState.homeUi.calendarMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
        saveState();
        renderCalendarView();
      });

      syncDrawerVisualState();
      renderHomeView();
    }

