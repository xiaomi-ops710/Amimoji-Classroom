    'use strict';

    /* =========================================================================
       1. 定数・ユーティリティ
       ========================================================================= */
    const STORAGE_KEY = 'amimoji_classroom_m3_state_v1';
    const STATE_SCHEMA_VERSION = 1;

    /**
     * 一意のIDを生成するヘルパー
     * @param {string} prefix - ID接頭辞
     * @returns {string}
     */
    function generateId(prefix = 'id') {
      const rand = Math.random().toString(36).slice(2, 8);
      return `${prefix}_${Date.now().toString(36)}_${rand}`;
    }

    /**
     * オブジェクトを安全にディープクローンするヘルパー
     * @template T
     * @param {T} obj
     * @returns {T}
     */
    function deepClone(obj) {
      return JSON.parse(JSON.stringify(obj));
    }

    /**
     * 空の標準ページオブジェクトを生成するファクトリ
     * 各ページは paper(template, color, orientation), strokes[], texts[], images[], audios[] を保持
     * @param {Partial<{template: string, color: string, orientation: string}>} paperOverrides
     * @returns {Object}
     */
    function createEmptyPage(paperOverrides = {}) {
      return {
        id: generateId('page'),
        paper: {
          template: paperOverrides.template || 'plain',     // 'plain' | 'ruled' | 'grid' | 'dot' | 'music'
          color: paperOverrides.color || '#FFFFFF',         // '#FFFFFF' | '#FFFDF2' | '#F0F7FF' | '#F4FAF4'
          orientation: paperOverrides.orientation || 'portrait', // 'portrait' | 'landscape'
        },
        strokes: [], // { id, presetId, color, width, opacity, type, points: [{x, y, p}] }
        texts: [],   // { id, x, y, width, height, content, fontFamily, fontSize, color, bold, italic, underline, strike, align }
        images: [],  // { id, x, y, width, height, src, rotation }
        audios: [],  // { id, x, y, label, duration, dataUrl, createdAt }
      };
    }

    /* =========================================================================
       2. デフォルト初期データ定義（folders, notes, penPresets, systemOptions）
       ========================================================================= */

    /**
     * 左サイドバーの階層フォルダ構造を作成
     */
    function createDefaultFolders() {
      return [
        {
          id: 'calendar',
          name: 'カレンダー',
          icon: 'calendar_month',
          type: 'calendar',
          disabled: false,
          children: [],
        },
        {
          id: 'mybox',
          name: 'マイボックス',
          icon: 'inbox',
          type: 'box',
          disabled: false,
          children: [],
        },
        {
          id: 'classbox',
          name: 'クラスボックス',
          icon: 'inventory_2',
          type: 'box',
          disabled: false,
          children: [],
        },
        {
          id: 'sharedbox',
          name: '共有ボックス',
          icon: 'folder_shared',
          type: 'shared',
          disabled: false,
          children: [],
        },
        {
          id: 'past_classbox',
          name: '過去のクラスボックス',
          icon: 'archive',
          type: 'archive',
          disabled: true,
          children: [],
        },
      ];
    }

    /**
     * ペンプリセット 5種（画面キャプチャ準拠）
     * 1. 黒細ペン / 2. 赤ペン / 3. グレー半透明マーカー / 4. 緑ペン / 5. ピンク半透明蛍光ペン
     */
    function createDefaultPenPresets() {
      return [
        {
          id: 'pen_black_thin',
          name: '黒細ペン',
          color: '#1C1B1F',
          width: 2,
          opacity: 1.0,
          type: 'pen',
        },
        {
          id: 'pen_red',
          name: '赤ペン',
          color: '#D32F2F',
          width: 3.5,
          opacity: 1.0,
          type: 'pen',
        },
        {
          id: 'marker_gray',
          name: 'グレー半透明マーカー',
          color: '#9E9E9E',
          width: 14,
          opacity: 0.45,
          type: 'highlighter',
        },
        {
          id: 'pen_green',
          name: '緑ペン',
          color: '#2E7D32',
          width: 3.5,
          opacity: 1.0,
          type: 'pen',
        },
        {
          id: 'highlighter_pink',
          name: 'ピンク半透明蛍光ペン',
          color: '#F06292',
          width: 16,
          opacity: 0.42,
          type: 'highlighter',
        },
      ];
    }

    /**
     * システムオプション全項目の初期値（システムオプション画面準拠）
     */
    function createDefaultSystemOptions() {
      return {
        // 授業参加設定
        classParticipation: {
          autoJoin: true,
          allowTeacherMonitoring: true,
          notifyDistribution: true,
          classCode: 'CLASS-2026',
        },
        // 機能設定
        selectImageQualityOnAdd: false,      // 画像の追加時に画質を選択
        exportHighResolutionImage: true,     // 高解像度の画像を出力
        saveCapturedMediaToAlbum: true,      // 撮影した写真・動画をアルバムに保存

        // 表示設定
        showRecentTabs: true,                // 最近使ったノートのタブ
        showCopiedLessonNotes: false,        // コピーされた授業ノート
        hoverSelector: false,                // ホバーセレクター
        commandButtonPosition: 'right',      // コマンドボタン 表示位置: 'left' | 'right'
        showWristGuardButton: false,         // リストガード表示ボタン
        showDetailWindowButton: false,       // ディテールウィンドウ表示ボタン
        showPositionMap: false,              // ポジションマップ ON/OFF（右ドック＜または設定から表示可能）
        positionMapPosition: 'bottom-right', // ポジションマップ 表示位置: 'bottom-left' | 'bottom-right'
        enableJump: false,                   // ジャンプ
        showProcessingWait: true,            // 処理中のウェイト表示

        // ペンモード / 消しゴムモードの設定
        longPressDetection: true,            // 長押し判定
      };
    }

    /**
     * 初期ノートデータ（公開用クリーン状態：空配列）
     */
    function createDefaultNotes() {
      return [];
    }

    /**
     * AppState の完全な初期状態を生成
     */
    function createInitialAppState() {
      const now = new Date();
      const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      return {
        version: STATE_SCHEMA_VERSION,
        user: {
          studentCode: '',
          displayName: 'ゲストユーザー',
          romajiName: '',
          className: 'マイクラス',
          role: 'student',
        },
        theme: 'crimson', // 'crimson' | 'indigo' | 'teal' | 'violet'
        mode: 'light',    // 'light' | 'dark'

        // 画面遷移・ナビゲーション状態
        currentView: 'home', // 'home' | 'editor'
        selectedFolderId: 'mybox',
        expandedFolderIds: ['sharedbox'],

        // ホーム画面 UI 状態
        homeUi: {
          viewMode: 'grid',        // 'grid' | 'list'
          sortBy: 'updatedAt',     // 'updatedAt' | 'title'
          sortOrder: 'desc',       // 'asc' | 'desc'
          searchQuery: '',
          selectionMode: false,
          selectedNoteIds: [],
          calendarMonth: ym,
        },

        // エディタ画面 UI 状態
        editorUi: {
          activeNoteId: null,
          openTabIds: [],
          activePageIndex: 0,
          activeTool: 'view', // 'view' | 'pointer' | 'pen' | 'eraser' | 'select' | 'text' | 'move'
          activePenPresetId: 'pen_black_thin',
          eraserMode: 'stroke', // 'stroke' | 'point'
          eraserSize: 18,
          selectMode: 'lasso', // 'lasso' | 'rect'
          zoom: 1.0,
          isFullscreen: false,
          showWristGuard: false,
          showDetailWindow: false,
        },

        // コアデータ
        folders: createDefaultFolders(),
        notes: createDefaultNotes(),
        penPresets: createDefaultPenPresets(),
        systemOptions: createDefaultSystemOptions(),
      };
    }

    /** グローバル状態オブジェクト */
    let AppState = createInitialAppState();

    /* =========================================================================
       3. localStorage 自動保存・読み込み・テーマ反映関数
       ========================================================================= */

    /**
     * 現在の AppState を localStorage に保存する
     * @returns {boolean} 保存に成功した場合 true
     */
    function saveState() {
      try {
        const serialized = JSON.stringify(AppState);
        localStorage.setItem(STORAGE_KEY, serialized);
        return true;
      } catch (err) {
        console.error('[AmiMoji M3] saveState 失敗:', err);
        showSnackbar('保存領域の上限に達したため、自動保存に失敗しました。');
        return false;
      }
    }

    /**
     * localStorage から AppState を安全に読み込み、不足キーは初期値で補完する
     * @returns {boolean} 保存データを復元できた場合 true
     */
    function loadState() {
      const defaults = createInitialAppState();
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
          AppState = defaults;
          return false;
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') {
          AppState = defaults;
          return false;
        }

        // ネスト構造を含めて安全にマージ（後続ステップで追加される項目にも堅牢）
        AppState = {
          ...defaults,
          ...parsed,
          user: { ...defaults.user, ...(parsed.user || {}) },
          homeUi: { ...defaults.homeUi, ...(parsed.homeUi || {}) },
          editorUi: { ...defaults.editorUi, ...(parsed.editorUi || {}) },
          systemOptions: {
            ...defaults.systemOptions,
            ...(parsed.systemOptions || {}),
            classParticipation: {
              ...defaults.systemOptions.classParticipation,
              ...(parsed.systemOptions?.classParticipation || {}),
            },
          },
          folders: Array.isArray(parsed.folders) && parsed.folders.length > 0
            ? parsed.folders
            : defaults.folders,
          notes: Array.isArray(parsed.notes)
            ? parsed.notes
            : defaults.notes,
          penPresets: Array.isArray(parsed.penPresets) && parsed.penPresets.length === 5
            ? parsed.penPresets
            : defaults.penPresets,
        };
        return true;
      } catch (err) {
        console.warn('[AmiMoji M3] loadState パースエラー。初期データを使用します:', err);
        AppState = defaults;
        return false;
      }
    }

    /**
     * 初期状態にリセットして localStorage を更新する
     */
    function resetStateToDefault() {
      AppState = createInitialAppState();
      saveState();
      applyThemeAndMode(AppState.theme, AppState.mode, false);
    }

    /**
     * HTMLルート要素に data-theme と data-mode を適用し、状態を保存する
     * @param {'crimson'|'indigo'|'teal'|'violet'} theme
     * @param {'light'|'dark'} mode
     * @param {boolean} persist
     */
    function applyThemeAndMode(theme, mode, persist = true) {
      const validThemes = ['crimson', 'indigo', 'teal', 'violet'];
      const validModes = ['light', 'dark'];

      const nextTheme = validThemes.includes(theme) ? theme : 'crimson';
      const nextMode = validModes.includes(mode) ? mode : 'light';

      AppState.theme = nextTheme;
      AppState.mode = nextMode;

      document.documentElement.setAttribute('data-theme', nextTheme);
      document.documentElement.setAttribute('data-mode', nextMode);

      if (persist) {
        saveState();
      }
    }

    /* =========================================================================
       4. Material Design 3 スナックバー通知システム
       ========================================================================= */
    let _snackbarTimer = null;

    /**
     * Material Design 3 スナックバーを表示する
     * @param {string} message - 表示メッセージ
     * @param {{ duration?: number, actionLabel?: string, onAction?: Function }} options
     */
    function showSnackbar(message, options = {}) {
      const container = document.getElementById('m3-snackbar-container');
      if (!container) return;

      const { duration = 3200, actionLabel = '', onAction = null } = options;

      // 既存スナックバーをクリア
      if (_snackbarTimer) {
        clearTimeout(_snackbarTimer);
        _snackbarTimer = null;
      }
      container.innerHTML = '';

      const el = document.createElement('div');
      el.className = 'm3-snackbar';
      el.setAttribute('role', 'status');

      const textSpan = document.createElement('span');
      textSpan.textContent = String(message);
      el.appendChild(textSpan);

      if (actionLabel) {
        const actionBtn = document.createElement('button');
        actionBtn.type = 'button';
        actionBtn.className = 'm3-snackbar-action';
        actionBtn.textContent = actionLabel;
        actionBtn.addEventListener('click', () => {
          if (typeof onAction === 'function') {
            try {
              onAction();
            } catch (e) {
              console.error('[Snackbar Action Error]', e);
            }
          }
          el.classList.remove('is-visible');
          setTimeout(() => el.remove(), 220);
        });
        el.appendChild(actionBtn);
      }

      container.appendChild(el);

      // 次フレームで表示アニメーションを発火
      requestAnimationFrame(() => {
        el.classList.add('is-visible');
      });

      _snackbarTimer = setTimeout(() => {
        el.classList.remove('is-visible');
        setTimeout(() => {
          if (el.parentNode) el.remove();
        }, 240);
      }, duration);
    }

    /* =========================================================================
       5. フォルダ・ノート検索用 共通ヘルパー（Step 2〜6 で再利用）
       ========================================================================= */

    /**
     * フォルダツリーを再帰検索して指定IDのフォルダノードを取得
     * @param {string} folderId
     * @param {Array} nodes
     * @returns {Object|null}
     */
    function findFolderById(folderId, nodes = AppState.folders) {
      for (const node of nodes) {
        if (node.id === folderId) return node;
        if (Array.isArray(node.children) && node.children.length > 0) {
          const found = findFolderById(folderId, node.children);
          if (found) return found;
        }
      }
      return null;
    }

    /**
     * 指定フォルダとその全子孫フォルダの ID 一覧を収集
     * @param {Object} folderNode
     * @returns {string[]}
     */
    function collectDescendantFolderIds(folderNode) {
      if (!folderNode) return [];
      let ids = [folderNode.id];
      if (Array.isArray(folderNode.children)) {
        for (const child of folderNode.children) {
          ids = ids.concat(collectDescendantFolderIds(child));
        }
      }
      return ids;
    }

    /**
     * 指定フォルダのルートからの階層パス配列を取得（パンくずリスト用）
     */
    function getFolderPath(folderId, nodes = AppState.folders, trail = []) {
      for (const node of nodes) {
        const nextTrail = [...trail, node];
        if (node.id === folderId) return nextTrail;
        if (Array.isArray(node.children) && node.children.length > 0) {
          const found = getFolderPath(folderId, node.children, nextTrail);
          if (found) return found;
        }
      }
      return null;
    }

    /**
     * 指定フォルダおよび子孫フォルダ内のノート数をカウント
     */
    function countFolderNotes(folderNode) {
      if (!folderNode) return 0;
      const ids = collectDescendantFolderIds(folderNode);
      return AppState.notes.filter((n) => ids.includes(n.folderId)).length;
    }

    /**
     * ノートIDからノートオブジェクトを取得
     * @param {string} noteId
     * @returns {Object|null}
     */
    function findNoteById(noteId) {
      return AppState.notes.find((n) => n.id === noteId) || null;
    }

    /* =========================================================================
       6. 後続ステップ用 差し込みスロット
       ========================================================================= */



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

      setTimeout(() => {
        // 未同期ノートをクラウド同期済みに更新
        AppState.notes.forEach((n) => {
          n.cloudSynced = true;
        });
        saveState();

        Step2Ui.isSyncing = false;
        renderHomeView();
      }, 950);
    }

    /**
     * 新規ノートを作成する
     * @param {string|null} customDateKey - カレンダーから日付指定作成する場合の YYYY-MM-DD
     */
    function createNewNote(customDateKey = null, presetOpts = null) {
      const nowInfo = formatNowTimestamp(new Date());
      const dateKey = customDateKey || nowInfo.dateKey;

      // 保存先フォルダ決定（カレンダー・アーカイブ・クラス/共有ルートはマイボックスへ）
      let targetFolderId = AppState.selectedFolderId;
      const folderNode = findFolderById(targetFolderId);
      if (!folderNode || folderNode.id === 'calendar' || folderNode.disabled || folderNode.id === 'classbox' || folderNode.id === 'sharedbox') {
        targetFolderId = 'mybox';
      } else if (typeof window.v16CanCreateInFolder === 'function' && !window.v16CanCreateInFolder(targetFolderId)) {
        targetFolderId = 'mybox';
      }

      // 同名タイトルの重複回避
      let baseTitle = presetOpts?.titlePrefix ? `${presetOpts.titlePrefix} ${dateKey}` : dateKey;
      let finalTitle = baseTitle;
      let suffix = 2;
      while (AppState.notes.some((n) => n.title === finalTitle && n.folderId === targetFolderId)) {
        finalTitle = `${baseTitle} (${suffix})`;
        suffix += 1;
      }

      const firstPage = createEmptyPage({
        template: presetOpts?.template || 'plain',
        color: presetOpts?.color || '#FFFFFF',
        orientation: presetOpts?.orientation || 'portrait',
      });
      if (Array.isArray(presetOpts?.initialTexts)) {
        firstPage.texts = presetOpts.initialTexts.map((t) => ({
          id: generateId('txt'),
          layerId: 'student',
          ...deepClone(t),
        }));
      }
      if (Array.isArray(presetOpts?.initialStrokes)) {
        firstPage.strokes = presetOpts.initialStrokes.map((s) => ({
          id: generateId('stroke'),
          layerId: 'student',
          ...deepClone(s),
        }));
      }

      const newNote = {
        id: generateId('note'),
        title: finalTitle,
        folderId: targetFolderId,
        updatedAt: nowInfo.updatedAt,
        dateKey,
        updatedMs: Date.now(),
        cloudSynced: true,
        isSharedLesson: targetFolderId.startsWith('shared_'),
        submitted: false,
        pages: [firstPage],
      };

      if (typeof window.v16PrepareNewNote === 'function') {
        window.v16PrepareNewNote(newNote, targetFolderId);
      }

      AppState.notes.unshift(newNote);
      saveState();

      renderHomeView();
      if (typeof window.v16PushNewBoxNote === 'function') {
        window.v16PushNewBoxNote(newNote);
      }
      openNoteEditor(newNote.id);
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
      const query = (AppState.homeUi.searchQuery || '').trim().toLowerCase();
      const allowedFolderIds = query
        ? (folderNode ? collectDescendantFolderIds(folderNode) : [selectedId])
        : [selectedId];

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
            ctx.drawImage(img, imgObj.x ?? 40, imgObj.y ?? 40, imgObj.width ?? 200, imgObj.height ?? 150);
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

      const buildBranchHtml = (nodes, depth = 0, parentId = null) => {
        return nodes
          .map((node) => {
            const hasChildren = Array.isArray(node.children) && node.children.length > 0;
            const showCaret = hasChildren || node.id === 'mybox' || node.id === 'classbox' || node.id === 'sharedbox';
            const isExpanded = AppState.expandedFolderIds.includes(node.id);
            const isSelected = AppState.selectedFolderId === node.id;
            const isDisabled = Boolean(node.disabled);
            const padLeft = 8 + depth * 22;

            const caretHtml = showCaret
              ? `<button type="button"
                         class="m3-tree-caret ${isExpanded ? 'is-expanded' : ''}"
                         data-toggle-folder="${node.id}"
                         aria-label="${node.name}を展開または折りたたみ">
                   <span class="material-symbols-outlined" style="font-size: 18px;">arrow_right</span>
                 </button>`
              : `<span class="w-6 flex-shrink-0"></span>`;

            let resolvedIcon = node.icon || 'folder';
            if (depth === 0) {
              if (node.id === 'calendar') resolvedIcon = 'calendar_month';
              else if (node.id === 'mybox' || node.id === 'classbox') resolvedIcon = 'inbox';
              else if (node.id === 'sharedbox') resolvedIcon = 'folder_shared';
              else if (node.id === 'past_classbox') resolvedIcon = 'archive';
            } else if (parentId === 'classbox' || node.type === 'class') {
              resolvedIcon = 'inbox';
            } else if (parentId === 'sharedbox' || node.type === 'sharedbox-item') {
              resolvedIcon = 'folder_shared';
            } else {
              resolvedIcon = 'folder';
            }
            const iconClass = (isSelected && (node.id === 'mybox' || (depth === 1 && parentId === 'classbox')))
              ? 'material-symbols-outlined v14-tray-filled'
              : 'material-symbols-outlined';
            const childrenHtml = hasChildren && isExpanded
              ? `<div class="space-y-0.5">${buildBranchHtml(node.children, depth + 1, node.id)}</div>`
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
                  <span class="${iconClass}" style="font-size: 20px; flex-shrink: 0;">${resolvedIcon}</span>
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

      const selectedId = AppState.selectedFolderId;
      const currentFolder = findFolderById(selectedId);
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
      const query = (AppState.homeUi.searchQuery || '').trim().toLowerCase();

      if (isGrid) {
        container.className = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5 sm:gap-6 items-start';
      } else {
        container.className = 'flex flex-col gap-2.5 max-w-4xl';
      }

      container.innerHTML = '';

      // 新規ノート作成カードの出し分け（クラスボックス/共有ボックスルートや生徒権限クラス内では非表示）
      let canCreateNew = selectedId !== 'classbox' && selectedId !== 'sharedbox' && selectedId !== 'past_classbox';
      if (canCreateNew && typeof window.v16CanCreateInFolder === 'function') {
        canCreateNew = window.v16CanCreateInFolder(selectedId);
      }

      if (canCreateNew) {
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
          if (isSelecting) return;
          if (typeof window.v151OpenNewNoteModal === 'function') window.v151OpenNewNoteModal();
          else createNewNote();
        });
        container.appendChild(newCard);
      }

      // 子フォルダカード描画（先頭付近、ノートより前に表示 — 本家 MetaMoji ClassRoom 準拠）
      let childFolders = Array.isArray(currentFolder?.children) ? currentFolder.children : [];
      if (query) {
        childFolders = childFolders.filter((cf) => (cf.name || '').toLowerCase().includes(query));
      }
      childFolders.forEach((child) => {
        const subCount = countFolderNotes(child);
        const fCard = document.createElement('div');
        fCard.dataset.folderCardId = child.id;
        const escName = String(child.name || 'フォルダ').replace(/[<>&"]/g, '');
        const metaDate = child.updatedAt ? `<div class="v16-folder-date">${child.updatedAt}</div>` : '';

        if (isGrid) {
          fCard.className = 'note-card-wrap v16-folder-card flex flex-col items-center cursor-pointer';
          fCard.innerHTML = `
            <div class="w-full flex items-center justify-center h-[124px]">
              <div class="v16-folder-glyph" aria-hidden="true">
                <svg viewBox="0 0 112 88" fill="none">
                  <path d="M8 14C8 9.6 11.6 6 16 6H39.5C42.2 6 44.7 7.3 46.2 9.6L50 15.2C51.5 17.4 54 18.8 56.7 18.8H96C100.4 18.8 104 22.4 104 26.8V74C104 78.4 100.4 82 96 82H16C11.6 82 8 78.4 8 74V14Z"
                        fill="#ECEEEF" stroke="#4D5462" stroke-width="2.4" stroke-linejoin="round" />
                  <path d="M8 28C8 24.5 10.8 21.8 14.3 21.8H97.7C101.2 21.8 104 24.5 104 28"
                        stroke="#4D5462" stroke-width="1.8" opacity="0.22" />
                </svg>
              </div>
            </div>
            <div class="mt-2 w-full px-1 text-center space-y-0.5">
              <div class="text-xs sm:text-sm font-bold truncate" title="${escName}">${escName}</div>
              <div class="v16-folder-count">${subCount}ノート</div>
              ${metaDate}
            </div>
          `;
        } else {
          fCard.className = 'note-card-wrap v16-folder-card m3-card px-4 py-2.5 flex items-center gap-3.5 cursor-pointer';
          fCard.innerHTML = `
            <div class="w-12 h-12 flex items-center justify-center flex-shrink-0">
              <span class="material-symbols-outlined" style="font-size: 32px; color: #4D5462;">folder</span>
            </div>
            <div class="flex-1 min-w-0">
              <div class="text-sm font-bold truncate">${escName}</div>
              <div class="text-xs mt-0.5">
                <span class="v16-folder-count font-semibold">${subCount}ノート</span>
                ${child.updatedAt ? ` <span style="color:var(--md-on-surface-variant);">・ 更新: ${child.updatedAt}</span>` : ''}
              </div>
            </div>
            <span class="material-symbols-outlined" style="color: var(--md-on-surface-variant);">chevron_right</span>
          `;
        }

        fCard.addEventListener('click', () => {
          const path = getFolderPath(child.id) || [];
          path.forEach((anc) => {
            if (!AppState.expandedFolderIds.includes(anc.id)) AppState.expandedFolderIds.push(anc.id);
          });
          AppState.selectedFolderId = child.id;
          AppState.homeUi.selectionMode = false;
          AppState.homeUi.selectedNoteIds = [];
          saveState();
          renderHomeView();
        });
        container.appendChild(fCard);
      });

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
          ? `<span class="material-symbols-outlined v14-note-cloud flex-shrink-0" style="font-size: 19px; color: #5BA4DB;" title="クラウド同期済み">cloud_download</span>`
          : '';

        const isSharedGroup = Boolean(note.boxKind === 'class' || note.boxKind === 'shared' || note.isClassNote || note.isSharedLesson);
        const groupBadgeHtml = isSharedGroup
          ? `<span class="v16-thumb-group-badge" title="${note.boxKind === 'shared' ? '共有ボックス（リアルタイム共同編集）' : 'クラスノート'}">
               <span class="material-symbols-outlined">group</span>
             </span>`
          : '';

        const creatorHtml = (note.boxKind === 'class' || note.isClassNote) && note.creatorName
          ? `<div class="v16-note-creator">【教】${String(note.creatorName).replace(/[<>&"]/g, '')}</div>`
          : (note.boxKind === 'shared' && note.creatorName
              ? `<div class="v16-note-creator">共有: ${String(note.creatorName).replace(/[<>&"]/g, '')}</div>`
              : '');

        const checkboxHtml = isSelecting
          ? `<div class="absolute top-2 left-2 z-10 w-6 h-6 rounded-full flex items-center justify-center shadow"
                  style="background-color: ${isChecked ? 'var(--md-primary)' : 'rgba(255,255,255,0.92)'}; border: 2px solid ${isChecked ? 'var(--md-primary)' : 'var(--md-outline)'}; color: #FFFFFF;">
               ${isChecked ? '<span class="material-symbols-outlined" style="font-size: 16px;">check</span>' : ''}
             </div>`
          : '';

        if (isGrid) {
          card.dataset.noteId = note.id;
          card.className = `note-card-wrap flex flex-col items-center cursor-pointer ${isChecked ? 'is-checked' : ''}`;
          const frameSizeClass = isLandscape ? 'w-[144px] h-[104px]' : 'w-[112px] h-[146px]';
          card.innerHTML = `
            <div class="w-full flex items-center justify-center h-[156px]">
              <div class="note-thumb-frame ${frameSizeClass}">
                ${checkboxHtml}
                <canvas class="block w-full h-full" data-thumb-canvas="${note.id}"></canvas>
                ${groupBadgeHtml}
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
              ${creatorHtml}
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
            <div class="note-thumb-frame w-12 h-14 flex-shrink-0 relative">
              <canvas class="block w-full h-full" data-thumb-canvas="${note.id}"></canvas>
              ${groupBadgeHtml}
            </div>
            <div class="flex-1 min-w-0">
              <div class="flex items-center gap-1.5">
                ${cloudIconHtml}
                <span class="text-sm font-bold truncate">${note.title}</span>
                ${submittedBadgeHtml}
              </div>
              <div class="text-xs mt-0.5 tabular-nums ${isLatest ? 'note-date-latest' : ''}"
                   style="${isLatest ? '' : 'color: var(--md-on-surface-variant);'}">
                更新: ${note.updatedAt || ''}　・　${(note.pages || []).length}ページ${note.creatorName ? `　・　${note.boxKind === 'class' ? '【教】' : ''}${note.creatorName}` : ''}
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

      // 空状態または検索結果が0件のときの案内メッセージ
      if (notes.length === 0 && childFolders.length === 0 && query !== '') {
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

      // ボックス見出し更新（パンくずリスト対応）
      const pathNodes = getFolderPath(AppState.selectedFolderId) || [findFolderById('mybox') || { id: 'mybox', name: 'マイボックス', icon: 'inbox' }];
      const rootNode = pathNodes[0];
      const folderNode = pathNodes[pathNodes.length - 1];
      const titleEl = document.getElementById('box-header-title');
      const iconEl = document.getElementById('box-header-icon');
      if (iconEl) {
        let hIco = rootNode.icon || 'inbox';
        if (rootNode.id === 'mybox' || rootNode.id === 'classbox') hIco = 'inbox';
        else if (rootNode.id === 'sharedbox') hIco = 'folder_shared';
        else if (rootNode.id === 'past_classbox') hIco = 'archive';
        iconEl.textContent = hIco;
      }
      if (titleEl) {
        titleEl.innerHTML = '';
        pathNodes.forEach((node, idx) => {
          if (idx > 0) {
            const sep = document.createElement('span');
            sep.className = 'v16-crumb-sep';
            sep.textContent = '>';
            titleEl.appendChild(sep);
          }
          if (idx < pathNodes.length - 1) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'v16-crumb-link';
            btn.textContent = node.name;
            btn.addEventListener('click', () => {
              AppState.selectedFolderId = node.id;
              AppState.homeUi.selectionMode = false;
              AppState.homeUi.selectedNoteIds = [];
              saveState();
              renderHomeView();
            });
            titleEl.appendChild(btn);
          } else {
            const cur = document.createElement('span');
            cur.className = 'v16-crumb-current';
            cur.textContent = node.name;
            titleEl.appendChild(cur);
          }
        });
      }
      if (typeof window.v16SyncHomeHeaderControls === 'function') {
        window.v16SyncHomeHeaderControls(pathNodes, folderNode);
      }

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

        const isShared = !!(note.isSharedLesson || note.shared || note.folderId === 'sharedbox');
        tabEl.innerHTML = `
          <button type="button" class="editor-tab-close v14-tab-close" data-close-tab="${note.id}" title="タブを閉じる" aria-label="タブを閉じる">
            <span class="material-symbols-outlined">cancel</span>
          </button>
          <span class="v14-tab-title">${note.title}</span>
          ${isShared ? '<span class="material-symbols-outlined v14-tab-share" title="共有中（授業ノート）">group</span>' : ''}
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
      } else if (tpl === 'ruled-wide') {
        // 横罫（ワイド・34px間隔）＋左マージン
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.28)';
        ctx.lineWidth = 1;
        for (let y = 66; y < h - 32; y += 34) {
          ctx.beginPath();
          ctx.moveTo(36, y);
          ctx.lineTo(w - 36, y);
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(211, 47, 47, 0.22)';
        ctx.beginPath();
        ctx.moveTo(64, 36);
        ctx.lineTo(64, h - 36);
        ctx.stroke();
      } else if (tpl === 'split') {
        // 2分割ノート（中央縦線＋ヘッダー区切り）
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.38)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(w / 2, 36);
        ctx.lineTo(w / 2, h - 36);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(36, 68);
        ctx.lineTo(w - 36, 68);
        ctx.stroke();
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
          ctx.drawImage(imgEl, imgObj.x ?? 40, imgObj.y ?? 40, imgObj.width ?? 200, imgObj.height ?? 150);
          ctx.restore();
        }
        drawMoveSelectionFrameIfNeeded(ctx, imgObj.id, imgObj.x ?? 40, imgObj.y ?? 40, imgObj.width ?? 200, imgObj.height ?? 150);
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

      // 4. テキスト＆付箋はネイティブ解像度の DOM レイヤーで鮮明描画するため Canvas 側は移動選択枠のみ描く
      (page.texts || []).forEach((t) => {
        const tx = t.x || 40;
        const ty = t.y || 40;
        const tw = t.width || 240;
        const th = t.height || 80;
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
      const FADE_MS = 1350;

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
          const rawAlpha = Math.max(0, 1 - age / FADE_MS);
          const alpha = Math.pow(rawAlpha, 1.35);
          if (alpha <= 0.01) continue;

          // 外側のやわらかい赤い光彩（IMG_5681 準拠）
          ctx.save();
          ctx.strokeStyle = `rgba(255, 36, 48, ${alpha * 0.34})`;
          ctx.shadowColor = `rgba(255, 24, 42, ${alpha * 0.72})`;
          ctx.shadowBlur = 10 * alpha + 2;
          ctx.lineWidth = 7.5 * (0.55 + 0.45 * alpha);
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();

          // 内側の鮮やかな赤芯
          ctx.shadowBlur = 0;
          ctx.strokeStyle = `rgba(235, 28, 36, ${alpha * 0.96})`;
          ctx.lineWidth = 3.2 * (0.5 + 0.5 * alpha);
          ctx.beginPath();
          ctx.moveTo(prev.x, prev.y);
          ctx.lineTo(curr.x, curr.y);
          ctx.stroke();
          ctx.restore();
        }

        // 先端の発光レッドドット
        const tip = pts[pts.length - 1];
        const tipAlpha = Math.max(0, 1 - (now - tip.t) / FADE_MS);
        if (tipAlpha > 0.05) {
          ctx.save();
          ctx.shadowColor = 'rgba(255, 24, 42, 0.85)';
          ctx.shadowBlur = 12;
          ctx.fillStyle = `rgba(240, 28, 36, ${tipAlpha * 0.95})`;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, 3.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = `rgba(255, 220, 224, ${tipAlpha * 0.9})`;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, 1.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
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
        const x = img.x ?? 40;
        const y = img.y ?? 40;
        const w = img.width ?? 200;
        const h = img.height ?? 150;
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
        if (e.pointerType !== 'touch') { try { vp.setPointerCapture(e.pointerId); } catch (_) {} }
      } else if (tool === 'pointer') {
        const pt = getEditorCanvasCoords(e.clientX, e.clientY);
        EditorRuntime.isLaserActive = true;
        EditorRuntime.laserPoints.push({ x: pt.x, y: pt.y, t: performance.now(), breakBefore: true });
        if (e.pointerType !== 'touch') { try { vp.setPointerCapture(e.pointerId); } catch (_) {} }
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
          if (e.pointerType !== 'touch') { try { vp.setPointerCapture(e.pointerId); } catch (_) {} }
          renderEditorCanvas();
        } else {
          EditorRuntime.selectedMoveObjId = null;
          EditorRuntime.isPanning = true;
          EditorRuntime.panStartClientX = e.clientX;
          EditorRuntime.panStartClientY = e.clientY;
          EditorRuntime.panStartScrollLeft = vp.scrollLeft;
          EditorRuntime.panStartScrollTop = vp.scrollTop;
          vp.classList.add('cursor-grabbing');
          if (e.pointerType !== 'touch') { try { vp.setPointerCapture(e.pointerId); } catch (_) {} }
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



    // === SLOT: STEP 4 ===

    /* =========================================================================
       Step 4: 手書き描画（書く）・消しゴム（消す）・投げ縄／矩形選択（選ぶ）
       ========================================================================= */

    /** ペン設定ポップオーバー用 12色カラーパレット */
    const STEP4_COLOR_PALETTE = [
      { name: '黒', hex: '#1C1B1F' },
      { name: 'グレー', hex: '#757575' },
      { name: '赤', hex: '#D32F2F' },
      { name: 'オレンジ', hex: '#F57C00' },
      { name: '黄', hex: '#FBC02D' },
      { name: '黄緑', hex: '#7CB342' },
      { name: '緑', hex: '#2E7D32' },
      { name: '水色', hex: '#0288D1' },
      { name: '青', hex: '#1E40AF' },
      { name: '紫', hex: '#7B1FA2' },
      { name: 'ピンク', hex: '#F06292' },
      { name: '茶', hex: '#6D4C41' },
    ];

    /** 定規・図形モード定義 */
    const STEP4_SHAPE_MODES = [
      { id: 'freehand', label: 'フリーハンド', icon: 'gesture' },
      { id: 'line',     label: '直線',         icon: 'pen_size_2' },
      { id: 'arrow',    label: '矢印',         icon: 'north_east' },
      { id: 'rect',     label: '四角形',       icon: 'rectangle' },
      { id: 'ellipse',  label: '楕円',         icon: 'circle' },
    ];

    /** Step 4 ランタイム状態 */
    const Step4State = {
      // 書くモード状態
      shapeMode: 'freehand',       // 'freehand' | 'line' | 'arrow' | 'rect' | 'ellipse'
      openPopover: null,           // null | 'pen-settings' | 'shape-picker'
      isDrawing: false,
      activePointerId: null,
      draftStroke: null,

      // 消すモード状態
      isErasing: false,
      eraserPreSnapshot: null,
      eraserDidErase: false,
      eraserCursor: null,          // { x, y } 論理座標（ホバー／ドラッグ中の消しゴム円表示用）
      STROKE_ERASER_RADIUS: 11,
      AREA_ERASER_RADIUS: 28,

      // 選ぶモード状態
      selectedStrokeIds: [],
      lastContextPageKey: '',
      isSelectingArea: false,
      lassoPoints: [],             // [{ x, y }, ...]
      selectRect: null,            // { x1, y1, x2, y2 }

      // 選択ストローク一括移動状態
      isMovingSelection: false,
      moveStartPt: null,
      moveOrigStrokesMap: null,    // Map<strokeId, Array<{x,y}>>
      movePreSnapshot: null,
      moveDidTranslate: false,
    };

    /* -------------------------------------------------------------------------
       4-1. ベジェ曲線＆図形ストローク描画（メイン・オーバーレイ・サムネイル共通）
       ------------------------------------------------------------------------- */

    /**
     * アクティブなペンプリセットオブジェクトを取得
     * @returns {Object}
     */
    function getActivePenPreset() {
      const found = AppState.penPresets.find((p) => p.id === AppState.editorUi.activePenPresetId);
      if (found) return found;
      AppState.editorUi.activePenPresetId = AppState.penPresets[0].id;
      return AppState.penPresets[0];
    }

    /**
     * 1本のストローク（フリーハンド二次ベジェ曲線 / 直線 / 矢印 / 四角形 / 楕円）を描画
     * @param {CanvasRenderingContext2D} ctx
     * @param {Object} stroke
     */
    function drawStrokeOnContext(ctx, stroke) {
      if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;

      const shapeType = stroke.shapeType || 'freehand';
      const pts = stroke.points;
      const width = Math.max(0.8, Number(stroke.width) || 2.5);
      const opacity = typeof stroke.opacity === 'number' ? stroke.opacity : 1;

      ctx.save();
      ctx.strokeStyle = stroke.color || '#1C1B1F';
      ctx.fillStyle = stroke.color || '#1C1B1F';
      ctx.globalAlpha = opacity;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (stroke.dashed) {
        ctx.setLineDash([Math.max(4, width * 2.2), Math.max(4, width * 1.8)]);
      }

      if (shapeType === 'line' && pts.length >= 2) {
        const p0 = pts[0];
        const p1 = pts[pts.length - 1];
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      } else if (shapeType === 'arrow' && pts.length >= 2) {
        const p0 = pts[0];
        const p1 = pts[pts.length - 1];
        const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
        const headLen = Math.max(12, width * 3.8);
        const spread = Math.PI / 6;

        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.moveTo(p1.x - headLen * Math.cos(angle - spread), p1.y - headLen * Math.sin(angle - spread));
        ctx.lineTo(p1.x, p1.y);
        ctx.lineTo(p1.x - headLen * Math.cos(angle + spread), p1.y - headLen * Math.sin(angle + spread));
        ctx.stroke();
      } else if (shapeType === 'rect' && pts.length >= 2) {
        const p0 = pts[0];
        const p1 = pts[pts.length - 1];
        const rx = Math.min(p0.x, p1.x);
        const ry = Math.min(p0.y, p1.y);
        const rw = Math.abs(p1.x - p0.x);
        const rh = Math.abs(p1.y - p0.y);
        ctx.beginPath();
        ctx.rect(rx, ry, rw, rh);
        ctx.stroke();
      } else if (shapeType === 'ellipse' && pts.length >= 2) {
        const p0 = pts[0];
        const p1 = pts[pts.length - 1];
        const cx = (p0.x + p1.x) / 2;
        const cy = (p0.y + p1.y) / 2;
        const rx = Math.max(0.5, Math.abs(p1.x - p0.x) / 2);
        const ry = Math.max(0.5, Math.abs(p1.y - p0.y) / 2);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // フリーハンド：二次ベジェ曲線（quadraticCurveTo）による滑らかなストローク描画
        if (pts.length === 1) {
          ctx.beginPath();
          ctx.arc(pts[0].x, pts[0].y, width / 2, 0, Math.PI * 2);
          ctx.fill();
        } else if (pts.length === 2) {
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          ctx.lineTo(pts[1].x, pts[1].y);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length - 1; i++) {
            const midX = (pts[i].x + pts[i + 1].x) / 2;
            const midY = (pts[i].y + pts[i + 1].y) / 2;
            ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
          }
          const last = pts[pts.length - 1];
          ctx.lineTo(last.x, last.y);
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    /* -------------------------------------------------------------------------
       4-2. 幾何計算ヘルパー（消しゴム判定・投げ縄／矩形選択・バウンディングボックス）
       ------------------------------------------------------------------------- */

    /**
     * 点 (px, py) と線分 (x1,y1)-(x2,y2) の最短距離を返す
     */
    function distancePointToSegment(px, py, x1, y1, x2, y2) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      if (lenSq === 0) return Math.hypot(px - x1, py - y1);
      let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
      t = Math.max(0, Math.min(1, t));
      const projX = x1 + t * dx;
      const projY = y1 + t * dy;
      return Math.hypot(px - projX, py - projY);
    }

    /**
     * ストローク（図形含む）の輪郭に沿ったサンプル点列を生成（当たり判定・選択判定用）
     * @param {Object} stroke
     * @returns {Array<{x: number, y: number}>}
     */
    function getStrokeSamplePoints(stroke) {
      const pts = stroke?.points || [];
      if (pts.length === 0) return [];
      const shapeType = stroke.shapeType || 'freehand';

      if (shapeType === 'freehand' || pts.length < 2) {
        return pts;
      }

      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const out = [];

      if (shapeType === 'line' || shapeType === 'arrow') {
        const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
        const steps = Math.max(2, Math.min(80, Math.ceil(dist / 8)));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          out.push({ x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t });
        }
        return out;
      }

      if (shapeType === 'rect') {
        const xMin = Math.min(p0.x, p1.x);
        const xMax = Math.max(p0.x, p1.x);
        const yMin = Math.min(p0.y, p1.y);
        const yMax = Math.max(p0.y, p1.y);
        const corners = [
          { x: xMin, y: yMin },
          { x: xMax, y: yMin },
          { x: xMax, y: yMax },
          { x: xMin, y: yMax },
          { x: xMin, y: yMin },
        ];
        for (let e = 0; e < 4; e++) {
          const a = corners[e];
          const b = corners[e + 1];
          const steps = Math.max(2, Math.min(30, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 10)));
          for (let i = 0; i < steps; i++) {
            const t = i / steps;
            out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
          }
        }
        out.push(corners[0]);
        return out;
      }

      if (shapeType === 'ellipse') {
        const cx = (p0.x + p1.x) / 2;
        const cy = (p0.y + p1.y) / 2;
        const rx = Math.abs(p1.x - p0.x) / 2;
        const ry = Math.abs(p1.y - p0.y) / 2;
        const steps = 36;
        for (let i = 0; i <= steps; i++) {
          const theta = (i / steps) * Math.PI * 2;
          out.push({ x: cx + Math.cos(theta) * rx, y: cy + Math.sin(theta) * ry });
        }
        return out;
      }

      return pts;
    }

    /**
     * 指定座標 (px, py) がストロークから半径 radius 以内にあるかを判定
     */
    function isStrokeHitByPoint(stroke, px, py, radius) {
      const samples = getStrokeSamplePoints(stroke);
      if (samples.length === 0) return false;
      const threshold = radius + (stroke.width || 2) * 0.5;

      if (samples.length === 1) {
        return Math.hypot(px - samples[0].x, py - samples[0].y) <= threshold;
      }
      for (let i = 0; i < samples.length - 1; i++) {
        const a = samples[i];
        const b = samples[i + 1];
        if (distancePointToSegment(px, py, a.x, a.y, b.x, b.y) <= threshold) {
          return true;
        }
      }
      return false;
    }

    /**
     * 多角形（投げ縄パス）の内側に点 (x, y) が含まれるかをレイキャスト法で判定
     */
    function isPointInPolygon(x, y, polygon) {
      let inside = false;
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i].x;
        const yi = polygon[i].y;
        const xj = polygon[j].x;
        const yj = polygon[j].y;
        const intersect =
          yi > y !== yj > y &&
          x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
        if (intersect) inside = !inside;
      }
      return inside;
    }

    /**
     * 選択中ストローク群のバウンディングボックスを計算
     * @returns {{ minX: number, minY: number, maxX: number, maxY: number } | null}
     */
    function getSelectedStrokesBounds() {
      const page = getActiveEditorPage();
      if (!page || Step4State.selectedStrokeIds.length === 0) return null;

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let count = 0;

      const selectedSet = new Set(Step4State.selectedStrokeIds);
      (page.strokes || []).forEach((s) => {
        if (!selectedSet.has(s.id)) return;
        const pts = getStrokeSamplePoints(s);
        pts.forEach((pt) => {
          if (pt.x < minX) minX = pt.x;
          if (pt.y < minY) minY = pt.y;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.y > maxY) maxY = pt.y;
          count++;
        });
      });

      if (count === 0) return null;
      return { minX: minX - 6, minY: minY - 6, maxX: maxX + 6, maxY: maxY + 6 };
    }

    /* -------------------------------------------------------------------------
       4-3. 上部中央フローティングピルバー＆設定ポップオーバー描画
       ------------------------------------------------------------------------- */

    /**
     * アクティブページ・ノートが切り替わった際に一時選択状態を自動クリア
     */
    function syncStep4PageContext() {
      const key = getPageHistoryKey();
      if (Step4State.lastContextPageKey !== key) {
        Step4State.lastContextPageKey = key;
        Step4State.selectedStrokeIds = [];
        Step4State.openPopover = null;
        Step4State.draftStroke = null;
        Step4State.lassoPoints = [];
        Step4State.selectRect = null;
      } else {
        // Undo/Redo で消えたストロークIDを除外
        const page = getActiveEditorPage();
        if (page && Step4State.selectedStrokeIds.length > 0) {
          const validSet = new Set((page.strokes || []).map((s) => s.id));
          Step4State.selectedStrokeIds = Step4State.selectedStrokeIds.filter((id) => validSet.has(id));
        }
      }
    }

    /**
     * 現在の編集モードに応じて上部中央フローティングピルバーを描画
     */
    function renderStep4Subbar() {
      const host = document.getElementById('editor-floating-subbar-host');
      if (!host) return;

      syncStep4PageContext();
      const tool = AppState.editorUi.activeTool || 'view';

      // Step 4 担当の3モード以外ではホストを空にする（Step 5 が text モードを担当）
      if (tool !== 'pen' && tool !== 'eraser' && tool !== 'select') {
        if (tool !== 'text') {
          host.innerHTML = '';
        }
        return;
      }

      if (tool === 'pen') {
        renderPenFloatingBar(host);
      } else if (tool === 'eraser') {
        renderEraserFloatingBar(host);
      } else if (tool === 'select') {
        renderSelectFloatingBar(host);
      }
    }

    /**
     * 1. 書くモード：5つのペンプリセット＋定規・図形切替ボタン＋設定ポップオーバー
     */
    function renderPenFloatingBar(host) {
      const activePreset = getActivePenPreset();
      const activeShape = STEP4_SHAPE_MODES.find((m) => m.id === Step4State.shapeMode) || STEP4_SHAPE_MODES[0];
      const isShapeNonFreehand = Step4State.shapeMode !== 'freehand';

      // 5つのペンプリセット丸型ボタン
      const presetBtnsHtml = AppState.penPresets
        .map((preset) => {
          const isActive = preset.id === activePreset.id;
          const previewH = Math.max(2, Math.min(13, preset.width * 0.72));
          return `
            <button type="button"
                    class="step4-circle-btn ${isActive ? 'is-active' : ''}"
                    data-step4-pen-id="${preset.id}"
                    title="${preset.name}（クリックで選択 / 再クリックで太さ・色・不透明度を編集）"
                    aria-label="${preset.name}">
              <span style="
                display: block;
                width: 20px;
                height: ${previewH}px;
                border-radius: 999px;
                background-color: ${preset.color};
                opacity: ${preset.opacity};
              "></span>
            </button>
          `;
        })
        .join('');

      // ペン設定ポップオーバーHTML（選択中ペン再クリックで展開）
      let popoverHtml = '';
      if (Step4State.openPopover === 'pen-settings') {
        const swatchesHtml = STEP4_COLOR_PALETTE.map((c) => {
          const isMatch = (activePreset.color || '').toLowerCase() === c.hex.toLowerCase();
          return `
            <button type="button"
                    class="step4-color-swatch ${isMatch ? 'is-active' : ''}"
                    data-pen-color-pick="${c.hex}"
                    style="background-color: ${c.hex};"
                    title="${c.name}"
                    aria-label="${c.name}"></button>
          `;
        }).join('');

        const opacityPct = Math.round((activePreset.opacity ?? 1) * 100);
        const previewLineH = Math.max(2, Math.min(28, activePreset.width));

        popoverHtml = `
          <div id="step4-pen-popover" class="step4-popover pointer-events-auto space-y-4">
            <div class="flex items-center justify-between gap-2">
              <div class="text-sm font-bold truncate">${activePreset.name}</div>
              <button type="button" id="btn-close-step4-popover" class="m3-icon-btn" style="width: 30px; height: 30px;" aria-label="閉じる">
                <span class="material-symbols-outlined" style="font-size: 18px;">close</span>
              </button>
            </div>

            <!-- ライブストロークプレビュー -->
            <div class="h-12 rounded-xl flex items-center justify-center px-4 border"
                 style="background-color: #FFFFFF; border-color: var(--md-outline-variant);">
              <div id="step4-pen-live-preview"
                   style="
                     width: 100%;
                     height: ${previewLineH}px;
                     border-radius: 999px;
                     background-color: ${activePreset.color};
                     opacity: ${activePreset.opacity};
                   "></div>
            </div>

            <!-- 太さスライダー -->
            <div class="space-y-1">
              <div class="flex items-center justify-between text-xs font-semibold">
                <span style="color: var(--md-on-surface-variant);">太さ</span>
                <span id="step4-width-val" class="tabular-nums">${Number(activePreset.width).toFixed(1)} px</span>
              </div>
              <input id="step4-width-slider"
                     type="range"
                     min="1"
                     max="32"
                     step="0.5"
                     value="${activePreset.width}"
                     class="step4-slider" />
            </div>

            <!-- 不透明度スライダー -->
            <div class="space-y-1">
              <div class="flex items-center justify-between text-xs font-semibold">
                <span style="color: var(--md-on-surface-variant);">不透明度</span>
                <span id="step4-opacity-val" class="tabular-nums">${opacityPct}%</span>
              </div>
              <input id="step4-opacity-slider"
                     type="range"
                     min="10"
                     max="100"
                     step="1"
                     value="${opacityPct}"
                     class="step4-slider" />
            </div>

            <!-- 12色カラーパレット -->
            <div class="space-y-1.5">
              <div class="text-xs font-semibold" style="color: var(--md-on-surface-variant);">カラーパレット（12色）</div>
              <div class="grid grid-cols-6 gap-2.5 place-items-center pt-0.5">
                ${swatchesHtml}
              </div>
            </div>
          </div>
        `;
      } else if (Step4State.openPopover === 'shape-picker') {
        const shapeItemsHtml = STEP4_SHAPE_MODES.map((m) => {
          const isActive = m.id === Step4State.shapeMode;
          return `
            <button type="button"
                    class="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs font-semibold border-0 cursor-pointer transition-colors"
                    data-step4-shape-pick="${m.id}"
                    style="
                      background-color: ${isActive ? 'var(--md-secondary-container)' : 'transparent'};
                      color: ${isActive ? 'var(--md-on-secondary-container)' : 'var(--md-on-surface)'};
                    ">
              <span class="material-symbols-outlined" style="font-size: 20px;">${m.icon}</span>
              <span class="flex-1">${m.label}</span>
              ${isActive ? '<span class="material-symbols-outlined" style="font-size: 18px; color: #D32F2F;">check</span>' : ''}
            </button>
          `;
        }).join('');

        popoverHtml = `
          <div id="step4-shape-popover" class="step4-popover pointer-events-auto" style="width: 230px; padding: 10px;">
            <div class="px-2 pb-2 mb-1 text-[11px] font-bold tracking-wider border-b"
                 style="color: var(--md-on-surface-variant); border-color: var(--md-outline-variant);">
              定規・図形モード
            </div>
            <div class="space-y-0.5">
              ${shapeItemsHtml}
            </div>
          </div>
        `;
      }

      host.innerHTML = `
        <div class="m3-pill pointer-events-auto px-2.5 py-1.5 gap-2" role="toolbar" aria-label="ペンプリセット">
          ${presetBtnsHtml}
          <span class="w-px h-6 mx-0.5" style="background-color: var(--md-outline-variant);"></span>
          <button type="button"
                  id="btn-step4-shape-toggle"
                  class="step4-circle-btn ${isShapeNonFreehand ? 'is-shape-active is-active' : ''}"
                  title="定規・図形切替（現在：${activeShape.label}）"
                  aria-label="定規・図形切替">
            <span class="material-symbols-outlined" style="font-size: 20px;">
              ${isShapeNonFreehand ? activeShape.icon : 'straighten'}
            </span>
          </button>
        </div>
        ${popoverHtml}
      `;

      // ペンプリセットクリック（未選択なら選択／選択中を再クリックで設定ポップオーバー開閉）
      host.querySelectorAll('[data-step4-pen-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const penId = btn.dataset.step4PenId;
          if (AppState.editorUi.activePenPresetId === penId) {
            Step4State.openPopover = Step4State.openPopover === 'pen-settings' ? null : 'pen-settings';
          } else {
            AppState.editorUi.activePenPresetId = penId;
            Step4State.openPopover = null;
            saveState();
          }
          renderStep4Subbar();
        });
      });

      // 右端：定規・図形切替ボタンクリック
      host.querySelector('#btn-step4-shape-toggle')?.addEventListener('click', (e) => {
        e.stopPropagation();
        Step4State.openPopover = Step4State.openPopover === 'shape-picker' ? null : 'shape-picker';
        renderStep4Subbar();
      });

      // ポップオーバー内クリックの伝播停止
      host.querySelector('.step4-popover')?.addEventListener('click', (e) => e.stopPropagation());

      // 閉じるボタン
      host.querySelector('#btn-close-step4-popover')?.addEventListener('click', () => {
        Step4State.openPopover = null;
        renderStep4Subbar();
      });

      // 太さスライダー（即時プリセット保存＆ピルバー反映）
      const widthSlider = host.querySelector('#step4-width-slider');
      if (widthSlider) {
        widthSlider.addEventListener('input', (e) => {
          const val = parseFloat(e.target.value);
          activePreset.width = val;
          saveState();

          const valEl = host.querySelector('#step4-width-val');
          if (valEl) valEl.textContent = `${val.toFixed(1)} px`;
          const preview = host.querySelector('#step4-pen-live-preview');
          if (preview) preview.style.height = `${Math.max(2, Math.min(28, val))}px`;

          // ピルバー内のアクティブ丸ボタンの太さも即時更新
          const activeDot = host.querySelector(`[data-step4-pen-id="${activePreset.id}"] span`);
          if (activeDot) activeDot.style.height = `${Math.max(2, Math.min(13, val * 0.72))}px`;
        });
      }

      // 不透明度スライダー（即時プリセット保存＆ピルバー反映）
      const opacitySlider = host.querySelector('#step4-opacity-slider');
      if (opacitySlider) {
        opacitySlider.addEventListener('input', (e) => {
          const pct = parseInt(e.target.value, 10);
          const alpha = Math.max(0.1, Math.min(1, pct / 100));
          activePreset.opacity = alpha;
          activePreset.type = alpha < 0.85 ? 'highlighter' : 'pen';
          saveState();

          const valEl = host.querySelector('#step4-opacity-val');
          if (valEl) valEl.textContent = `${pct}%`;
          const preview = host.querySelector('#step4-pen-live-preview');
          if (preview) preview.style.opacity = String(alpha);

          const activeDot = host.querySelector(`[data-step4-pen-id="${activePreset.id}"] span`);
          if (activeDot) activeDot.style.opacity = String(alpha);
        });
      }

      // 12色カラーパレットクリック（即時プリセット保存）
      host.querySelectorAll('[data-pen-color-pick]').forEach((sw) => {
        sw.addEventListener('click', () => {
          activePreset.color = sw.dataset.penColorPick;
          saveState();
          renderStep4Subbar();
        });
      });

      // 図形モード選択
      host.querySelectorAll('[data-step4-shape-pick]').forEach((item) => {
        item.addEventListener('click', () => {
          Step4State.shapeMode = item.dataset.step4ShapePick;
          Step4State.openPopover = null;
          renderStep4Subbar();
          const chosen = STEP4_SHAPE_MODES.find((m) => m.id === Step4State.shapeMode);
          if (chosen) showSnackbar(`描画モード：${chosen.label}`, { duration: 1800 });
        });
      });
    }

    /**
     * 2. 消すモード：ストローク消しゴム / 範囲消しゴム / このページの手書きを全消去
     */
    function renderEraserFloatingBar(host) {
      const mode = AppState.editorUi.eraserMode === 'point' ? 'point' : 'stroke';
      const sizeKey = AppState.editorUi.eraserSize || 'large';
      const radiusMap = { small: 10, medium: 20, large: 36 };
      const activeR = radiusMap[sizeKey] || 20;
      Step4State.STROKE_ERASER_RADIUS = activeR;
      Step4State.AREA_ERASER_RADIUS = activeR;

      const menuOpen = Step4State.openPopover === 'eraser-menu';
      const sizes = [
        { id: 'small', strokeW: 2.2, label: '細い消しゴム' },
        { id: 'medium', strokeW: 5.5, label: '標準消しゴム' },
        { id: 'large', strokeW: 9.2, label: '太い消しゴム' },
      ];

      host.innerHTML = `
        <div class="v151-eraser-pill pointer-events-auto" role="toolbar" aria-label="消しゴム設定">
          ${sizes.map((s) => `
            <button type="button"
                    class="v151-eraser-circle ${sizeKey === s.id ? 'is-active' : ''}"
                    data-step4-eraser-size="${s.id}"
                    title="${s.label}"
                    aria-label="${s.label}">
              <svg viewBox="0 0 28 28" width="26" height="26" fill="none" aria-hidden="true">
                <path d="M6.5 19.5C9.5 13 15 9.5 21.5 9" stroke="#B6B6BE" stroke-width="${s.strokeW}" stroke-linecap="round"/>
              </svg>
            </button>
          `).join('')}

          <button type="button"
                  id="btn-step4-eraser-more"
                  class="v151-eraser-circle ${menuOpen ? 'is-active' : ''}"
                  title="消しゴム詳細設定・全消去"
                  aria-label="消しゴム詳細設定">
            <svg viewBox="0 0 26 26" width="24" height="24" fill="none" aria-hidden="true">
              <rect x="4" y="3.5" width="12.5" height="16.5" rx="1" fill="#FFFFFF" stroke="#C83232" stroke-width="1.35"/>
              <g transform="rotate(-45 16.5 17.5)">
                <rect x="11" y="14.5" width="11" height="5.6" rx="1" fill="#C83232"/>
                <rect x="11" y="14.5" width="3.8" height="5.6" rx="0.6" fill="#FFFFFF" stroke="#C83232" stroke-width="1.2"/>
              </g>
            </svg>
          </button>
        </div>
        ${menuOpen ? `
          <div class="v151-eraser-menu pointer-events-auto" role="menu">
            <button type="button" class="v151-eraser-menu-btn" data-step4-eraser-mode="${mode === 'stroke' ? 'point' : 'stroke'}">
              <span>${mode === 'stroke' ? 'ストローク消しゴム' : '範囲消しゴム'}</span>
              <span class="text-xs font-bold" style="color:#C83232;">${mode === 'stroke' ? 'ストローク単位' : 'なぞった部分'}</span>
            </button>
            <button type="button" id="btn-step4-clear-all-strokes" class="v151-eraser-menu-btn" style="color:#C83232;">
              <span>このページの手書きを全消去</span>
              <span class="material-symbols-outlined" style="font-size:18px;">delete_sweep</span>
            </button>
          </div>
        ` : ''}
      `;

      host.querySelectorAll('[data-step4-eraser-size]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          AppState.editorUi.eraserSize = btn.dataset.step4EraserSize;
          Step4State.openPopover = null;
          saveState();
          renderStep4Subbar();
        });
      });

      host.querySelector('#btn-step4-eraser-more')?.addEventListener('click', (e) => {
        e.stopPropagation();
        Step4State.openPopover = Step4State.openPopover === 'eraser-menu' ? null : 'eraser-menu';
        renderStep4Subbar();
      });

      host.querySelectorAll('[data-step4-eraser-mode]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          AppState.editorUi.eraserMode = btn.dataset.step4EraserMode;
          Step4State.openPopover = null;
          saveState();
          renderStep4Subbar();
        });
      });

      host.querySelector('#btn-step4-clear-all-strokes')?.addEventListener('click', (e) => {
        e.stopPropagation();
        Step4State.openPopover = null;
        const page = getActiveEditorPage();
        if (!page || !page.strokes || page.strokes.length === 0) {
          if (typeof v14ShowLiquidGlassAlert === 'function') {
            v14ShowLiquidGlassAlert('消去する手書きはありません', 'このページには手書きストロークがありません。');
          }
          renderStep4Subbar();
          return;
        }
        renderStep4Subbar();
        openClearStrokesConfirmModal();
      });
    }

    /**
     * 3. 選ぶモード：左・投げ縄選択 / 右・矩形選択 ＋ 選択中ミニバー（複製・削除・選択解除）
     */
    function renderSelectFloatingBar(host) {
      const selMode = AppState.editorUi.selectMode === 'rect' ? 'rect' : 'lasso';
      const selectedCount = Step4State.selectedStrokeIds.length;

      const miniBarHtml = selectedCount > 0
        ? `
          <div class="m3-pill pointer-events-auto px-2.5 py-1 gap-1.5" role="toolbar" aria-label="選択ストローク操作">
            <span class="text-xs font-bold px-2" style="color: var(--md-primary);">
              ${selectedCount}本選択中
            </span>
            <span class="w-px h-4" style="background-color: var(--md-outline-variant);"></span>
            <button type="button" id="btn-step4-sel-dup" class="step4-pill-chip" style="height: 32px; padding: 0 10px;">
              <span class="material-symbols-outlined" style="font-size: 17px;">content_copy</span>
              <span>複製</span>
            </button>
            <button type="button" id="btn-step4-sel-del" class="step4-pill-chip is-danger" style="height: 32px; padding: 0 10px;">
              <span class="material-symbols-outlined" style="font-size: 17px;">delete</span>
              <span>削除</span>
            </button>
            <button type="button" id="btn-step4-sel-clear" class="step4-pill-chip" style="height: 32px; padding: 0 10px;">
              <span class="material-symbols-outlined" style="font-size: 17px;">deselect</span>
              <span>選択解除</span>
            </button>
          </div>
        `
        : '';

      host.innerHTML = `
        <div class="m3-pill pointer-events-auto px-2.5 py-1.5 gap-2" role="toolbar" aria-label="選択方法切替">
          <button type="button"
                  class="step4-circle-btn ${selMode === 'lasso' ? 'is-active' : ''}"
                  data-step4-select-mode="lasso"
                  title="投げ縄選択（自由曲線で囲む）"
                  aria-label="投げ縄選択">
            <span class="material-symbols-outlined" style="font-size: 20px;">lasso_select</span>
          </button>

          <button type="button"
                  class="step4-circle-btn ${selMode === 'rect' ? 'is-active' : ''}"
                  data-step4-select-mode="rect"
                  title="矩形選択（四角で囲む）"
                  aria-label="矩形選択">
            <span class="material-symbols-outlined" style="font-size: 20px;">select</span>
          </button>
        </div>
        ${miniBarHtml}
      `;

      host.querySelectorAll('[data-step4-select-mode]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          AppState.editorUi.selectMode = btn.dataset.step4SelectMode;
          saveState();
          renderStep4Subbar();
          showSnackbar(
            AppState.editorUi.selectMode === 'lasso' ? '投げ縄選択（自由曲線で囲む）' : '矩形選択（四角で囲む）',
            { duration: 1600 }
          );
        });
      });

      host.querySelector('#btn-step4-sel-dup')?.addEventListener('click', (e) => {
        e.stopPropagation();
        duplicateSelectedStrokes();
      });
      host.querySelector('#btn-step4-sel-del')?.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteSelectedStrokes();
      });
      host.querySelector('#btn-step4-sel-clear')?.addEventListener('click', (e) => {
        e.stopPropagation();
        clearStrokeSelection();
      });
    }

    /* -------------------------------------------------------------------------
       4-4. オーバーレイ Canvas 描画（ライブ描画・図形プレビュー・消しゴム円・選択枠）
       ------------------------------------------------------------------------- */
    function renderStep4Overlay() {
      const overlayCanvas = document.getElementById('editor-overlay-canvas');
      if (!overlayCanvas) return;
      const ctx = overlayCanvas.getContext('2d');
      if (!ctx) return;

      syncStep4PageContext();

      const zoom = AppState.editorUi.zoom || 1.0;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, overlayCanvas.width, overlayCanvas.height);

      ctx.setTransform(zoom * dpr, 0, 0, zoom * dpr, 0, 0);

      // 1. 書くモード：ドラッグ中のライブストローク / 図形プレビュー描画
      if (Step4State.draftStroke) {
        const draft = Step4State.draftStroke;
        drawStrokeOnContext(ctx, draft);

        // 図形モード（直線・矢印・四角形・楕円）の補助ガイド枠
        if (draft.shapeType && draft.shapeType !== 'freehand' && draft.points.length >= 2) {
          const p0 = draft.points[0];
          const p1 = draft.points[draft.points.length - 1];
          ctx.save();
          ctx.strokeStyle = 'rgba(25, 118, 210, 0.55)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          if (draft.shapeType === 'ellipse') {
            ctx.strokeRect(
              Math.min(p0.x, p1.x),
              Math.min(p0.y, p1.y),
              Math.abs(p1.x - p0.x),
              Math.abs(p1.y - p0.y)
            );
          }
          // 始点・終点ドット
          ctx.setLineDash([]);
          ctx.fillStyle = '#1976D2';
          [p0, p1].forEach((pt) => {
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, 3.2, 0, Math.PI * 2);
            ctx.fill();
          });
          ctx.restore();
        }
      }

      // 2. 消すモード：消しゴムカーソル円の表示
      if (AppState.editorUi.activeTool === 'eraser' && Step4State.eraserCursor) {
        const r = AppState.editorUi.eraserMode === 'point'
          ? Step4State.AREA_ERASER_RADIUS
          : Step4State.STROKE_ERASER_RADIUS;
        const { x, y } = Step4State.eraserCursor;

        ctx.save();
        ctx.fillStyle = AppState.editorUi.eraserMode === 'point'
          ? 'rgba(211, 47, 47, 0.14)'
          : 'rgba(100, 116, 139, 0.14)';
        ctx.strokeStyle = AppState.editorUi.eraserMode === 'point'
          ? 'rgba(211, 47, 47, 0.85)'
          : 'rgba(51, 65, 85, 0.85)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash(AppState.editorUi.eraserMode === 'point' ? [] : [4, 3]);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      // 3. 選ぶモード：投げ縄パス / 矩形選択ドラッグ中プレビュー
      if (AppState.editorUi.activeTool === 'select') {
        if (Step4State.isSelectingArea && Step4State.lassoPoints.length > 1) {
          const pts = Step4State.lassoPoints;
          ctx.save();
          ctx.strokeStyle = 'rgba(211, 47, 47, 0.42)';
          ctx.lineWidth = 3.0;
          ctx.lineCap = 'butt';
          ctx.lineJoin = 'round';
          ctx.setLineDash([3.5, 4.5]);
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i].x, pts[i].y);
          }
          ctx.stroke();
          ctx.restore();
        }

        if (Step4State.isSelectingArea && Step4State.selectRect) {
          const r = Step4State.selectRect;
          const rx = Math.min(r.x1, r.x2);
          const ry = Math.min(r.y1, r.y2);
          const rw = Math.abs(r.x2 - r.x1);
          const rh = Math.abs(r.y2 - r.y1);
          ctx.save();
          ctx.fillStyle = 'rgba(211, 47, 47, 0.04)';
          ctx.strokeStyle = 'rgba(211, 47, 47, 0.48)';
          ctx.lineWidth = 2.6;
          ctx.setLineDash([4, 4]);
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeRect(rx, ry, rw, rh);
          ctx.restore();
        }

        // 選択中ストローク群の青い破線バウンディングボックス
        const bounds = getSelectedStrokesBounds();
        if (bounds) {
          const bw = bounds.maxX - bounds.minX;
          const bh = bounds.maxY - bounds.minY;

          ctx.save();
          ctx.fillStyle = 'rgba(25, 118, 210, 0.06)';
          ctx.fillRect(bounds.minX, bounds.minY, bw, bh);

          ctx.strokeStyle = '#1976D2';
          ctx.lineWidth = 1.8;
          ctx.setLineDash([6, 4]);
          ctx.strokeRect(bounds.minX, bounds.minY, bw, bh);
          ctx.setLineDash([]);

          // 四隅の青いハンドル
          const corners = [
            [bounds.minX, bounds.minY],
            [bounds.maxX, bounds.minY],
            [bounds.minX, bounds.maxY],
            [bounds.maxX, bounds.maxY],
          ];
          ctx.fillStyle = '#FFFFFF';
          corners.forEach(([cx, cy]) => {
            ctx.beginPath();
            ctx.arc(cx, cy, 4.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          });
          ctx.restore();
        }
      }

      ctx.restore();
    }

    /* -------------------------------------------------------------------------
       4-5. 消しゴム実行ロジック（ストローク消しゴム / 範囲消しゴム）
       ------------------------------------------------------------------------- */
    function applyEraserAtPoint(pt) {
      const page = getActiveEditorPage();
      if (!page || !Array.isArray(page.strokes) || page.strokes.length === 0) return;

      const mode = AppState.editorUi.eraserMode === 'point' ? 'point' : 'stroke';

      if (mode === 'stroke') {
        // ストローク消しゴム：一定距離内のストロークを1本丸ごと消去
        const r = Step4State.STROKE_ERASER_RADIUS;
        const remaining = [];
        let removedAny = false;

        for (const stroke of page.strokes) {
          if (isStrokeHitByPoint(stroke, pt.x, pt.y, r)) {
            removedAny = true;
          } else {
            remaining.push(stroke);
          }
        }

        if (removedAny) {
          if (!Step4State.eraserDidErase) {
            Step4State.eraserDidErase = true;
          }
          page.strokes = remaining;
          renderEditorCanvas();
        }
      } else {
        // 範囲消しゴム：太めの判定円で触れた部分を消去（フリーハンドは部分分割・図形は丸ごと消去）
        const r = Step4State.AREA_ERASER_RADIUS;
        const nextStrokes = [];
        let changed = false;

        for (const stroke of page.strokes) {
          const shapeType = stroke.shapeType || 'freehand';
          if (shapeType !== 'freehand') {
            if (isStrokeHitByPoint(stroke, pt.x, pt.y, r)) {
              changed = true;
            } else {
              nextStrokes.push(stroke);
            }
            continue;
          }

          const pts = stroke.points || [];
          if (!isStrokeHitByPoint(stroke, pt.x, pt.y, r)) {
            nextStrokes.push(stroke);
            continue;
          }

          // 範囲内に入った点を除外して、残った連続区間を分割ストロークとして保持
          changed = true;
          const hitRadius = r + (stroke.width || 2) * 0.35;
          let segment = [];

          for (let i = 0; i < pts.length; i++) {
            const p = pts[i];
            const inside = Math.hypot(p.x - pt.x, p.y - pt.y) <= hitRadius;
            if (!inside) {
              segment.push(p);
            } else {
              if (segment.length >= 2) {
                nextStrokes.push({
                  ...stroke,
                  id: generateId('stroke'),
                  points: segment,
                });
              }
              segment = [];
            }
          }
          if (segment.length >= 2) {
            nextStrokes.push({
              ...stroke,
              id: generateId('stroke'),
              points: segment,
            });
          }
        }

        if (changed) {
          if (!Step4State.eraserDidErase) {
            Step4State.eraserDidErase = true;
          }
          page.strokes = nextStrokes;
          renderEditorCanvas();
        }
      }
    }

    /* -------------------------------------------------------------------------
       4-6. 選択モード操作（選択確定・複製・削除・解除）
       ------------------------------------------------------------------------- */

    /**
     * 投げ縄または矩形範囲と重なるストロークID一覧を確定
     */
    function finalizeSelectionArea() {
      const page = getActiveEditorPage();
      if (!page) return;

      const selMode = AppState.editorUi.selectMode === 'rect' ? 'rect' : 'lasso';
      const hitIds = [];

      if (selMode === 'lasso') {
        const poly = Step4State.lassoPoints;
        if (poly.length >= 3) {
          // 投げ縄の簡易バウンディングボックス
          let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;
          poly.forEach((p) => {
            if (p.x < pMinX) pMinX = p.x;
            if (p.y < pMinY) pMinY = p.y;
            if (p.x > pMaxX) pMaxX = p.x;
            if (p.y > pMaxY) pMaxY = p.y;
          });

          (page.strokes || []).forEach((stroke) => {
            const samples = getStrokeSamplePoints(stroke);
            const hit = samples.some((pt) => {
              if (pt.x < pMinX || pt.x > pMaxX || pt.y < pMinY || pt.y > pMaxY) return false;
              return isPointInPolygon(pt.x, pt.y, poly);
            });
            if (hit) hitIds.push(stroke.id);
          });
        }
      } else if (Step4State.selectRect) {
        const r = Step4State.selectRect;
        const rxMin = Math.min(r.x1, r.x2);
        const rxMax = Math.max(r.x1, r.x2);
        const ryMin = Math.min(r.y1, r.y2);
        const ryMax = Math.max(r.y1, r.y2);

        if (rxMax - rxMin > 3 || ryMax - ryMin > 3) {
          (page.strokes || []).forEach((stroke) => {
            const samples = getStrokeSamplePoints(stroke);
            const hit = samples.some((pt) =>
              pt.x >= rxMin && pt.x <= rxMax && pt.y >= ryMin && pt.y <= ryMax
            );
            if (hit) hitIds.push(stroke.id);
          });
        }
      }

      Step4State.selectedStrokeIds = hitIds;
      Step4State.lassoPoints = [];
      Step4State.selectRect = null;
      renderStep4Subbar();
      renderStep4Overlay();
    }

    /** 選択中ストロークを複製 */
    function duplicateSelectedStrokes() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page || Step4State.selectedStrokeIds.length === 0) return;

      pushEditorUndoSnapshot();
      const offset = 22;
      const newIds = [];

      const targets = (page.strokes || []).filter((s) => Step4State.selectedStrokeIds.includes(s.id));
      targets.forEach((src) => {
        const cloned = deepClone(src);
        cloned.id = generateId('stroke');
        cloned.points = (cloned.points || []).map((pt) => ({
          ...pt,
          x: pt.x + offset,
          y: pt.y + offset,
        }));
        page.strokes.push(cloned);
        newIds.push(cloned.id);
      });

      Step4State.selectedStrokeIds = newIds;
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
      renderStep4Subbar();
      showSnackbar(`${newIds.length}本のストロークを複製しました`, { duration: 1800 });
    }

    /** 選択中ストロークを削除 */
    function deleteSelectedStrokes() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page || Step4State.selectedStrokeIds.length === 0) return;

      const count = Step4State.selectedStrokeIds.length;
      pushEditorUndoSnapshot();
      page.strokes = (page.strokes || []).filter((s) => !Step4State.selectedStrokeIds.includes(s.id));
      Step4State.selectedStrokeIds = [];
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
      renderStep4Subbar();
      showSnackbar(`${count}本のストロークを削除しました`, { duration: 1800 });
    }

    /** ストローク選択を解除 */
    function clearStrokeSelection() {
      Step4State.selectedStrokeIds = [];
      renderStep4Subbar();
      renderStep4Overlay();
    }

    /* -------------------------------------------------------------------------
       4-7. ポインターイベントハンドラ（書く / 消す / 選ぶ）
       ------------------------------------------------------------------------- */

    /**
     * Step 3 の handleEditorPointerDown から委譲されるポインターダウン処理
     * @param {PointerEvent} e
     */
    function handleStep4PointerDown(e) {
      const vp = document.getElementById('editor-viewport');
      const tool = AppState.editorUi.activeTool;

      // ポップオーバーが開いていた場合は閉じて描画誤爆を防止
      if (Step4State.openPopover) {
        Step4State.openPopover = null;
        renderStep4Subbar();
        return;
      }

      const pt = getEditorCanvasCoords(e.clientX, e.clientY);

      if (tool === 'pen') {
        const preset = getActivePenPreset();
        Step4State.isDrawing = true;
        Step4State.activePointerId = e.pointerId;
        Step4State.draftStroke = {
          id: generateId('stroke'),
          presetId: preset.id,
          color: preset.color,
          width: preset.width,
          opacity: preset.opacity,
          type: preset.type || 'pen',
          dashed: Boolean(preset.dashed),
          shapeType: Step4State.shapeMode || 'freehand',
          points: [{ x: pt.x, y: pt.y, p: e.pressure || 0.5 }],
        };
        if (e.pointerType !== 'touch') { try { vp.setPointerCapture(e.pointerId); } catch (_) {} }
        renderStep4Overlay();
      } else if (tool === 'eraser') {
        const page = getActiveEditorPage();
        Step4State.isErasing = true;
        Step4State.activePointerId = e.pointerId;
        Step4State.eraserPreSnapshot = page ? deepClone(page) : null;
        Step4State.eraserDidErase = false;
        Step4State.eraserCursor = { x: pt.x, y: pt.y };
        if (e.pointerType !== 'touch') { try { vp.setPointerCapture(e.pointerId); } catch (_) {} }
        applyEraserAtPoint(pt);
        renderStep4Overlay();
      } else if (tool === 'select') {
        Step4State.activePointerId = e.pointerId;
        if (e.pointerType !== 'touch') { try { vp.setPointerCapture(e.pointerId); } catch (_) {} }

        // すでに選択中のバウンディングボックス内をタップ／ドラッグした場合は一括移動を開始
        const bounds = getSelectedStrokesBounds();
        if (
          bounds &&
          pt.x >= bounds.minX &&
          pt.x <= bounds.maxX &&
          pt.y >= bounds.minY &&
          pt.y <= bounds.maxY
        ) {
          const page = getActiveEditorPage();
          Step4State.isMovingSelection = true;
          Step4State.moveStartPt = { x: pt.x, y: pt.y };
          Step4State.movePreSnapshot = page ? deepClone(page) : null;
          Step4State.moveDidTranslate = false;
          Step4State.moveOrigStrokesMap = new Map();
          (page?.strokes || []).forEach((s) => {
            if (Step4State.selectedStrokeIds.includes(s.id)) {
              Step4State.moveOrigStrokesMap.set(s.id, deepClone(s.points));
            }
          });
          return;
        }

        // それ以外は新規選択開始（既存選択をクリア）
        Step4State.selectedStrokeIds = [];
        Step4State.isSelectingArea = true;
        if (AppState.editorUi.selectMode === 'rect') {
          Step4State.selectRect = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y };
          Step4State.lassoPoints = [];
        } else {
          Step4State.lassoPoints = [{ x: pt.x, y: pt.y }];
          Step4State.selectRect = null;
        }
        renderStep4Subbar();
        renderStep4Overlay();
      }
    }

    /**
     * Step 3 の handleEditorPointerMove から委譲されるポインタームーブ処理
     * @param {PointerEvent} e
     */
    function handleStep4PointerMove(e) {
      const tool = AppState.editorUi.activeTool;
      const pt = getEditorCanvasCoords(e.clientX, e.clientY);

      if (tool === 'pen' && Step4State.isDrawing && Step4State.draftStroke) {
        const draft = Step4State.draftStroke;
        if (draft.shapeType === 'freehand') {
          const last = draft.points[draft.points.length - 1];
          // 微小なノイズ点を間引いてベジェ曲線を滑らかに保つ
          if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
            draft.points.push({ x: pt.x, y: pt.y, p: e.pressure || 0.5 });
          }
        } else {
          // 図形モード：始点と現在終点の2点のみ更新してプレビュー描画
          if (draft.points.length === 1) {
            draft.points.push({ x: pt.x, y: pt.y });
          } else {
            draft.points[1] = { x: pt.x, y: pt.y };
          }
        }
        renderStep4Overlay();
      } else if (tool === 'eraser') {
        Step4State.eraserCursor = { x: pt.x, y: pt.y };
        if (Step4State.isErasing) {
          applyEraserAtPoint(pt);
        }
        renderStep4Overlay();
      } else if (tool === 'select') {
        if (Step4State.isMovingSelection && Step4State.moveStartPt && Step4State.moveOrigStrokesMap) {
          const dx = pt.x - Step4State.moveStartPt.x;
          const dy = pt.y - Step4State.moveStartPt.y;
          if (Math.hypot(dx, dy) > 1.5) {
            Step4State.moveDidTranslate = true;
          }
          const page = getActiveEditorPage();
          (page?.strokes || []).forEach((s) => {
            const origPts = Step4State.moveOrigStrokesMap.get(s.id);
            if (!origPts) return;
            s.points = origPts.map((op) => ({ ...op, x: op.x + dx, y: op.y + dy }));
          });
          renderEditorCanvas();
        } else if (Step4State.isSelectingArea) {
          if (AppState.editorUi.selectMode === 'rect' && Step4State.selectRect) {
            Step4State.selectRect.x2 = pt.x;
            Step4State.selectRect.y2 = pt.y;
          } else {
            const last = Step4State.lassoPoints[Step4State.lassoPoints.length - 1];
            if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
              Step4State.lassoPoints.push({ x: pt.x, y: pt.y });
            }
          }
          renderStep4Overlay();
        }
      }
    }

    /**
     * Step 3 の handleEditorPointerUp から委譲されるポインターアップ／キャンセル処理
     * @param {PointerEvent} e
     */
    function handleStep4PointerUp(e) {
      const vp = document.getElementById('editor-viewport');
      const tool = AppState.editorUi.activeTool;

      if (tool === 'pen' && Step4State.isDrawing && Step4State.draftStroke) {
        const draft = Step4State.draftStroke;
        const note = getActiveEditorNote();
        const page = getActiveEditorPage();

        // 図形モードでドラッグ距離が極小の場合は空描画を防止
        const isTinyShape =
          draft.shapeType !== 'freehand' &&
          (draft.points.length < 2 ||
            Math.hypot(
              draft.points[1].x - draft.points[0].x,
              draft.points[1].y - draft.points[0].y
            ) < 3);

        if (note && page && !isTinyShape) {
          pushEditorUndoSnapshot();
          page.strokes.push(draft);
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
        }

        Step4State.isDrawing = false;
        Step4State.draftStroke = null;
        Step4State.activePointerId = null;
        renderEditorCanvas();
      } else if (tool === 'eraser' && Step4State.isErasing) {
        if (Step4State.eraserDidErase && Step4State.eraserPreSnapshot) {
          pushEditorUndoSnapshot(Step4State.eraserPreSnapshot);
          const note = getActiveEditorNote();
          if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
        }
        Step4State.isErasing = false;
        Step4State.eraserPreSnapshot = null;
        Step4State.eraserDidErase = false;
        Step4State.activePointerId = null;
        renderStep4Overlay();
      } else if (tool === 'select') {
        if (Step4State.isMovingSelection) {
          if (Step4State.moveDidTranslate && Step4State.movePreSnapshot) {
            pushEditorUndoSnapshot(Step4State.movePreSnapshot);
            const note = getActiveEditorNote();
            if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
            saveState();
          }
          Step4State.isMovingSelection = false;
          Step4State.moveStartPt = null;
          Step4State.moveOrigStrokesMap = null;
          Step4State.movePreSnapshot = null;
          Step4State.moveDidTranslate = false;
          renderStep4Overlay();
        } else if (Step4State.isSelectingArea) {
          Step4State.isSelectingArea = false;
          finalizeSelectionArea();
        }
        Step4State.activePointerId = null;
      }

      if (vp) {
        try { vp.releasePointerCapture(e.pointerId); } catch (_) {}
      }
    }

    /* -------------------------------------------------------------------------
       4-8. 全消去確認モーダル・モード切替フック・初期化
       ------------------------------------------------------------------------- */
    function openClearStrokesConfirmModal() {
      document.getElementById('step4-clear-strokes-modal')?.classList.remove('hidden');
    }

    function closeClearStrokesConfirmModal() {
      document.getElementById('step4-clear-strokes-modal')?.classList.add('hidden');
    }

    function executeClearAllStrokesOnPage() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      closeClearStrokesConfirmModal();
      if (!note || !page || !page.strokes || page.strokes.length === 0) return;

      pushEditorUndoSnapshot();
      const clearedCount = page.strokes.length;
      page.strokes = [];
      Step4State.selectedStrokeIds = [];
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
      renderStep4Subbar();

      showSnackbar(`このページの手書き（${clearedCount}本）をすべて消去しました`, {
        duration: 4500,
        actionLabel: '元に戻す',
        onAction: () => performEditorUndo(),
      });
    }

    /**
     * Step 3 の setEditorActiveTool から呼び出されるツール切替通知フック
     * @param {string} tool
     */
    function onEditorToolChanged(tool) {
      Step4State.openPopover = null;
      Step4State.eraserCursor = null;
      if (tool !== 'select') {
        Step4State.selectedStrokeIds = [];
      }
      renderStep4Subbar();
      renderStep4Overlay();

      if (typeof onStep5ToolChanged === 'function') {
        onStep5ToolChanged(tool);
      }
    }

    /**
     * Step 4 初期化フック（initApp() から自動呼び出し）
     */
    function initStep4Drawing() {
      // 全消去確認モーダルイベント
      const modal = document.getElementById('step4-clear-strokes-modal');
      document.getElementById('btn-cancel-clear-strokes')?.addEventListener('click', closeClearStrokesConfirmModal);
      document.getElementById('btn-confirm-clear-strokes')?.addEventListener('click', executeClearAllStrokesOnPage);
      modal?.addEventListener('click', (e) => {
        if (e.target === modal) closeClearStrokesConfirmModal();
      });

      // ビューポートからカーソルが離れたら消しゴムカーソルを消す
      const vp = document.getElementById('editor-viewport');
      if (vp) {
        vp.addEventListener('pointerleave', () => {
          if (Step4State.eraserCursor) {
            Step4State.eraserCursor = null;
            renderStep4Overlay();
          }
        });
      }

      // ポップオーバー外クリックで閉じる
      document.addEventListener('click', () => {
        if (Step4State.openPopover) {
          Step4State.openPopover = null;
          renderStep4Subbar();
        }
      });

      // キーボードショートカット（Delete/Backspaceで選択ストローク削除・Escapeで解除）
      document.addEventListener('keydown', (e) => {
        if (AppState.currentView !== 'editor') return;
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;

        if (e.key === 'Escape') {
          if (Step4State.openPopover) {
            Step4State.openPopover = null;
            renderStep4Subbar();
          } else if (Step4State.selectedStrokeIds.length > 0) {
            clearStrokeSelection();
          }
        } else if (
          (e.key === 'Delete' || e.key === 'Backspace') &&
          AppState.editorUi.activeTool === 'select' &&
          Step4State.selectedStrokeIds.length > 0
        ) {
          e.preventDefault();
          deleteSelectedStrokes();
        }
      });

      renderStep4Subbar();
      renderStep4Overlay();
    }



    // === SLOT: STEP 5 ===

    /* =========================================================================
       Step 5: 文字モード（リッチテキスト編集）・画像リサイズ・付箋・音声メモ
       ========================================================================= */

    /** フォント名 → CSS font-family マッピング */
    const STEP5_FONT_MAP = {
      'UDデジタル教科書体 ProN': '"UD Digi Kyokasho N-R", "UD デジタル 教科書体 N-R", "BIZ UDPGothic", "Noto Sans JP", sans-serif',
      'ゴシック': '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif',
      '明朝': '"Noto Serif JP", "Yu Mincho", "Hiragino Mincho ProN", serif',
      '丸ゴシック': '"Zen Maru Gothic", "Hiragino Maru Gothic ProN", "Rounded Mplus 1c", "Noto Sans JP", sans-serif',
      '手書き風': '"Klee One", "UD Digi Kyokasho N-R", "Noto Sans JP", cursive, sans-serif',
      '等幅': '"JetBrains Mono", ui-monospace, "SFMono-Regular", "BIZ UDGothic", Menlo, monospace',
      'Sans-serif': 'system-ui, -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif',
    };

    /** 文字色カラーピッカー用プリセットカラー */
    const STEP5_TEXT_COLORS = [
      { name: '黒', hex: '#1C1B1F' },
      { name: 'グレー', hex: '#5F6368' },
      { name: '赤', hex: '#D32F2F' },
      { name: 'オレンジ', hex: '#E65100' },
      { name: '緑', hex: '#2E7D32' },
      { name: '青', hex: '#1565C0' },
      { name: '紫', hex: '#6A1B9A' },
      { name: 'ピンク', hex: '#C2185B' },
      { name: '茶', hex: '#5D4037' },
      { name: '白', hex: '#FFFFFF' },
    ];

    /** Step 5 ランタイム状態 */
    const Step5State = {
      selectedTextId: null,
      selectedImageId: null,
      lastPageKey: '',
      openPopover: null, // null | 'text-color' | 'box-style'

      // 新規テキストボックス作成時のデフォルト書式
      defaultStyle: {
        fontFamily: 'UDデジタル教科書体 ProN',
        fontSize: 16,
        color: '#1C1B1F',
        bold: false,
        italic: false,
        underline: false,
        strike: false,
        align: 'left',
        boxStyle: 'transparent',     // 'transparent' | 'bordered' | 'sticky'
        writingMode: 'horizontal-tb', // 'horizontal-tb' | 'vertical-rl'
      },

      // テキストボックス／画像のドラッグ・リサイズ操作状態
      transformOp: null, // { kind, mode, target, handle, startClientX, startClientY, origX, origY, origW, origH, preSnapshot, didChange }
      textEditPreSnapshot: null,

      // 音声メモ録音状態
      isRecording: false,
      isSimulatedRecording: false,
      recordStartTime: 0,
      recordTimerId: null,
      mediaRecorder: null,
      mediaStream: null,
      recordedChunks: [],

      // 音声メモ再生状態
      playingAudioId: null,
      audioEl: null,
      simPlayInterval: null,
      simPlayElapsed: 0,
      simPlayDuration: 0,
      audioCtx: null,
    };

    /**
     * フォント名から CSS font-family 文字列を解決
     * @param {string} fontName
     * @returns {string}
     */
    function resolveStep5FontFamily(fontName) {
      return STEP5_FONT_MAP[fontName] || STEP5_FONT_MAP['UDデジタル教科書体 ProN'];
    }

    /**
     * 現在選択中のテキストオブジェクトを取得
     * @returns {Object|null}
     */
    function getSelectedTextObj() {
      const page = getActiveEditorPage();
      if (!page || !Step5State.selectedTextId) return null;
      return (page.texts || []).find((t) => t.id === Step5State.selectedTextId) || null;
    }

    /**
     * 現在選択中の画像オブジェクトを取得
     * @returns {Object|null}
     */
    function getSelectedImageObj() {
      const page = getActiveEditorPage();
      if (!page || !Step5State.selectedImageId) return null;
      return (page.images || []).find((img) => img.id === Step5State.selectedImageId) || null;
    }

    /**
     * テキストボックスの背景・枠線スタイルを正規化して返す
     * @param {Object} t
     * @returns {'transparent'|'bordered'|'sticky'}
     */
    function getNormalizedBoxStyle(t) {
      if (!t) return Step5State.defaultStyle.boxStyle;
      if (t.boxStyle === 'sticky' || t.isSticky) return 'sticky';
      if (t.boxStyle === 'bordered') return 'bordered';
      return 'transparent';
    }

    /**
     * ページ／ノート切替を検知して Step 5 の一時選択状態をクリア
     */
    function syncStep5PageContext() {
      const key = getPageHistoryKey();
      if (Step5State.lastPageKey !== key) {
        Step5State.lastPageKey = key;
        Step5State.selectedTextId = null;
        Step5State.selectedImageId = null;
        Step5State.openPopover = null;
        stopStep5AudioPlayback();
      } else {
        const page = getActiveEditorPage();
        if (page) {
          if (Step5State.selectedTextId && !(page.texts || []).some((t) => t.id === Step5State.selectedTextId)) {
            Step5State.selectedTextId = null;
          }
          if (Step5State.selectedImageId && !(page.images || []).some((img) => img.id === Step5State.selectedImageId)) {
            Step5State.selectedImageId = null;
          }
        }
      }
    }

    /**
     * 選択中テキスト（未選択ならデフォルト書式）へ書式変更を適用するヘルパー
     * @param {Function} mutator - (targetObj) => void
     * @param {{ recordUndo?: boolean }} opts
     */
    function applyTextFormatChange(mutator, opts = { recordUndo: true }) {
      const t = getSelectedTextObj();
      if (t) {
        if (opts.recordUndo) pushEditorUndoSnapshot();
        mutator(t);
        // デフォルト書式にも同期
        Step5State.defaultStyle.fontFamily = t.fontFamily || Step5State.defaultStyle.fontFamily;
        Step5State.defaultStyle.fontSize = t.fontSize || Step5State.defaultStyle.fontSize;
        Step5State.defaultStyle.color = t.color || Step5State.defaultStyle.color;
        Step5State.defaultStyle.bold = Boolean(t.bold);
        Step5State.defaultStyle.italic = Boolean(t.italic);
        Step5State.defaultStyle.underline = Boolean(t.underline);
        Step5State.defaultStyle.strike = Boolean(t.strike);
        Step5State.defaultStyle.align = t.align || 'left';
        Step5State.defaultStyle.boxStyle = getNormalizedBoxStyle(t);
        Step5State.defaultStyle.writingMode = t.writingMode || 'horizontal-tb';

        const note = getActiveEditorNote();
        if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
        saveState();
        renderEditorCanvas();
        renderStep5Toolbars();
        focusSelectedTextEditor(false);
      } else {
        mutator(Step5State.defaultStyle);
        renderStep5Toolbars();
      }
    }

    /**
     * 選択中テキストボックスの contenteditable 要素にフォーカスする
     * @param {boolean} moveCaretToEnd
     */
    function focusSelectedTextEditor(moveCaretToEnd = true) {
      if (!Step5State.selectedTextId) return;
      requestAnimationFrame(() => {
        const el = document.querySelector(`[data-step5-text-editor="${Step5State.selectedTextId}"]`);
        if (!el) return;
        el.focus();
        if (moveCaretToEnd) {
          try {
            const range = document.createRange();
            range.selectNodeContents(el);
            range.collapse(false);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
          } catch (_) {}
        }
      });
    }

    /* -------------------------------------------------------------------------
       5-1. テキストボックス・黄色い付箋の作成＆削除
       ------------------------------------------------------------------------- */

    /**
     * 指定座標に新しいテキストボックスを作成してフォーカスする
     */
    function createTextBoxAt(x, y, overrides = {}) {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page) return null;

      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const boxW = overrides.width || 220;
      const boxH = overrides.height || 84;
      const clampedX = Math.max(12, Math.min(baseW - boxW - 12, Math.round(x)));
      const clampedY = Math.max(12, Math.min(baseH - boxH - 12, Math.round(y)));

      const d = Step5State.defaultStyle;
      const boxStyle = overrides.boxStyle || d.boxStyle || 'transparent';

      pushEditorUndoSnapshot();
      const newText = {
        id: generateId('txt'),
        x: clampedX,
        y: clampedY,
        width: boxW,
        height: boxH,
        content: overrides.content !== undefined ? overrides.content : '',
        fontFamily: overrides.fontFamily || d.fontFamily || 'UDデジタル教科書体 ProN',
        fontSize: overrides.fontSize || d.fontSize || 16,
        color: overrides.color || d.color || '#1C1B1F',
        bold: overrides.bold !== undefined ? overrides.bold : Boolean(d.bold),
        italic: overrides.italic !== undefined ? overrides.italic : Boolean(d.italic),
        underline: overrides.underline !== undefined ? overrides.underline : Boolean(d.underline),
        strike: overrides.strike !== undefined ? overrides.strike : Boolean(d.strike),
        align: overrides.align || d.align || 'left',
        boxStyle,
        isSticky: boxStyle === 'sticky',
        bgColor: boxStyle === 'sticky' ? '#FFF59D' : undefined,
        writingMode: overrides.writingMode || d.writingMode || 'horizontal-tb',
      };

      page.texts.push(newText);
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      Step5State.selectedTextId = newText.id;
      Step5State.selectedImageId = null;
      Step5State.openPopover = null;
      saveState();

      renderEditorCanvas();
      renderStep5Toolbars();
      focusSelectedTextEditor(true);
      return newText;
    }

    /**
     * ＋メニューから黄色い付箋をワンタップ追加
     */
    function addYellowStickyNoteStep5() {
      const page = getActiveEditorPage();
      if (!page) return;
      const offset = ((page.texts || []).length % 5) * 24;
      AppState.editorUi.activeTool = 'text';
      saveState();
      renderEditorToolbar();
      createTextBoxAt(76 + offset, 92 + offset, {
        width: 216,
        height: 126,
        content: '付箋メモ\nここに入力...',
        boxStyle: 'sticky',
        fontSize: 15,
        bold: false,
      });
      showSnackbar('黄色い付箋を追加しました');
    }

    /**
     * 選択中テキストボックスを削除（Undo対応）
     */
    function deleteSelectedTextBox() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      const target = getSelectedTextObj();
      if (!note || !page || !target) {
        showSnackbar('削除するテキストボックスを選択してください', { duration: 1800 });
        return;
      }

      pushEditorUndoSnapshot();
      page.texts = (page.texts || []).filter((t) => t.id !== target.id);
      Step5State.selectedTextId = null;
      Step5State.openPopover = null;
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
      renderStep5Toolbars();
      showSnackbar('テキストボックスを削除しました', {
        duration: 3500,
        actionLabel: '元に戻す',
        onAction: () => performEditorUndo(),
      });
    }

    /**
     * 指定IDの画像を削除（Undo対応）
     */
    function deleteImageObjectById(imageId) {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page) return;
      const exists = (page.images || []).some((img) => img.id === imageId);
      if (!exists) return;

      pushEditorUndoSnapshot();
      page.images = page.images.filter((img) => img.id !== imageId);
      if (Step5State.selectedImageId === imageId) Step5State.selectedImageId = null;
      if (EditorRuntime.selectedMoveObjId === imageId) EditorRuntime.selectedMoveObjId = null;
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderEditorCanvas();
      showSnackbar('画像を削除しました', {
        duration: 3500,
        actionLabel: '元に戻す',
        onAction: () => performEditorUndo(),
      });
    }

    /**
     * 選択中テキストボックスのカーソル位置（または行頭）に箇条書き「・」を挿入
     */
    function insertBulletIntoSelectedText() {
      const t = getSelectedTextObj();
      if (!t) {
        showSnackbar('テキストボックスを選択してから箇条書きを挿入してください', { duration: 2000 });
        return;
      }

      const editorEl = document.querySelector(`[data-step5-text-editor="${t.id}"]`);
      pushEditorUndoSnapshot();

      if (editorEl) {
        editorEl.focus();
        const cur = editorEl.innerText || '';
        const prefix = cur.length > 0 && !cur.endsWith('\n') ? '\n・ ' : '・ ';
        editorEl.innerText = cur + prefix;
        t.content = editorEl.innerText;
      } else {
        const cur = t.content || '';
        const prefix = cur.length > 0 && !cur.endsWith('\n') ? '\n・ ' : '・ ';
        t.content = cur + prefix;
      }

      const note = getActiveEditorNote();
      if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      focusSelectedTextEditor(true);
    }

    /* -------------------------------------------------------------------------
       5-2. 文字モード専用：上部フローティングピルバー＆下部書式ツールバー
       ------------------------------------------------------------------------- */

    /**
     * 文字モード専用・上部フローティングピルバーを描画
     * T+ / T- / 枠線・背景スタイル / A(文字色) / 縦書き・横書き切替 / ゴミ箱
     */
    function renderStep5TextSubbar() {
      const host = document.getElementById('editor-floating-subbar-host');
      if (!host) return;
      if (AppState.editorUi.activeTool !== 'text') return;

      const t = getSelectedTextObj();
      const activeColor = t ? (t.color || '#1C1B1F') : Step5State.defaultStyle.color;
      const activeBoxStyle = getNormalizedBoxStyle(t);
      const isVertical = (t ? t.writingMode : Step5State.defaultStyle.writingMode) === 'vertical-rl';

      const styleIcon = activeBoxStyle === 'sticky'
        ? 'sticky_note_2'
        : activeBoxStyle === 'bordered'
          ? 'check_box_outline_blank'
          : 'chat_bubble_outline';

      let popoverHtml = '';
      if (Step5State.openPopover === 'box-style') {
        const opts = [
          { id: 'transparent', label: '透明（枠なし）', icon: 'format_shapes', desc: '背景・枠線なし' },
          { id: 'bordered',    label: '白背景＋枠線',   icon: 'crop_square',   desc: '白いボックス枠付き' },
          { id: 'sticky',      label: '黄色付箋',       icon: 'sticky_note_2', desc: '黄色いメモ付箋' },
        ];
        popoverHtml = `
          <div class="step4-popover pointer-events-auto" style="width: 236px; padding: 10px;">
            <div class="px-2 pb-2 mb-1 text-[11px] font-bold border-b"
                 style="color: var(--md-on-surface-variant); border-color: var(--md-outline-variant);">
              枠線・背景スタイル
            </div>
            <div class="space-y-1">
              ${opts.map((o) => {
                const isAct = o.id === activeBoxStyle;
                return `
                  <button type="button"
                          class="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left border-0 cursor-pointer"
                          data-step5-box-style="${o.id}"
                          style="background-color: ${isAct ? 'var(--md-secondary-container)' : 'transparent'}; color: ${isAct ? 'var(--md-on-secondary-container)' : 'var(--md-on-surface)'};">
                    <span class="material-symbols-outlined" style="font-size: 20px;">${o.icon}</span>
                    <div class="flex-1 min-w-0">
                      <div class="text-xs font-bold">${o.label}</div>
                      <div class="text-[10.5px] opacity-75">${o.desc}</div>
                    </div>
                    ${isAct ? '<span class="material-symbols-outlined" style="font-size: 18px; color: #D32F2F;">check</span>' : ''}
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        `;
      } else if (Step5State.openPopover === 'text-color') {
        popoverHtml = `
          <div class="step4-popover pointer-events-auto space-y-3" style="width: 268px; padding: 14px;">
            <div class="flex items-center justify-between">
              <span class="text-xs font-bold" style="color: var(--md-on-surface-variant);">文字色</span>
              <label class="inline-flex items-center gap-1.5 text-xs font-semibold cursor-pointer" style="color: var(--md-primary);">
                <span>カスタム</span>
                <input id="step5-custom-color-input" type="color" value="${activeColor}" class="w-6 h-6 rounded border-0 cursor-pointer bg-transparent" />
              </label>
            </div>
            <div class="grid grid-cols-5 gap-2.5 place-items-center">
              ${STEP5_TEXT_COLORS.map((c) => {
                const isAct = activeColor.toLowerCase() === c.hex.toLowerCase();
                return `
                  <button type="button"
                          class="step4-color-swatch ${isAct ? 'is-active' : ''}"
                          data-step5-text-color="${c.hex}"
                          style="background-color: ${c.hex};"
                          title="${c.name}"></button>
                `;
              }).join('')}
            </div>
          </div>
        `;
      }

      host.innerHTML = `
        <div class="m3-pill pointer-events-auto px-2.5 py-1.5 gap-2" role="toolbar" aria-label="テキスト操作ピルバー">
          <button type="button" id="btn-step5-t-plus" class="step4-circle-btn step5-sub-text-btn"
                  title="フォントサイズ +2" style="color: #B5242B;">
            T<span class="text-[11px] align-sub">+</span>
          </button>

          <button type="button" id="btn-step5-t-minus" class="step4-circle-btn step5-sub-text-btn"
                  title="フォントサイズ -2" style="color: #B5242B;">
            T<span class="text-[11px] align-sub">−</span>
          </button>

          <button type="button" id="btn-step5-box-style"
                  class="step4-circle-btn ${activeBoxStyle !== 'transparent' ? 'is-active' : ''}"
                  title="枠線・背景スタイル切替（透明 / 白背景＋枠線 / 黄色付箋）">
            <span class="material-symbols-outlined" style="font-size: 19px;">${styleIcon}</span>
          </button>

          <button type="button" id="btn-step5-text-color"
                  class="step4-circle-btn ${Step5State.openPopover === 'text-color' ? 'is-active' : ''}"
                  title="文字色を変更">
            <span class="font-serif font-bold text-base leading-none" style="color: ${activeColor}; text-shadow: ${activeColor.toLowerCase() === '#ffffff' ? '0 0 2px #333' : 'none'};">A</span>
            <span class="absolute bottom-1 left-2 right-2 h-[3px] rounded-full" style="background-color: ${activeColor};"></span>
          </button>

          <button type="button" id="btn-step5-writing-mode"
                  class="step4-circle-btn ${isVertical ? 'is-active' : ''}"
                  title="${isVertical ? '横書きに切替' : '縦書きに切替（writing-mode: vertical-rl）'}">
            <span class="material-symbols-outlined" style="font-size: 20px; color: #B5242B;">
              ${isVertical ? 'text_rotation_down' : 'format_textdirection_l_to_r'}
            </span>
          </button>

          <span class="w-px h-6 mx-0.5" style="background-color: var(--md-outline-variant);"></span>

          <button type="button" id="btn-step5-delete-text"
                  class="step4-circle-btn"
                  style="color: var(--md-error); ${t ? '' : 'opacity: 0.4;'}"
                  title="選択中テキストボックスを削除">
            <span class="material-symbols-outlined" style="font-size: 20px;">delete</span>
          </button>
        </div>
        ${popoverHtml}
      `;

      // T+ / T-
      host.querySelector('#btn-step5-t-plus')?.addEventListener('click', (e) => {
        e.stopPropagation();
        applyTextFormatChange((obj) => {
          obj.fontSize = Math.min(72, (Number(obj.fontSize) || 16) + 2);
        });
      });

      host.querySelector('#btn-step5-t-minus')?.addEventListener('click', (e) => {
        e.stopPropagation();
        applyTextFormatChange((obj) => {
          obj.fontSize = Math.max(8, (Number(obj.fontSize) || 16) - 2);
        });
      });

      // 枠線・背景スタイル ポップオーバー開閉
      host.querySelector('#btn-step5-box-style')?.addEventListener('click', (e) => {
        e.stopPropagation();
        Step5State.openPopover = Step5State.openPopover === 'box-style' ? null : 'box-style';
        renderStep5TextSubbar();
      });

      // 文字色 ポップオーバー開閉
      host.querySelector('#btn-step5-text-color')?.addEventListener('click', (e) => {
        e.stopPropagation();
        Step5State.openPopover = Step5State.openPopover === 'text-color' ? null : 'text-color';
        renderStep5TextSubbar();
      });

      // 縦書き / 横書き切替
      host.querySelector('#btn-step5-writing-mode')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextMode = isVertical ? 'horizontal-tb' : 'vertical-rl';
        applyTextFormatChange((obj) => {
          obj.writingMode = nextMode;
          // 縦書き・横書き切替時に縦横比をほどよく入れ替え
          if (obj.width && obj.height) {
            if (nextMode === 'vertical-rl' && obj.width > obj.height) {
              const tmp = obj.width;
              obj.width = Math.max(96, Math.min(220, obj.height + 24));
              obj.height = Math.max(180, tmp);
            } else if (nextMode === 'horizontal-tb' && obj.height > obj.width) {
              const tmp = obj.height;
              obj.height = Math.max(76, obj.width);
              obj.width = Math.max(180, tmp);
            }
          }
        });
        showSnackbar(nextMode === 'vertical-rl' ? '縦書きモードに切り替えました' : '横書きモードに切り替えました', { duration: 1600 });
      });

      // 削除ボタン
      host.querySelector('#btn-step5-delete-text')?.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteSelectedTextBox();
      });

      // ポップオーバー内イベント
      host.querySelector('.step4-popover')?.addEventListener('click', (e) => e.stopPropagation());

      host.querySelectorAll('[data-step5-box-style]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextStyle = btn.dataset.step5BoxStyle;
          Step5State.openPopover = null;
          applyTextFormatChange((obj) => {
            obj.boxStyle = nextStyle;
            obj.isSticky = nextStyle === 'sticky';
            if (nextStyle === 'sticky') obj.bgColor = '#FFF59D';
          });
        });
      });

      host.querySelectorAll('[data-step5-text-color]').forEach((sw) => {
        sw.addEventListener('click', () => {
          const hex = sw.dataset.step5TextColor;
          Step5State.openPopover = null;
          applyTextFormatChange((obj) => {
            obj.color = hex;
          });
        });
      });

      host.querySelector('#step5-custom-color-input')?.addEventListener('input', (e) => {
        const hex = e.target.value;
        applyTextFormatChange((obj) => {
          obj.color = hex;
        }, { recordUndo: false });
      });
    }

    /**
     * 文字モード専用・下部書式ツールバーの表示と状態を同期
     */
    function renderStep5BottomFormatBar() {
      const bar = document.getElementById('step5-text-format-bar');
      if (!bar) return;

      const isTextMode = AppState.editorUi.activeTool === 'text';
      bar.classList.toggle('hidden', !isTextMode);
      if (!isTextMode) return;

      const src = getSelectedTextObj() || Step5State.defaultStyle;

      const fontSel = document.getElementById('step5-font-select');
      if (fontSel) {
        const targetFont = STEP5_FONT_MAP[src.fontFamily] ? src.fontFamily : 'UDデジタル教科書体 ProN';
        fontSel.value = targetFont;
      }

      const sizeDisp = document.getElementById('step5-size-display');
      if (sizeDisp) {
        sizeDisp.textContent = String(Math.round(Number(src.fontSize) || 16));
      }

      document.querySelectorAll('#step5-style-segment [data-text-style]').forEach((btn) => {
        const key = btn.dataset.textStyle;
        btn.classList.toggle('is-active', Boolean(src[key]));
      });

      document.querySelectorAll('#step5-align-segment [data-text-align]').forEach((btn) => {
        btn.classList.toggle('is-active', (src.align || 'left') === btn.dataset.textAlign);
      });
    }

    /**
     * 上部・下部の文字モードツールバーをまとめて更新
     */
    function renderStep5Toolbars() {
      syncStep5PageContext();
      renderStep5TextSubbar();
      renderStep5BottomFormatBar();
    }

    /* -------------------------------------------------------------------------
       5-3. キャンバス上のオブジェクト DOM レイヤー描画（テキストボックス・画像・音声チップ）
       ------------------------------------------------------------------------- */
    function renderStep5ObjectsLayer() {
      const layer = document.getElementById('editor-objects-layer');
      const page = getActiveEditorPage();
      if (!layer || !page) return;

      syncStep5PageContext();

      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const zoom = AppState.editorUi.zoom || 1.0;
      const tool = AppState.editorUi.activeTool || 'view';

      layer.style.width = `${Math.round(baseW * zoom)}px`;
      layer.style.height = `${Math.round(baseH * zoom)}px`;
      layer.style.transform = 'none';
      layer.style.setProperty('--editor-zoom', String(zoom));

      // 編集中テキストのフォーカス状態を維持する必要があるか確認
      const activeEl = document.activeElement;
      const isEditingSameText =
        tool === 'text' &&
        Step5State.selectedTextId &&
        activeEl &&
        activeEl.dataset?.step5TextEditor === Step5State.selectedTextId;

      if (isEditingSameText) {
        // テキスト入力中に DOM 全体を再構築すると IME 変換が切れるため、スタイル属性のみ差分同期
        const boxEl = layer.querySelector(`[data-step5-textbox="${Step5State.selectedTextId}"]`);
        const t = getSelectedTextObj();
        if (boxEl && t) {
          applyDomStylesToTextBox(boxEl, activeEl, t);
          if (typeof window.v151SyncTextCallout === 'function') window.v151SyncTextCallout();
          return;
        }
      }

      layer.innerHTML = '';

      // 1. 配置画像のインタラクティブ枠（move / text モードでクリック選択・移動・8ハンドルリサイズ・削除）
      if (tool === 'move' || tool === 'text') {
        (page.images || []).forEach((imgObj) => {
          const isSelected = Step5State.selectedImageId === imgObj.id;
          const frame = document.createElement('div');
          frame.className = `step5-image-frame ${isSelected ? 'is-selected' : ''}`;
          frame.dataset.step5ImageId = imgObj.id;
          frame.style.left = `${(imgObj.x ?? 40) * zoom}px`;
          frame.style.top = `${(imgObj.y ?? 40) * zoom}px`;
          frame.style.width = `${(imgObj.width ?? 200) * zoom}px`;
          frame.style.height = `${(imgObj.height ?? 150) * zoom}px`;
          frame.style.transform = imgObj.rotation ? `rotate(${imgObj.rotation}deg)` : '';

          frame.addEventListener('pointerdown', (e) => {
            if (e.target.closest('.step5-handle') || e.target.closest('.step5-obj-delete-fab')) return;
            e.stopPropagation();
            Step5State.selectedImageId = imgObj.id;
            Step5State.selectedTextId = null;
            EditorRuntime.selectedMoveObjId = imgObj.id;
            startObjectTransform(e, 'image', 'move', imgObj, null);
            renderEditorCanvas();
            renderStep5Toolbars();
          });

          if (isSelected) {
            // 8つの白い丸リサイズハンドル
            ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((dir) => {
              const h = document.createElement('div');
              h.className = 'step5-handle is-blue';
              h.dataset.handle = dir;
              h.addEventListener('pointerdown', (e) => {
                e.stopPropagation();
                startObjectTransform(e, 'image', 'resize', imgObj, dir);
              });
              frame.appendChild(h);
            });

            // 右上の削除ボタン
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'step5-obj-delete-fab';
            delBtn.title = 'この画像を削除';
            delBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size: 16px;">delete</span>';
            delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
            delBtn.addEventListener('click', (e) => {
              e.stopPropagation();
              deleteImageObjectById(imgObj.id);
            });
            frame.appendChild(delBtn);
          }

          layer.appendChild(frame);
        });
      }

      // 2. テキストボックス（全ツールでネイティブ倍率の鮮明なベクター文字を表示、textモード時のみ編集可能）
      (page.texts || []).forEach((t) => {
        const isSelected = tool === 'text' && Step5State.selectedTextId === t.id;
        const box = document.createElement('div');
        box.className = `step5-textbox ${isSelected ? 'is-selected' : 'is-readonly'}`;
        box.dataset.step5Textbox = t.id;

        if (!isSelected) {
          const roEl = document.createElement('div');
          roEl.className = 'step5-textbox-editor';
          roEl.style.pointerEvents = 'none';
          roEl.innerText = t.content || '';
          applyDomStylesToTextBox(box, roEl, t);
          if (tool === 'text') {
            box.classList.remove('is-readonly');
            box.style.cursor = 'text';
            box.style.pointerEvents = 'auto';
            box.addEventListener('pointerdown', (e) => {
              e.stopPropagation();
              Step5State.selectedTextId = t.id;
              Step5State.selectedImageId = null;
              Step5State.openPopover = null;
              renderEditorCanvas();
              renderStep5Toolbars();
              focusSelectedTextEditor(true);
            });
          } else {
            box.style.pointerEvents = 'none';
          }
          box.appendChild(roEl);
          layer.appendChild(box);
          return;
        }

        // 選択中テキストボックス：赤い破線枠＋編集エリア＋4辺移動ゾーン＋8つの白い丸リサイズハンドル
        const editorEl = document.createElement('div');
        editorEl.className = 'step5-textbox-editor';
        editorEl.contentEditable = 'true';
        editorEl.spellcheck = false;
        editorEl.dataset.step5TextEditor = t.id;
        editorEl.dataset.placeholder = 'テキストを入力...';
        editorEl.innerText = t.content || '';

        applyDomStylesToTextBox(box, editorEl, t);

        editorEl.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
        });

        editorEl.addEventListener('focus', () => {
          const p = getActiveEditorPage();
          Step5State.textEditPreSnapshot = p ? deepClone(p) : null;
        });

        editorEl.addEventListener('input', () => {
          t.content = editorEl.innerText;
          const note = getActiveEditorNote();
          if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
        });

        editorEl.addEventListener('blur', () => {
          if (Step5State.textEditPreSnapshot) {
            const prevTxt = (Step5State.textEditPreSnapshot.texts || []).find((x) => x.id === t.id);
            if (prevTxt && prevTxt.content !== t.content) {
              pushEditorUndoSnapshot(Step5State.textEditPreSnapshot);
            }
            Step5State.textEditPreSnapshot = null;
          }
        });

        box.appendChild(editorEl);

        // 枠ドラッグ移動用の4辺ゾーン＋上部ドラッグピル
        ['top', 'bottom', 'left', 'right'].forEach((edge) => {
          const edgeEl = document.createElement('div');
          edgeEl.className = `step5-drag-edge step5-drag-edge-${edge}`;
          edgeEl.title = 'ドラッグして移動';
          edgeEl.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            startObjectTransform(e, 'text', 'move', t, null);
          });
          box.appendChild(edgeEl);
        });

        const dragPill = document.createElement('div');
        dragPill.className = 'step5-drag-pill';
        dragPill.title = 'ドラッグしてテキストボックスを移動';
        dragPill.innerHTML = '<span class="material-symbols-outlined" style="font-size: 13px;">open_with</span>移動';
        dragPill.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          startObjectTransform(e, 'text', 'move', t, null);
        });
        box.appendChild(dragPill);

        // 8つの白い丸リサイズハンドル（四隅＋各辺中央）
        ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].forEach((dir) => {
          const h = document.createElement('div');
          h.className = 'step5-handle';
          h.dataset.handle = dir;
          h.title = 'ドラッグしてサイズ変更';
          h.addEventListener('pointerdown', (e) => {
            e.stopPropagation();
            startObjectTransform(e, 'text', 'resize', t, dir);
          });
          box.appendChild(h);
        });

        layer.appendChild(box);
      });

      // 3. 音声メモチップ（全モードで再生・操作可能）
      (page.audios || []).forEach((audioObj) => {
        const isPlaying = Step5State.playingAudioId === audioObj.id;
        const chip = document.createElement('div');
        chip.className = 'step5-audio-chip';
        chip.dataset.step5AudioId = audioObj.id;
        chip.style.left = `${(audioObj.x || 48) * zoom}px`;
        chip.style.top = `${(audioObj.y || 48) * zoom}px`;

        const durStr = formatAudioDuration(audioObj.duration || 0);
        const progressPct = isPlaying && Step5State.simPlayDuration > 0
          ? Math.min(100, Math.round((Step5State.simPlayElapsed / Step5State.simPlayDuration) * 100))
          : 0;

        chip.innerHTML = `
          <button type="button" class="step5-audio-play-btn" data-audio-play="${audioObj.id}" title="${isPlaying ? '停止' : '再生'}">
            <span class="material-symbols-outlined filled" style="font-size: 20px;">${isPlaying ? 'stop' : 'play_arrow'}</span>
          </button>
          <div class="flex-1 min-w-0">
            <div class="flex items-center justify-between gap-2 text-[11.5px] font-bold leading-tight">
              <span class="truncate">${audioObj.label || '音声メモ'}</span>
              <span class="tabular-nums opacity-80 flex-shrink-0">${durStr}</span>
            </div>
            <div class="step5-audio-progress-track">
              <div class="step5-audio-progress-fill" data-audio-progress="${audioObj.id}" style="width: ${progressPct}%;"></div>
            </div>
          </div>
          <button type="button"
                  class="w-6 h-6 rounded-full inline-flex items-center justify-center border-0 bg-transparent cursor-pointer opacity-75 hover:opacity-100"
                  style="color: var(--md-on-primary-container);"
                  data-audio-delete="${audioObj.id}"
                  title="音声メモを削除">
            <span class="material-symbols-outlined" style="font-size: 16px;">close</span>
          </button>
        `;

        // 再生 / 停止
        chip.querySelector('[data-audio-play]')?.addEventListener('pointerdown', (e) => e.stopPropagation());
        chip.querySelector('[data-audio-play]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleStep5AudioPlayback(audioObj);
        });

        // 削除
        chip.querySelector('[data-audio-delete]')?.addEventListener('pointerdown', (e) => e.stopPropagation());
        chip.querySelector('[data-audio-delete]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteAudioMemoById(audioObj.id);
        });

        // チップ本体のドラッグ移動
        chip.addEventListener('pointerdown', (e) => {
          if (e.target.closest('button')) return;
          e.stopPropagation();
          startObjectTransform(e, 'audio', 'move', audioObj, null);
        });

        layer.appendChild(chip);
      });

      // 4. [v15.1.0] 選ぶモード統合選択枠＆コールアウト位置同期
      if (typeof window.v151RenderSelectionOverlayUI === 'function') window.v151RenderSelectionOverlayUI();
      if (typeof window.v151SyncTextCallout === 'function') window.v151SyncTextCallout();
    }

    /**
     * テキストボックス DOM に最新の位置・サイズ・書式スタイルを適用（ズーム倍率をネイティブ反映）
     */
    function applyDomStylesToTextBox(boxEl, editorEl, t) {
      const zoom = AppState.editorUi.zoom || 1.0;
      const boxStyle = getNormalizedBoxStyle(t);
      boxEl.classList.remove('box-transparent', 'box-bordered', 'box-sticky');
      boxEl.classList.add(`box-${boxStyle}`);

      boxEl.style.left = `${(t.x || 40) * zoom}px`;
      boxEl.style.top = `${(t.y || 40) * zoom}px`;
      boxEl.style.width = `${(t.width || 220) * zoom}px`;
      boxEl.style.height = `${(t.height || 84) * zoom}px`;
      boxEl.style.transform = t.rotation ? `rotate(${t.rotation}deg)` : '';

      if (boxStyle === 'sticky') {
        boxEl.style.backgroundColor = t.textBgColor || t.bgColor || '#FFF59D';
      } else if (t.textBgColor && t.textBgColor !== 'transparent') {
        boxEl.style.backgroundColor = t.textBgColor;
      } else if (boxStyle === 'bordered') {
        boxEl.style.backgroundColor = '#FFFFFF';
      } else {
        boxEl.style.backgroundColor = 'transparent';
      }

      editorEl.style.fontFamily = resolveStep5FontFamily(t.fontFamily);
      editorEl.style.fontSize = `${(Math.max(8, Number(t.fontSize) || 16) * zoom).toFixed(2)}px`;
      editorEl.style.padding = `${(8 * zoom).toFixed(1)}px ${(10 * zoom).toFixed(1)}px`;
      editorEl.style.color = t.color || '#1C1B1F';
      editorEl.style.fontWeight = t.bold ? '700' : '400';
      editorEl.style.fontStyle = t.italic ? 'italic' : 'normal';
      const decs = [];
      if (t.underline) decs.push('underline');
      if (t.strike) decs.push('line-through');
      editorEl.style.textDecoration = decs.length ? decs.join(' ') : 'none';
      editorEl.style.textAlign = t.align || 'left';
      editorEl.classList.toggle('is-vertical', t.writingMode === 'vertical-rl');
    }

    /* -------------------------------------------------------------------------
       5-4. ドラッグ移動＆8方向リサイズ（ズーム倍率に正確に追従）
       ------------------------------------------------------------------------- */
    function startObjectTransform(e, kind, mode, target, handle) {
      const page = getActiveEditorPage();
      Step5State.transformOp = {
        kind,
        mode,
        target,
        handle,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: target.x || 0,
        origY: target.y || 0,
        origW: target.width || (kind === 'image' ? 200 : 220),
        origH: target.height || (kind === 'image' ? 150 : 84),
        preSnapshot: page ? deepClone(page) : null,
        didChange: false,
      };
    }

    function handleStep5GlobalPointerMove(e) {
      const op = Step5State.transformOp;
      if (!op) return;

      const zoom = AppState.editorUi.zoom || 1.0;
      const dx = (e.clientX - op.startClientX) / zoom;
      const dy = (e.clientY - op.startClientY) / zoom;

      if (Math.hypot(dx, dy) > 1.2) {
        op.didChange = true;
      }

      const t = op.target;
      if (op.mode === 'move') {
        t.x = Math.round(op.origX + dx);
        t.y = Math.round(op.origY + dy);
      } else if (op.mode === 'resize') {
        const minW = op.kind === 'image' ? 48 : 80;
        const minH = op.kind === 'image' ? 48 : 44;
        let nx = op.origX;
        let ny = op.origY;
        let nw = op.origW;
        let nh = op.origH;
        const h = op.handle || '';

        if (h.includes('e')) {
          nw = Math.max(minW, op.origW + dx);
        }
        if (h.includes('s')) {
          nh = Math.max(minH, op.origH + dy);
        }
        if (h.includes('w')) {
          const proposedW = op.origW - dx;
          if (proposedW >= minW) {
            nw = proposedW;
            nx = op.origX + dx;
          } else {
            nw = minW;
            nx = op.origX + (op.origW - minW);
          }
        }
        if (h.includes('n')) {
          const proposedH = op.origH - dy;
          if (proposedH >= minH) {
            nh = proposedH;
            ny = op.origY + dy;
          } else {
            nh = minH;
            ny = op.origY + (op.origH - minH);
          }
        }

        t.x = Math.round(nx);
        t.y = Math.round(ny);
        t.width = Math.round(nw);
        t.height = Math.round(nh);
      }

      if (op.kind === 'image') {
        renderEditorCanvas();
      } else if (op.kind === 'text') {
        const boxEl = document.querySelector(`[data-step5-textbox="${t.id}"]`);
        if (boxEl) {
          boxEl.style.left = `${t.x * zoom}px`;
          boxEl.style.top = `${t.y * zoom}px`;
          boxEl.style.width = `${t.width * zoom}px`;
          boxEl.style.height = `${t.height * zoom}px`;
        }
        if (typeof window.v151PositionTextCallout === 'function') window.v151PositionTextCallout();
      } else if (op.kind === 'audio') {
        const chipEl = document.querySelector(`[data-step5-audio-id="${t.id}"]`);
        if (chipEl) {
          chipEl.style.left = `${t.x * zoom}px`;
          chipEl.style.top = `${t.y * zoom}px`;
        }
      }
    }

    function handleStep5GlobalPointerUp() {
      const op = Step5State.transformOp;
      if (!op) return;
      Step5State.transformOp = null;

      if (op.didChange) {
        if (op.preSnapshot) {
          pushEditorUndoSnapshot(op.preSnapshot);
        }
        const note = getActiveEditorNote();
        if (note) note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
        saveState();
        renderEditorCanvas();
      }
    }

    /**
     * 文字モードで空のキャンバス領域をクリックしたときのハンドラ（Step 3 から委譲）
     * @param {PointerEvent} e
     */
    function handleStep5PointerDown(e) {
      if (AppState.editorUi.activeTool !== 'text') return;

      // ポップオーバーが開いていた場合は閉じて誤作成を防止
      if (Step5State.openPopover) {
        Step5State.openPopover = null;
        renderStep5TextSubbar();
        return;
      }

      // ステージ外の余白クリックなら選択解除のみ
      const stage = document.getElementById('editor-paper-stage');
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (
        e.clientX < rect.left ||
        e.clientX > rect.right ||
        e.clientY < rect.top ||
        e.clientY > rect.bottom
      ) {
        Step5State.selectedTextId = null;
        Step5State.selectedImageId = null;
        renderEditorCanvas();
        renderStep5Toolbars();
        return;
      }

      const pt = getEditorCanvasCoords(e.clientX, e.clientY);

      // 既に選択中だった空のテキストボックスがあればクリーンアップ
      const prev = getSelectedTextObj();
      if (prev && !(prev.content || '').trim() && getNormalizedBoxStyle(prev) === 'transparent') {
        const page = getActiveEditorPage();
        if (page) {
          page.texts = page.texts.filter((x) => x.id !== prev.id);
        }
      }

      // クリック位置に新しいテキストボックスを作成＆フォーカス
      createTextBoxAt(pt.x - 16, pt.y - 16);
    }

    function handleStep5PointerMove() {
      // グローバル pointermove でドラッグ・リサイズを処理
    }

    function handleStep5PointerUp() {
      // グローバル pointerup で確定処理
    }

    /* -------------------------------------------------------------------------
       5-5. 音声メモ機能（実マイク録音 + Web Audio API 録音シミュレーション両対応）
       ------------------------------------------------------------------------- */

    function formatAudioDuration(sec) {
      const total = Math.max(0, Math.round(sec));
      const m = String(Math.floor(total / 60)).padStart(2, '0');
      const s = String(total % 60).padStart(2, '0');
      return `${m}:${s}`;
    }

    /**
     * 録音開始（マイク権限があれば MediaRecorder、不可なら自動的にシミュレーション録音）
     */
    async function startStep5AudioRecording() {
      if (Step5State.isRecording) {
        showSnackbar('すでに録音中です');
        return;
      }

      stopStep5AudioPlayback();
      Step5State.isRecording = true;
      Step5State.isSimulatedRecording = false;
      Step5State.recordedChunks = [];
      Step5State.recordStartTime = Date.now();

      const bar = document.getElementById('step5-audio-recorder-bar');
      const statusEl = document.getElementById('step5-rec-status');
      const timerEl = document.getElementById('step5-rec-timer');

      try {
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof MediaRecorder !== 'undefined') {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          Step5State.mediaStream = stream;
          const recorder = new MediaRecorder(stream);
          Step5State.mediaRecorder = recorder;
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) Step5State.recordedChunks.push(ev.data);
          };
          recorder.start();
          if (statusEl) statusEl.textContent = '音声メモを録音中...';
        } else {
          throw new Error('MediaRecorder unavailable');
        }
      } catch (_) {
        // マイク権限なし／非対応環境ではシミュレーション録音へフォールバック
        Step5State.isSimulatedRecording = true;
        if (statusEl) statusEl.textContent = '音声メモ録音（シミュレーション）';
      }

      if (timerEl) timerEl.textContent = '00:00';
      bar?.classList.remove('hidden');

      Step5State.recordTimerId = setInterval(() => {
        const elapsed = (Date.now() - Step5State.recordStartTime) / 1000;
        if (timerEl) timerEl.textContent = formatAudioDuration(elapsed);
      }, 250);

      showSnackbar(
        Step5State.isSimulatedRecording
          ? 'マイク未許可のためシミュレーションモードで録音を開始しました'
          : '音声メモの録音を開始しました'
      );
    }

    /**
     * 録音を停止して現在ページへ音声メモチップを保存
     */
    function stopAndSaveStep5AudioRecording() {
      if (!Step5State.isRecording) return;

      const elapsedSec = Math.max(1, Math.round((Date.now() - Step5State.recordStartTime) / 1000));
      clearInterval(Step5State.recordTimerId);
      Step5State.recordTimerId = null;
      Step5State.isRecording = false;
      document.getElementById('step5-audio-recorder-bar')?.classList.add('hidden');

      const commitAudioChip = (dataUrl, isSimulated) => {
        const note = getActiveEditorNote();
        const page = getActiveEditorPage();
        if (!note || !page) return;
        if (!Array.isArray(page.audios)) page.audios = [];

        const idx = page.audios.length;
        pushEditorUndoSnapshot();
        const audioObj = {
          id: generateId('audio'),
          x: 48 + (idx % 3) * 32,
          y: 64 + idx * 58,
          label: `音声メモ ${idx + 1}`,
          duration: elapsedSec,
          dataUrl: dataUrl || '',
          isSimulated: Boolean(isSimulated),
          createdAt: formatNowTimestamp(new Date()).updatedAt,
        };
        page.audios.push(audioObj);
        note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
        saveState();
        renderStep5ObjectsLayer();
        showSnackbar(`「${audioObj.label}」（${formatAudioDuration(elapsedSec)}）をページに保存しました`);
      };

      if (!Step5State.isSimulatedRecording && Step5State.mediaRecorder && Step5State.mediaRecorder.state !== 'inactive') {
        const rec = Step5State.mediaRecorder;
        rec.onstop = () => {
          const blob = new Blob(Step5State.recordedChunks, { type: rec.mimeType || 'audio/webm' });
          const reader = new FileReader();
          reader.onloadend = () => {
            commitAudioChip(reader.result, false);
          };
          reader.readAsDataURL(blob);
          cleanupMediaStream();
        };
        rec.stop();
      } else {
        cleanupMediaStream();
        commitAudioChip('', true);
      }
    }

    /**
     * 録音を破棄してキャンセル
     */
    function cancelStep5AudioRecording() {
      if (!Step5State.isRecording) return;
      clearInterval(Step5State.recordTimerId);
      Step5State.recordTimerId = null;
      Step5State.isRecording = false;
      if (Step5State.mediaRecorder && Step5State.mediaRecorder.state !== 'inactive') {
        try { Step5State.mediaRecorder.stop(); } catch (_) {}
      }
      cleanupMediaStream();
      document.getElementById('step5-audio-recorder-bar')?.classList.add('hidden');
      showSnackbar('音声メモの録音をキャンセルしました', { duration: 1800 });
    }

    function cleanupMediaStream() {
      if (Step5State.mediaStream) {
        Step5State.mediaStream.getTracks().forEach((tr) => tr.stop());
        Step5State.mediaStream = null;
      }
      Step5State.mediaRecorder = null;
      Step5State.recordedChunks = [];
    }

    /**
     * 音声メモの再生 / 停止トグル（実録音データ再生 or Web Audio API 再生シミュレーション）
     */
    function toggleStep5AudioPlayback(audioObj) {
      if (Step5State.playingAudioId === audioObj.id) {
        stopStep5AudioPlayback();
        return;
      }

      stopStep5AudioPlayback();
      Step5State.playingAudioId = audioObj.id;
      Step5State.simPlayElapsed = 0;
      Step5State.simPlayDuration = Math.max(1, Number(audioObj.duration) || 3);

      const updateProgressDom = (pct) => {
        const fill = document.querySelector(`[data-audio-progress="${audioObj.id}"]`);
        if (fill) fill.style.width = `${Math.min(100, Math.max(0, pct))}%`;
      };

      if (audioObj.dataUrl && !audioObj.isSimulated) {
        try {
          const audio = new Audio(audioObj.dataUrl);
          Step5State.audioEl = audio;
          audio.addEventListener('timeupdate', () => {
            const dur = audio.duration && isFinite(audio.duration) ? audio.duration : Step5State.simPlayDuration;
            updateProgressDom((audio.currentTime / dur) * 100);
          });
          audio.addEventListener('ended', () => {
            stopStep5AudioPlayback();
          });
          audio.play().catch(() => {
            runSimulatedAudioPlayback(audioObj, updateProgressDom);
          });
          renderStep5ObjectsLayer();
          return;
        } catch (_) {}
      }

      // Web Audio API チャイム＋プログレスバー進行による再生シミュレーション
      runSimulatedAudioPlayback(audioObj, updateProgressDom);
      renderStep5ObjectsLayer();
    }

    function runSimulatedAudioPlayback(audioObj, updateProgressDom) {
      playSoftChimeTone(523.25, 0.14);
      setTimeout(() => playSoftChimeTone(659.25, 0.16), 130);

      const startTs = performance.now();
      const totalMs = Math.max(1200, (Number(audioObj.duration) || 3) * 1000);
      Step5State.simPlayInterval = setInterval(() => {
        const elapsedMs = performance.now() - startTs;
        Step5State.simPlayElapsed = elapsedMs / 1000;
        const pct = (elapsedMs / totalMs) * 100;
        updateProgressDom(pct);
        if (elapsedMs >= totalMs) {
          playSoftChimeTone(783.99, 0.12);
          stopStep5AudioPlayback();
        }
      }, 80);
    }

    function playSoftChimeTone(freq = 523.25, durationSec = 0.14) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        if (!Step5State.audioCtx) Step5State.audioCtx = new AudioCtx();
        const ctx = Step5State.audioCtx;
        if (ctx.state === 'suspended') ctx.resume();

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, ctx.currentTime);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + durationSec);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + durationSec);
      } catch (_) {}
    }

    function stopStep5AudioPlayback() {
      if (Step5State.audioEl) {
        try {
          Step5State.audioEl.pause();
          Step5State.audioEl.currentTime = 0;
        } catch (_) {}
        Step5State.audioEl = null;
      }
      if (Step5State.simPlayInterval) {
        clearInterval(Step5State.simPlayInterval);
        Step5State.simPlayInterval = null;
      }
      if (Step5State.playingAudioId) {
        Step5State.playingAudioId = null;
        renderStep5ObjectsLayer();
      }
    }

    function deleteAudioMemoById(audioId) {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page || !Array.isArray(page.audios)) return;

      if (Step5State.playingAudioId === audioId) {
        stopStep5AudioPlayback();
      }
      pushEditorUndoSnapshot();
      page.audios = page.audios.filter((a) => a.id !== audioId);
      note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
      saveState();
      renderStep5ObjectsLayer();
      showSnackbar('音声メモを削除しました', {
        duration: 3500,
        actionLabel: '元に戻す',
        onAction: () => performEditorUndo(),
      });
    }

    /* -------------------------------------------------------------------------
       5-6. モード切替通知フック＆ Step 5 初期化
       ------------------------------------------------------------------------- */
    function onStep5ToolChanged(tool) {
      Step5State.openPopover = null;
      if (tool !== 'text') {
        Step5State.selectedTextId = null;
      }
      if (tool !== 'move' && tool !== 'text') {
        Step5State.selectedImageId = null;
      }
      renderStep5Toolbars();
      renderEditorCanvas();
    }

    function initStep5Objects() {
      // 下部書式ツールバーのイベントバインド
      const fontSel = document.getElementById('step5-font-select');
      fontSel?.addEventListener('change', (e) => {
        applyTextFormatChange((obj) => {
          obj.fontFamily = e.target.value;
        });
      });

      document.getElementById('btn-step5-size-dec')?.addEventListener('click', () => {
        applyTextFormatChange((obj) => {
          obj.fontSize = Math.max(8, (Number(obj.fontSize) || 16) - 1);
        });
      });

      document.getElementById('btn-step5-size-inc')?.addEventListener('click', () => {
        applyTextFormatChange((obj) => {
          obj.fontSize = Math.min(72, (Number(obj.fontSize) || 16) + 1);
        });
      });

      document.querySelectorAll('#step5-style-segment [data-text-style]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const prop = btn.dataset.textStyle;
          applyTextFormatChange((obj) => {
            obj[prop] = !obj[prop];
          });
        });
      });

      document.querySelectorAll('#step5-align-segment [data-text-align]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const align = btn.dataset.textAlign;
          applyTextFormatChange((obj) => {
            obj.align = align;
          });
        });
      });

      document.getElementById('btn-step5-insert-bullet')?.addEventListener('click', insertBulletIntoSelectedText);

      // 音声録音コントロールボタン
      document.getElementById('btn-step5-rec-stop')?.addEventListener('click', stopAndSaveStep5AudioRecording);
      document.getElementById('btn-step5-rec-cancel')?.addEventListener('click', cancelStep5AudioRecording);

      // グローバルドラッグ＆リサイズ追従
      window.addEventListener('pointermove', handleStep5GlobalPointerMove);
      window.addEventListener('pointerup', handleStep5GlobalPointerUp);
      window.addEventListener('pointercancel', handleStep5GlobalPointerUp);

      // ポップオーバー外クリックで閉じる
      document.addEventListener('click', () => {
        if (Step5State.openPopover) {
          Step5State.openPopover = null;
          renderStep5TextSubbar();
        }
      });

      // キーボード Delete で選択中の画像を削除
      document.addEventListener('keydown', (e) => {
        if (AppState.currentView !== 'editor') return;
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;

        if ((e.key === 'Delete' || e.key === 'Backspace') && Step5State.selectedImageId) {
          e.preventDefault();
          deleteImageObjectById(Step5State.selectedImageId);
        } else if (e.key === 'Escape') {
          if (Step5State.selectedImageId || Step5State.selectedTextId) {
            Step5State.selectedImageId = null;
            Step5State.selectedTextId = null;
            renderEditorCanvas();
            renderStep5Toolbars();
          }
        }
      });

      renderStep5Toolbars();
      renderStep5ObjectsLayer();
    }



    // === SLOT: STEP 6 ===

    /* =========================================================================
       Step 6: システムオプション全項目・アシストUI連動・右ハンバーガーメニュー全機能
       ========================================================================= */

    const Step6State = {
      // システムオプションキャンセル時の復元用バックアップ
      sysOptBackup: null,

      // 画像画質選択モーダルの一時コールバック
      pendingImageQualityCb: null,

      // アシストUI：リストガード高さ
      wristGuardHeight: 156,
      isResizingWristGuard: false,
      wristResizeStartY: 0,
      wristResizeStartH: 156,

      // アシストUI：ポジションマップドラッグ状態
      isDraggingMiniMap: false,

      // アシストUI：ディテールウィンドウ（2倍拡大対象領域とドラッグ／描画状態）
      detailFocus: { x: 48, y: 120, width: 250, height: 85 },
      isDraggingDetailWin: false,
      detailWinDragStart: null,
      isDraggingFocusBox: false,
      focusDragStart: null,
      isDrawingInDetail: false,
      detailDraftStroke: null,

      // ノート内テキスト検索状態
      noteSearchMatches: [], // [{ pageIndex, textId, snippet }]
      noteSearchCursor: -1,

      // 長押し判定用タイマー
      longPressTimer: null,
      longPressStartPt: null,

      // 共有／配布モーダルモード
      shareModalMode: 'distribute',
    };

    /* -------------------------------------------------------------------------
       6-0. 共通ユーティリティ（クリップボードコピー・ウェイト表示・高解像度合成Canvas）
       ------------------------------------------------------------------------- */

    /**
     * iFrame制限下でも安全に動作するクリップボードコピー（document.execCommand('copy')使用）
     * @param {string} text
     * @returns {boolean}
     */
    function copyTextToClipboardSafe(text) {
      try {
        const ta = document.createElement('textarea');
        ta.value = String(text || '');
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-9999px';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        ta.setSelectionRange(0, ta.value.length);
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch (err) {
        console.warn('[Copy Fallback Error]', err);
        return false;
      }
    }

    /** 処理中ウェイト表示の制御 */
    function showStep6WaitOverlay(message = '処理中...') {
      if (!AppState.systemOptions.showProcessingWait) return;
      const overlay = document.getElementById('step6-wait-overlay');
      const msgEl = document.getElementById('step6-wait-message');
      if (msgEl) msgEl.textContent = message;
      overlay?.classList.remove('hidden');
    }

    function hideStep6WaitOverlay() {
      document.getElementById('step6-wait-overlay')?.classList.add('hidden');
    }

    /**
     * ページの全要素（用紙・画像・手書き・図形・全テキスト・付箋）を
     * 1枚のオフスクリーン Canvas へ高解像度合成して返す（PNG保存・印刷共通）
     * @param {Object} page
     * @param {number} scale
     * @returns {Promise<HTMLCanvasElement>}
     */
    async function renderCompositePageToCanvas(page, scale = 2.0) {
      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const off = document.createElement('canvas');
      off.width = Math.round(baseW * scale);
      off.height = Math.round(baseH * scale);
      const ctx = off.getContext('2d');
      if (!ctx) return off;

      // 配置画像の読み込みをすべて待機
      const loadedImages = await Promise.all(
        (page.images || []).map(
          (imgObj) =>
            new Promise((resolve) => {
              if (!imgObj.src) return resolve({ imgObj, el: null });
              const cached = EditorRuntime.imageCache.get(imgObj.src);
              if (cached && cached.complete && cached.naturalWidth > 0) {
                return resolve({ imgObj, el: cached });
              }
              const el = new Image();
              el.onload = () => resolve({ imgObj, el });
              el.onerror = () => resolve({ imgObj, el: null });
              el.src = imgObj.src;
            })
        )
      );

      ctx.save();
      ctx.scale(scale, scale);

      // 1. 用紙テンプレート
      renderPaperTemplate(ctx, baseW, baseH, page.paper);

      // 2. 画像
      loadedImages.forEach(({ imgObj, el }) => {
        if (el) {
          ctx.drawImage(el, imgObj.x ?? 40, imgObj.y ?? 40, imgObj.width ?? 200, imgObj.height ?? 150);
        }
      });

      // 3. 手書きストローク・図形
      (page.strokes || []).forEach((s) => {
        if (typeof drawStrokeOnContext === 'function') {
          drawStrokeOnContext(ctx, s);
        }
      });

      // 4. 全テキスト＆付箋（編集中のテキストも漏れなく合成）
      (page.texts || []).forEach((t) => {
        const tx = t.x || 40;
        const ty = t.y || 40;
        const tw = t.width || 220;
        const th = t.height || 80;
        const boxStyle = getNormalizedBoxStyle(t);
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
          ctx.fillStyle = t.textBgColor || '#FFFFFF';
          ctx.fillRect(tx, ty, tw, th);
          ctx.strokeStyle = '#49454F';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(tx, ty, tw, th);
        } else if (t.textBgColor && t.textBgColor !== 'transparent') {
          ctx.fillStyle = t.textBgColor;
          ctx.fillRect(tx, ty, tw, th);
        }

        const fontSize = Math.max(10, Number(t.fontSize) || 16);
        const resolvedFamily = resolveStep5FontFamily(t.fontFamily);
        ctx.font = `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : '400 '}${fontSize}px ${resolvedFamily}`;
        ctx.fillStyle = t.color || '#1C1B1F';
        ctx.textBaseline = 'top';

        const lines = String(t.content || '').split('\n');
        if (isVertical) {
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
              let startX = drawX;
              if (align === 'center') startX = drawX - mWidth / 2;
              else if (align === 'right') startX = drawX - mWidth;
              ctx.strokeStyle = t.color || '#1C1B1F';
              ctx.lineWidth = Math.max(1, fontSize / 14);
              if (t.underline) {
                ctx.beginPath();
                ctx.moveTo(startX, ly + fontSize + 1);
                ctx.lineTo(startX + mWidth, ly + fontSize + 1);
                ctx.stroke();
              }
              if (t.strike) {
                ctx.beginPath();
                ctx.moveTo(startX, ly + fontSize * 0.55);
                ctx.lineTo(startX + mWidth, ly + fontSize * 0.55);
                ctx.stroke();
              }
            }
          });
        }
        ctx.restore();
      });

      ctx.restore();
      return off;
    }

    /* -------------------------------------------------------------------------
       6-1. システムオプション（右側スライドドロワー＆授業参加設定サブビュー）
       ------------------------------------------------------------------------- */

    /**
     * Step 2 / Step 3 から呼び出される：システムオプションを開く
     */
    function openStep6SystemOptionsModal() {
      const modal = document.getElementById('step6-system-options-modal');
      if (!modal) return;

      // キャンセル時に元へ戻せるように現在値をバックアップ
      Step6State.sysOptBackup = deepClone(AppState.systemOptions);

      // メイン一覧ビューを表示状態へ
      document.getElementById('sysopt-main-view')?.classList.remove('hidden');
      document.getElementById('sysopt-participation-subview')?.classList.add('hidden');
      const titleEl = document.getElementById('sysopt-title');
      if (titleEl) titleEl.textContent = 'システムオプション';

      syncSystemOptionsModalUI();
      modal.classList.remove('hidden');
    }

    /** AppState.systemOptions の全項目をモーダルUIへ反映 */
    function syncSystemOptionsModalUI() {
      const opt = AppState.systemOptions;
      const part = opt.classParticipation || {};

      const setChecked = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.checked = Boolean(val);
      };

      setChecked('opt-selectImageQualityOnAdd', opt.selectImageQualityOnAdd);
      setChecked('opt-exportHighResolutionImage', opt.exportHighResolutionImage);
      setChecked('opt-saveCapturedMediaToAlbum', opt.saveCapturedMediaToAlbum);
      setChecked('opt-showRecentTabs', opt.showRecentTabs);
      setChecked('opt-showCopiedLessonNotes', opt.showCopiedLessonNotes);
      setChecked('opt-hoverSelector', opt.hoverSelector);
      setChecked('opt-showWristGuardButton', opt.showWristGuardButton);
      setChecked('opt-showDetailWindowButton', opt.showDetailWindowButton);
      setChecked('opt-showPositionMap', opt.showPositionMap);
      setChecked('opt-enableJump', opt.enableJump);
      setChecked('opt-showProcessingWait', opt.showProcessingWait);
      setChecked('opt-longPressDetection', opt.longPressDetection);

      // サブビュー項目
      setChecked('opt-part-autoJoin', part.autoJoin);
      setChecked('opt-part-monitoring', part.allowTeacherMonitoring);
      setChecked('opt-part-notify', part.notifyDistribution);
      const codeInput = document.getElementById('opt-part-classCode');
      if (codeInput) codeInput.value = part.classCode || 'CLASS-2026';

      const summaryEl = document.getElementById('sysopt-participation-summary');
      if (summaryEl) {
        summaryEl.textContent = part.autoJoin ? '自動参加 ON' : '自動参加 OFF';
      }

      // セグメントボタン
      document.querySelectorAll('#opt-commandButtonPosition [data-val]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.val === opt.commandButtonPosition);
      });
      document.querySelectorAll('#opt-positionMapPosition [data-val]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.val === opt.positionMapPosition);
      });
    }

    /** システムオプション変更をアプリ全体へリアルタイム連動適用 */
    function applySystemOptionsLive() {
      if (AppState.currentView === 'editor') {
        renderEditorTabBar();
        renderEditorToolbar();
        syncStep6AssistUi();
      } else {
        const optModal = document.getElementById('step6-system-options-modal');
        if (!optModal || optModal.classList.contains('hidden')) {
          renderHomeView();
        }
      }
      // ホバーセレクターOFF時はインジケーターを隠す
      if (!AppState.systemOptions.hoverSelector) {
        document.getElementById('step6-hover-indicator')?.classList.add('hidden');
      }
    }

    function closeStep6SystemOptionsModal(commitChanges) {
      const modal = document.getElementById('step6-system-options-modal');
      if (!modal) return;
      modal.classList.add('hidden');

      if (!commitChanges && Step6State.sysOptBackup) {
        AppState.systemOptions = deepClone(Step6State.sysOptBackup);
        applySystemOptionsLive();
        showSnackbar('システムオプションの変更をキャンセルしました', { duration: 1800 });
      } else {
        saveState();
        applySystemOptionsLive();
        showSnackbar('システムオプションを保存しました', { duration: 2000 });
      }

      Step6State.sysOptBackup = null;
    }

    /* -------------------------------------------------------------------------
       6-2. アシストUI 4種の実動作（コマンドボタン / マップ / リストガード / ディテール）
       ------------------------------------------------------------------------- */

    /**
     * 全アシストUIの表示状態・位置・アクティブ状態を同期
     */
    function syncStep6AssistUi() {
      const opt = AppState.systemOptions;
      const eui = AppState.editorUi;

      // 1. コマンドボタン（左端 or 右端）
      const cmdBar = document.getElementById('step6-command-bar');
      const btnWrist = document.getElementById('btn-cmd-wrist-guard');
      const btnDetail = document.getElementById('btn-cmd-detail-window');
      const btnJump = document.getElementById('btn-cmd-jump');

      if (cmdBar) {
        const hasAnyBtn = Boolean(opt.showWristGuardButton || opt.showDetailWindowButton || opt.enableJump);
        cmdBar.classList.toggle('hidden', !hasAnyBtn);
        cmdBar.classList.toggle('pos-left', opt.commandButtonPosition === 'left');
        cmdBar.classList.toggle('pos-right', opt.commandButtonPosition !== 'left');

        btnWrist?.classList.toggle('hidden', !opt.showWristGuardButton);
        btnDetail?.classList.toggle('hidden', !opt.showDetailWindowButton);
        btnJump?.classList.toggle('hidden', !opt.enableJump);

        btnWrist?.classList.toggle('is-active', Boolean(eui.showWristGuard));
        btnDetail?.classList.toggle('is-active', Boolean(eui.showDetailWindow));
      }

      // 2. ポジションマップ（左下 or 右下）
      const mapEl = document.getElementById('step6-position-map');
      if (mapEl) {
        mapEl.classList.toggle('hidden', !opt.showPositionMap);
        mapEl.classList.toggle('pos-bottom-left', opt.positionMapPosition === 'bottom-left');
        mapEl.classList.toggle('pos-bottom-right', opt.positionMapPosition !== 'bottom-left');
        mapEl.classList.toggle('above-format-bar', eui.activeTool === 'text');
      }

      // 3. リストガード（画面下部の手首保護半透明パネル）
      const wristEl = document.getElementById('step6-wrist-guard');
      if (wristEl) {
        wristEl.classList.toggle('hidden', !eui.showWristGuard);
        wristEl.style.height = `${Step6State.wristGuardHeight}px`;
      }

      // 4. ディテールウィンドウ（2倍拡大精密入力ウィンドウ＋本キャンバス上の対象枠）
      const detailWin = document.getElementById('step6-detail-window');
      const focusLayer = document.getElementById('step6-detail-focus-layer');
      if (detailWin) {
        detailWin.classList.toggle('hidden', !eui.showDetailWindow);
      }
      if (focusLayer) {
        focusLayer.classList.toggle('hidden', !eui.showDetailWindow);
      }

      syncStep6AssistVisuals();
    }

    /**
     * ポジションマップとディテールウィンドウのキャンバス描画を更新
     */
    function syncStep6AssistVisuals() {
      if (AppState.currentView !== 'editor') return;
      if (AppState.systemOptions.showPositionMap) {
        updateStep6PositionMap();
      }
      if (AppState.editorUi.showDetailWindow) {
        syncDetailFocusBoxDom();
        renderStep6DetailWindow();
      }
    }

    /* --- ポジションマップ描画＆クリックジャンプ --- */
    function updateStep6PositionMap() {
      const mapEl = document.getElementById('step6-position-map');
      const mapCanvas = document.getElementById('step6-position-map-canvas');
      const mainCanvas = document.getElementById('editor-main-canvas');
      const vp = document.getElementById('editor-viewport');
      const stage = document.getElementById('editor-paper-stage');
      const page = getActiveEditorPage();
      if (!mapEl || mapEl.classList.contains('hidden') || !mapCanvas || !mainCanvas || !vp || !stage || !page) return;

      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const isLand = baseW > baseH;
      const mw = isLand ? 124 : 92;
      const mh = isLand ? 88 : 128;
      if (mapCanvas.width !== mw || mapCanvas.height !== mh) {
        mapCanvas.width = mw;
        mapCanvas.height = mh;
      }

      const zoomLabel = document.getElementById('step6-map-zoom-label');
      if (zoomLabel) zoomLabel.textContent = `${Math.round((AppState.editorUi.zoom || 1) * 100)}%`;

      const ctx = mapCanvas.getContext('2d');
      if (!ctx) return;

      // ページ縮小プレビューを転写
      ctx.clearRect(0, 0, mw, mh);
      ctx.fillStyle = page.paper?.color || '#FFFFFF';
      ctx.fillRect(0, 0, mw, mh);
      try {
        ctx.drawImage(mainCanvas, 0, 0, mw, mh);
      } catch (_) {}

      // 現在のビューポート可視範囲をステージ比率で算出して赤い枠を描画
      const vpRect = vp.getBoundingClientRect();
      const stageRect = stage.getBoundingClientRect();
      if (stageRect.width > 0 && stageRect.height > 0) {
        const visLeft = Math.max(0, (vpRect.left - stageRect.left) / stageRect.width);
        const visTop = Math.max(0, (vpRect.top - stageRect.top) / stageRect.height);
        const visRight = Math.min(1, (vpRect.right - stageRect.left) / stageRect.width);
        const visBottom = Math.min(1, (vpRect.bottom - stageRect.top) / stageRect.height);

        const rx = Math.max(1, visLeft * mw);
        const ry = Math.max(1, visTop * mh);
        const rw = Math.max(10, (visRight - visLeft) * mw - 2);
        const rh = Math.max(10, (visBottom - visTop) * mh - 2);

        ctx.save();
        ctx.fillStyle = 'rgba(211, 47, 47, 0.14)';
        ctx.strokeStyle = '#D32F2F';
        ctx.lineWidth = 2;
        ctx.fillRect(rx, ry, Math.min(mw - rx - 1, rw), Math.min(mh - ry - 1, rh));
        ctx.strokeRect(rx, ry, Math.min(mw - rx - 1, rw), Math.min(mh - ry - 1, rh));
        ctx.restore();
      }
    }

    /** ポジションマップ上のクリック／ドラッグ位置へビューポートをジャンプ移動 */
    function jumpViewportFromMiniMap(clientX, clientY) {
      const mapCanvas = document.getElementById('step6-position-map-canvas');
      const vp = document.getElementById('editor-viewport');
      const stage = document.getElementById('editor-paper-stage');
      if (!mapCanvas || !vp || !stage) return;

      const mRect = mapCanvas.getBoundingClientRect();
      const ratioX = Math.max(0, Math.min(1, (clientX - mRect.left) / mRect.width));
      const ratioY = Math.max(0, Math.min(1, (clientY - mRect.top) / mRect.height));

      const stageOffsetLeft = stage.offsetLeft;
      const stageOffsetTop = stage.offsetTop;
      const targetCenterX = stageOffsetLeft + ratioX * stage.offsetWidth;
      const targetCenterY = stageOffsetTop + ratioY * stage.offsetHeight;

      vp.scrollLeft = Math.max(0, targetCenterX - vp.clientWidth / 2);
      vp.scrollTop = Math.max(0, targetCenterY - vp.clientHeight / 2);
      updateStep6PositionMap();
    }

    /* --- ディテールウィンドウ（2倍拡大＆リアルタイム反映手書き） --- */
    function syncDetailFocusBoxDom() {
      const layer = document.getElementById('step6-detail-focus-layer');
      const box = document.getElementById('step6-detail-focus-box');
      const page = getActiveEditorPage();
      if (!layer || !box || !page) return;

      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const zoom = AppState.editorUi.zoom || 1.0;

      // 対象枠を用紙範囲内にクランプ
      const f = Step6State.detailFocus;
      f.x = Math.max(0, Math.min(baseW - f.width, f.x));
      f.y = Math.max(0, Math.min(baseH - f.height, f.y));

      layer.style.width = `${baseW}px`;
      layer.style.height = `${baseH}px`;
      layer.style.transform = `scale(${zoom})`;

      box.style.left = `${f.x}px`;
      box.style.top = `${f.y}px`;
      box.style.width = `${f.width}px`;
      box.style.height = `${f.height}px`;
    }

    function renderStep6DetailWindow() {
      const detailCanvas = document.getElementById('step6-detail-canvas');
      const page = getActiveEditorPage();
      if (!detailCanvas || !page || !AppState.editorUi.showDetailWindow) return;

      const f = Step6State.detailFocus;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const displayW = detailCanvas.clientWidth || 500;
      const displayH = detailCanvas.clientHeight || 170;

      // 表示領域の縦横比に合わせて対象枠サイズを2倍拡大基準で同期
      f.width = Math.round(displayW / 2);
      f.height = Math.round(displayH / 2);
      syncDetailFocusBoxDom();

      const pw = Math.round(displayW * dpr);
      const ph = Math.round(displayH * dpr);
      if (detailCanvas.width !== pw || detailCanvas.height !== ph) {
        detailCanvas.width = pw;
        detailCanvas.height = ph;
      }

      const ctx = detailCanvas.getContext('2d');
      if (!ctx) return;

      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, detailCanvas.width, detailCanvas.height);

      // 2倍拡大変換 + 対象枠原点への平行移動
      ctx.setTransform(2 * dpr, 0, 0, 2 * dpr, -f.x * 2 * dpr, -f.y * 2 * dpr);

      // 1. 用紙テンプレート
      renderPaperTemplate(ctx, baseW, baseH, page.paper);

      // 2. 画像
      (page.images || []).forEach((imgObj) => {
        const el = EditorRuntime.imageCache.get(imgObj.src);
        if (el && el.complete && el.naturalWidth > 0) {
          ctx.drawImage(el, imgObj.x ?? 40, imgObj.y ?? 40, imgObj.width ?? 200, imgObj.height ?? 150);
        }
      });

      // 3. ストローク
      (page.strokes || []).forEach((s) => {
        if (typeof drawStrokeOnContext === 'function') drawStrokeOnContext(ctx, s);
      });

      // 4. ディテールウィンドウ内で今まさに描いているドラフトストローク
      if (Step6State.detailDraftStroke && typeof drawStrokeOnContext === 'function') {
        drawStrokeOnContext(ctx, Step6State.detailDraftStroke);
      }

      // 5. テキスト
      (page.texts || []).forEach((t) => {
        const fontSize = Math.max(10, Number(t.fontSize) || 16);
        ctx.save();
        ctx.font = `${t.bold ? '700 ' : '400 '}${fontSize}px ${resolveStep5FontFamily(t.fontFamily)}`;
        ctx.fillStyle = t.color || '#1C1B1F';
        ctx.textBaseline = 'top';
        String(t.content || '').split('\n').forEach((line, idx) => {
          ctx.fillText(line, (t.x || 40) + 8, (t.y || 40) + 8 + idx * fontSize * 1.48);
        });
        ctx.restore();
      });

      ctx.restore();
    }

    /* --- ホバーセレクター座標インジケーター --- */
    function handleStep6HoverMove(e) {
      const ind = document.getElementById('step6-hover-indicator');
      if (!ind) return;
      if (!AppState.systemOptions.hoverSelector || AppState.currentView !== 'editor') {
        ind.classList.add('hidden');
        return;
      }
      const pt = getEditorCanvasCoords(e.clientX, e.clientY);
      const hit = hitTestMovableObject(pt);
      ind.classList.remove('hidden');
      ind.textContent = hit
        ? `X:${Math.round(pt.x)} Y:${Math.round(pt.y)} • ${hit.kind === 'image' ? '画像' : 'テキスト'}`
        : `X:${Math.round(pt.x)} Y:${Math.round(pt.y)}`;
    }

    /* -------------------------------------------------------------------------
       6-3. エディタ右上ハンバーガーメニュー（6アイコンバー＋全10項目）
       ------------------------------------------------------------------------- */

    /** 縦幅に合わせる / 横幅に合わせる ズーム自動計算 */
    function fitEditorPaperToViewport(axis) {
      const vp = document.getElementById('editor-viewport');
      const page = getActiveEditorPage();
      if (!vp || !page) return;
      const { width: baseW, height: baseH } = getPageLogicalSize(page);
      const pad = 72;
      const ratio = axis === 'height'
        ? (vp.clientHeight - pad) / baseH
        : (vp.clientWidth - pad) / baseW;
      setEditorZoom(ratio);
      showSnackbar(axis === 'height' ? '用紙を縦幅に合わせました' : '用紙を横幅に合わせました', { duration: 1600 });
    }

    /* --- ノート内テキスト検索 --- */
    function openStep6NoteSearchBar() {
      const bar = document.getElementById('step6-note-search-bar');
      const input = document.getElementById('step6-note-search-input');
      bar?.classList.remove('hidden');
      setTimeout(() => {
        input?.focus();
        input?.select();
      }, 30);
      runStep6NoteTextSearch(input?.value || '');
    }

    function closeStep6NoteSearchBar() {
      document.getElementById('step6-note-search-bar')?.classList.add('hidden');
      Step6State.noteSearchMatches = [];
      Step6State.noteSearchCursor = -1;
    }

    function runStep6NoteTextSearch(rawQuery) {
      const note = getActiveEditorNote();
      const countEl = document.getElementById('step6-note-search-count');
      const q = String(rawQuery || '').trim().toLowerCase();
      Step6State.noteSearchMatches = [];
      Step6State.noteSearchCursor = -1;

      if (note && q) {
        (note.pages || []).forEach((pg, pIdx) => {
          (pg.texts || []).forEach((t) => {
            const content = String(t.content || '');
            if (content.toLowerCase().includes(q)) {
              Step6State.noteSearchMatches.push({ pageIndex: pIdx, textId: t.id, snippet: content.slice(0, 30) });
            }
          });
        });
      }

      if (Step6State.noteSearchMatches.length > 0) {
        Step6State.noteSearchCursor = 0;
        jumpToStep6SearchMatch(0);
      } else if (countEl) {
        countEl.textContent = '0/0';
      }
    }

    function jumpToStep6SearchMatch(index) {
      const matches = Step6State.noteSearchMatches;
      const countEl = document.getElementById('step6-note-search-count');
      if (!matches.length) {
        if (countEl) countEl.textContent = '0/0';
        return;
      }
      const wrapped = (index + matches.length) % matches.length;
      Step6State.noteSearchCursor = wrapped;
      const m = matches[wrapped];
      if (countEl) countEl.textContent = `${wrapped + 1}/${matches.length}`;

      if (AppState.editorUi.activePageIndex !== m.pageIndex) {
        AppState.editorUi.activePageIndex = m.pageIndex;
        saveState();
        renderEditorAll();
      }
      if (typeof Step5State !== 'undefined') {
        Step5State.selectedTextId = m.textId;
        setEditorActiveTool('text');
      }
    }

    /* --- 文字認識・翻訳パネル --- */
    function openStep6OcrModal() {
      const page = getActiveEditorPage();
      const modal = document.getElementById('step6-ocr-modal');
      const srcEl = document.getElementById('step6-ocr-source');
      const statsEl = document.getElementById('step6-ocr-stats');
      const resEl = document.getElementById('step6-ocr-result');
      if (!page || !modal) return;

      const extracted = (page.texts || [])
        .map((t) => String(t.content || '').trim())
        .filter(Boolean)
        .join('\n\n');
      const strokeCount = (page.strokes || []).length;

      const displaySource = extracted || (strokeCount > 0
        ? `（手書きストローク ${strokeCount}本を検出：認識テキストをここに入力・編集できます）`
        : '');

      if (srcEl) srcEl.value = displaySource;
      if (statsEl) statsEl.textContent = `${displaySource.length}文字 / 手書き${strokeCount}本`;
      if (resEl) resEl.textContent = '「英語へ翻訳プレビュー」を押すと結果が表示されます。';
      modal.classList.remove('hidden');
    }

    function generateSimpleTranslationPreview(jpText) {
      const trimmed = String(jpText || '').trim();
      if (!trimmed) return '翻訳対象のテキストを入力してください。';
      const dict = [
        ['まとめノート', 'Summary Notes'],
        ['ワークシート', 'Worksheet'],
        ['振り返り', 'Reflection'],
        ['練習問題', 'Practice Problems'],
        ['課題', 'Assignment'],
        ['授業メモ', 'Class Notes'],
      ];
      let out = trimmed;
      let replaced = 0;
      dict.forEach(([ja, en]) => {
        if (out.includes(ja)) {
          out = out.split(ja).join(en);
          replaced++;
        }
      });
      return replaced > 0
        ? `[English Translation Preview]\n${out}`
        : `[English Translation Preview]\n"${trimmed}"\n\n(Note: Offline educational dictionary preview — ${trimmed.length} chars analyzed)`;
    }

    /* --- ノート配布 / 共有モーダル --- */
    function openStep6ShareModal(mode = 'distribute') {
      const note = getActiveEditorNote();
      const modal = document.getElementById('step6-share-modal');
      if (!note || !modal) return;

      Step6State.shareModalMode = mode;
      const isDist = mode === 'distribute';
      const titleEl = document.getElementById('share-modal-title');
      const iconEl = document.getElementById('share-modal-icon');
      const linkInput = document.getElementById('step6-share-link-input');
      const execBtn = document.getElementById('btn-exec-share-distribute');

      if (titleEl) titleEl.textContent = isDist ? 'ノートを配布する' : 'ノートを共有';
      if (iconEl) iconEl.textContent = isDist ? 'groups' : 'cloud_upload';
      if (linkInput) {
        linkInput.value = `https://amimoji-classroom.example/share/${note.id}?class=${encodeURIComponent(AppState.systemOptions.classParticipation?.classCode || 'DEFAULT')}`;
      }
      if (execBtn) {
        execBtn.innerHTML = `<span class="material-symbols-outlined" style="font-size: 18px;">send</span>${isDist ? '選択先に配布する' : '共有設定を保存'}`;
      }
      modal.classList.remove('hidden');
    }

    /* --- ノートの設定モーダル --- */
    function openStep6NoteSettingsModal() {
      const note = getActiveEditorNote();
      const modal = document.getElementById('step6-note-settings-modal');
      if (!note || !modal) return;

      const folder = findFolderById(note.folderId);
      const titleField = document.getElementById('step6-note-title-field');
      if (titleField) titleField.value = note.title || '';

      const setText = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
      };
      setText('step6-note-folder-info', folder ? folder.name : 'マイボックス');
      setText('step6-note-updated-info', note.updatedAt || '-');
      setText('step6-note-pages-info', `${(note.pages || []).length} ページ`);
      setText('step6-note-submit-info', note.submitted ? '提出済み' : '未提出');
      setText('step6-note-shared-info', note.isSharedLesson ? '共有授業ノート' : '個人ノート');

      modal.classList.remove('hidden');
    }

    /* --- 送る > PNG高解像度合成ダウンロード＆印刷モーダル --- */
    function openStep6SendModal() {
      const modal = document.getElementById('step6-send-modal');
      const badge = document.getElementById('step6-export-res-badge');
      if (badge) {
        badge.textContent = AppState.systemOptions.exportHighResolutionImage
          ? '（高解像度 2.5x 出力）'
          : '（標準解像度 1.25x 出力）';
      }
      modal?.classList.remove('hidden');
    }

    async function executeStep6CompositePngDownload() {
      const note = getActiveEditorNote();
      const page = getActiveEditorPage();
      if (!note || !page) return;

      document.getElementById('step6-send-modal')?.classList.add('hidden');
      showStep6WaitOverlay('高解像度PNG画像を合成中...');
      try {
        const scale = AppState.systemOptions.exportHighResolutionImage ? 2.5 : 1.25;
        const canvas = await renderCompositePageToCanvas(page, scale);
        const link = document.createElement('a');
        link.download = `${note.title}_p${(AppState.editorUi.activePageIndex || 0) + 1}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
        showSnackbar(`「${note.title}」をPNG画像としてダウンロードしました`);
      } catch (err) {
        console.error('[Step 6 Composite PNG Error]', err);
        showSnackbar('PNG書き出し中にエラーが発生しました');
      } finally {
        setTimeout(hideStep6WaitOverlay, 250);
      }
    }

    async function executeStep6PrintCurrentPage() {
      const page = getActiveEditorPage();
      if (!page) return;

      document.getElementById('step6-send-modal')?.classList.add('hidden');
      showStep6WaitOverlay('印刷用ページを準備中...');
      try {
        const scale = AppState.systemOptions.exportHighResolutionImage ? 2.5 : 1.75;
        const canvas = await renderCompositePageToCanvas(page, scale);
        const printImg = document.getElementById('step6-print-img');
        const printSheet = document.getElementById('step6-print-sheet');
        if (printImg && printSheet) {
          await new Promise((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; resolve(); } };
            printImg.onload = finish;
            printImg.onerror = finish;
            printImg.src = canvas.toDataURL('image/png');
            if (typeof printImg.decode === 'function') {
              printImg.decode().then(finish).catch(() => {});
            }
            setTimeout(finish, 600);
          });
          printSheet.classList.remove('hidden');
          hideStep6WaitOverlay();
          const cleanup = () => {
            window.removeEventListener('afterprint', cleanup);
            printSheet.classList.add('hidden');
          };
          window.addEventListener('afterprint', cleanup);
          requestAnimationFrame(() => {
            setTimeout(() => {
              window.print();
              setTimeout(cleanup, 12000);
            }, 80);
          });
        } else {
          hideStep6WaitOverlay();
        }
      } catch (err) {
        console.error('[Step 6 Print Error]', err);
        hideStep6WaitOverlay();
        if (typeof v14ShowLiquidGlassAlert === 'function') {
          v14ShowLiquidGlassAlert('印刷準備に失敗しました', 'ページの画像化中にエラーが発生しました。');
        }
      }
    }

    /* --- カスタマイズモーダル（M3 4色テーマ＋ライト/ダーク） --- */
    function openStep6CustomizeModal() {
      const modal = document.getElementById('step6-customize-modal');
      if (!modal) return;
      syncStep6CustomizeModalUI();
      modal.classList.remove('hidden');
    }

    function syncStep6CustomizeModalUI() {
      document.querySelectorAll('#step6-theme-cards [data-custom-theme]').forEach((card) => {
        const isActive = card.dataset.customTheme === AppState.theme;
        card.style.borderColor = isActive ? 'var(--md-primary)' : 'var(--md-outline-variant)';
        card.style.backgroundColor = isActive ? 'var(--md-secondary-container)' : 'var(--md-surface-container-low)';
      });
      document.querySelectorAll('#step6-mode-segment [data-custom-mode]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.customMode === AppState.mode);
      });
    }

    /* --- ページジャンプモーダル --- */
    function openStep6JumpModal() {
      const note = getActiveEditorNote();
      const modal = document.getElementById('step6-jump-modal');
      const input = document.getElementById('step6-jump-page-input');
      const maxLabel = document.getElementById('step6-jump-max-label');
      if (!note || !modal) return;

      const total = (note.pages || []).length;
      if (input) {
        input.max = String(total);
        input.value = String((AppState.editorUi.activePageIndex || 0) + 1);
      }
      if (maxLabel) maxLabel.textContent = `/ ${total} ページ`;
      modal.classList.remove('hidden');
      setTimeout(() => input?.focus(), 40);
    }

    /* --- AmiMoji ClassRoom について モーダル --- */
    function openStep6AboutModal() {
      const modal = document.getElementById('step6-about-modal');
      if (!modal) return;

      const userEl = document.getElementById('about-user-info');
      const notesEl = document.getElementById('about-notes-info');
      const storageEl = document.getElementById('about-storage-info');
      if (userEl) userEl.textContent = [AppState.user.studentCode, AppState.user.displayName].filter(Boolean).join(' ') || 'ゲストユーザー';
      if (notesEl) notesEl.textContent = `${AppState.notes.length} 件`;
      if (storageEl) {
        try {
          const bytes = new Blob([localStorage.getItem(STORAGE_KEY) || '']).size;
          storageEl.textContent = `${(bytes / 1024).toFixed(1)} KB`;
        } catch (_) {
          storageEl.textContent = '利用可能';
        }
      }
      modal.classList.remove('hidden');
    }

    /* --- 画像画質選択モーダル --- */
    function openStep6ImageQualityModal(callback) {
      Step6State.pendingImageQualityCb = callback;
      document.getElementById('step6-image-quality-modal')?.classList.remove('hidden');
    }

    /**
     * エディタ右上ハンバーガーメニュー（6アイコン＋10項目）の統合アクションルーター
     * @param {string} action
     */
    function handleStep6RightMenuAction(action) {
      if (action === 'fit-height') {
        fitEditorPaperToViewport('height');
      } else if (action === 'fit-width') {
        fitEditorPaperToViewport('width');
      } else if (action === 'note-search') {
        openStep6NoteSearchBar();
      } else if (action === 'ocr-translate') {
        openStep6OcrModal();
      } else if (action === 'record-audio') {
        if (typeof startStep5AudioRecording === 'function') startStep5AudioRecording();
      } else if (action === 'fullscreen') {
        document.getElementById('btn-editor-fullscreen')?.click();
      } else if (action === 'submit-note') {
        const note = getActiveEditorNote();
        if (!note) return;
        showStep6WaitOverlay(note.submitted ? '提出を取り消し中...' : 'ノートを先生へ提出中...');
        setTimeout(() => {
          note.submitted = !note.submitted;
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
          renderEditorToolbar();
          hideStep6WaitOverlay();
          showSnackbar(
            note.submitted
              ? `「${note.title}」を提出しました（提出済みステータスを付与）`
              : `「${note.title}」の提出を取り消しました`
          );
        }, AppState.systemOptions.showProcessingWait ? 380 : 0);
      } else if (action === 'distribute-note') {
        openStep6ShareModal('distribute');
      } else if (action === 'share-note') {
        openStep6ShareModal('share');
      } else if (action === 'note-settings') {
        openStep6NoteSettingsModal();
      } else if (action === 'paper-settings') {
        openEditorPaperSettingsModal();
      } else if (action === 'send-export') {
        openStep6SendModal();
      } else if (action === 'system-options') {
        openStep6SystemOptionsModal();
      } else if (action === 'customize') {
        openStep6CustomizeModal();
      } else if (action === 'logout') {
        document.getElementById('step6-logout-modal')?.classList.remove('hidden');
      } else if (action === 'about-app') {
        openStep6AboutModal();
      }
    }

    /* -------------------------------------------------------------------------
       6-4. Step 6 全イベントバインド＆初期化（initStep6Modals）
       ------------------------------------------------------------------------- */
    /**
     * 【修正】Esc キーで最前面のモーダル／ポップオーバーを閉じる（従来は何も閉じなかった）
     */
    function handleGlobalEscape(e) {
      if (e.key !== 'Escape') return;
      const visible = (el) => el && !el.classList.contains('hidden') && el.getClientRects().length > 0;

      // 1. システムオプション（サブビュー表示中は一覧へ戻る → 次にキャンセル）
      const sys = document.getElementById('step6-system-options-modal');
      if (visible(sys)) {
        const sub = document.getElementById('sysopt-participation-subview');
        if (sub && !sub.classList.contains('hidden')) {
          document.getElementById('btn-sysopt-back-main')?.click();
        } else {
          closeStep6SystemOptionsModal(false);
        }
        e.preventDefault();
        return;
      }

      // 2. 各種ダイアログ（キャンセル／閉じるボタンがあればそれを押す）
      const dialogs = [...document.querySelectorAll('.m3-dialog-backdrop')].filter(visible);
      if (dialogs.length) {
        const top = dialogs[dialogs.length - 1];
        const btn = [...top.querySelectorAll('button')].find((b) => /cancel|close/i.test(b.id || ''));
        if (btn) btn.click();
        else top.classList.add('hidden');
        e.preventDefault();
        return;
      }

      // 3. ドロップダウン系メニュー（外側クリック相当で閉じる）
      const menuIds = ['editor-right-dropdown', 'editor-insert-menu', 'sort-dropdown-menu'];
      const openMenu = menuIds.map((id) => document.getElementById(id)).find(visible);
      if (openMenu) {
        document.body.click();
        if (visible(openMenu)) openMenu.classList.add('hidden');
        e.preventDefault();
      }
    }
    document.addEventListener('keydown', handleGlobalEscape);

    function initStep6Modals() {
      const sysModal = document.getElementById('step6-system-options-modal');
      if (!sysModal || sysModal.dataset.bound === 'true') return;
      sysModal.dataset.bound = 'true';

      // --- 1. システムオプション：キャンセル / 完了 / バックドロップ ---
      document.getElementById('btn-sysopt-cancel')?.addEventListener('click', () => closeStep6SystemOptionsModal(false));
      document.getElementById('btn-sysopt-done')?.addEventListener('click', () => closeStep6SystemOptionsModal(true));
      sysModal.addEventListener('click', (e) => {
        if (e.target === sysModal) closeStep6SystemOptionsModal(true);
      });

      // 授業参加設定サブビュー切替
      document.getElementById('btn-sysopt-open-participation')?.addEventListener('click', () => {
        document.getElementById('sysopt-main-view')?.classList.add('hidden');
        document.getElementById('sysopt-participation-subview')?.classList.remove('hidden');
        const titleEl = document.getElementById('sysopt-title');
        if (titleEl) titleEl.textContent = '授業参加設定';
      });
      document.getElementById('btn-sysopt-back-main')?.addEventListener('click', () => {
        document.getElementById('sysopt-participation-subview')?.classList.add('hidden');
        document.getElementById('sysopt-main-view')?.classList.remove('hidden');
        const titleEl = document.getElementById('sysopt-title');
        if (titleEl) titleEl.textContent = 'システムオプション';
        syncSystemOptionsModalUI();
      });

      // 全スイッチのリアルタイムバインド
      const bindOptSwitch = (elId, key) => {
        document.getElementById(elId)?.addEventListener('change', (e) => {
          AppState.systemOptions[key] = e.target.checked;
          applySystemOptionsLive();
        });
      };
      bindOptSwitch('opt-selectImageQualityOnAdd', 'selectImageQualityOnAdd');
      bindOptSwitch('opt-exportHighResolutionImage', 'exportHighResolutionImage');
      bindOptSwitch('opt-saveCapturedMediaToAlbum', 'saveCapturedMediaToAlbum');
      bindOptSwitch('opt-showRecentTabs', 'showRecentTabs');
      bindOptSwitch('opt-showCopiedLessonNotes', 'showCopiedLessonNotes');
      bindOptSwitch('opt-hoverSelector', 'hoverSelector');
      bindOptSwitch('opt-showWristGuardButton', 'showWristGuardButton');
      bindOptSwitch('opt-showDetailWindowButton', 'showDetailWindowButton');
      bindOptSwitch('opt-showPositionMap', 'showPositionMap');
      bindOptSwitch('opt-enableJump', 'enableJump');
      bindOptSwitch('opt-showProcessingWait', 'showProcessingWait');
      bindOptSwitch('opt-longPressDetection', 'longPressDetection');

      // 授業参加サブビューのスイッチ・クラスコード
      document.getElementById('opt-part-autoJoin')?.addEventListener('change', (e) => {
        AppState.systemOptions.classParticipation.autoJoin = e.target.checked;
      });
      document.getElementById('opt-part-monitoring')?.addEventListener('change', (e) => {
        AppState.systemOptions.classParticipation.allowTeacherMonitoring = e.target.checked;
      });
      document.getElementById('opt-part-notify')?.addEventListener('change', (e) => {
        AppState.systemOptions.classParticipation.notifyDistribution = e.target.checked;
      });
      document.getElementById('opt-part-classCode')?.addEventListener('input', (e) => {
        AppState.systemOptions.classParticipation.classCode = e.target.value;
      });
      document.getElementById('btn-sysopt-join-class')?.addEventListener('click', () => {
        const code = (document.getElementById('opt-part-classCode')?.value || '').trim();
        if (!code) {
          showSnackbar('クラスコードを入力してください');
          return;
        }
        AppState.systemOptions.classParticipation.classCode = code;
        saveState();
        showSnackbar(`クラス「${code}」へ接続・参加しました`);
      });

      // コマンドボタン位置セグメント（左 / 右）
      document.querySelectorAll('#opt-commandButtonPosition [data-val]').forEach((btn) => {
        btn.addEventListener('click', () => {
          AppState.systemOptions.commandButtonPosition = btn.dataset.val;
          syncSystemOptionsModalUI();
          applySystemOptionsLive();
        });
      });

      // ポジションマップ位置セグメント（左下 / 右下）
      document.querySelectorAll('#opt-positionMapPosition [data-val]').forEach((btn) => {
        btn.addEventListener('click', () => {
          AppState.systemOptions.positionMapPosition = btn.dataset.val;
          syncSystemOptionsModalUI();
          applySystemOptionsLive();
        });
      });

      // --- 2. アシストUI：コマンドボタン操作 ---
      document.getElementById('btn-cmd-wrist-guard')?.addEventListener('click', () => {
        AppState.editorUi.showWristGuard = !AppState.editorUi.showWristGuard;
        saveState();
        syncStep6AssistUi();
        showSnackbar(AppState.editorUi.showWristGuard ? 'リストガードを表示しました' : 'リストガードを非表示にしました', { duration: 1600 });
      });

      document.getElementById('btn-cmd-detail-window')?.addEventListener('click', () => {
        AppState.editorUi.showDetailWindow = !AppState.editorUi.showDetailWindow;
        saveState();
        syncStep6AssistUi();
        showSnackbar(AppState.editorUi.showDetailWindow ? 'ディテールウィンドウ（2倍拡大）を開きました' : 'ディテールウィンドウを閉じました', { duration: 1800 });
      });

      document.getElementById('btn-cmd-jump')?.addEventListener('click', openStep6JumpModal);

      // --- 3. アシストUI：ポジションマップ クリック＆ドラッグジャンプ ---
      const miniMapCanvas = document.getElementById('step6-position-map-canvas');
      if (miniMapCanvas) {
        miniMapCanvas.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          Step6State.isDraggingMiniMap = true;
          try { miniMapCanvas.setPointerCapture(e.pointerId); } catch (_) {}
          jumpViewportFromMiniMap(e.clientX, e.clientY);
        });
        miniMapCanvas.addEventListener('pointermove', (e) => {
          if (!Step6State.isDraggingMiniMap) return;
          e.stopPropagation();
          jumpViewportFromMiniMap(e.clientX, e.clientY);
        });
        const endMapDrag = (e) => {
          if (!Step6State.isDraggingMiniMap) return;
          Step6State.isDraggingMiniMap = false;
          try { miniMapCanvas.releasePointerCapture(e.pointerId); } catch (_) {}
        };
        miniMapCanvas.addEventListener('pointerup', endMapDrag);
        miniMapCanvas.addEventListener('pointercancel', endMapDrag);
      }

      // --- 4. アシストUI：リストガード 上辺ドラッグで高さ調整＆閉じる ---
      const wristHandle = document.getElementById('step6-wrist-guard-handle');
      const wristPanel = document.getElementById('step6-wrist-guard');
      if (wristPanel) {
        // 下のキャンバスへのタッチ誤描画を完全に吸収
        ['pointerdown', 'pointermove', 'pointerup'].forEach((evtName) => {
          wristPanel.addEventListener(evtName, (e) => e.stopPropagation());
        });
      }
      wristHandle?.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        e.stopPropagation();
        Step6State.isResizingWristGuard = true;
        Step6State.wristResizeStartY = e.clientY;
        Step6State.wristResizeStartH = Step6State.wristGuardHeight;
      });
      document.getElementById('btn-close-wrist-guard')?.addEventListener('click', (e) => {
        e.stopPropagation();
        AppState.editorUi.showWristGuard = false;
        saveState();
        syncStep6AssistUi();
      });

      // --- 5. アシストUI：ディテールウィンドウ（ドラッグ・フォーカス枠移動・2倍拡大精密描画） ---
      const detailWin = document.getElementById('step6-detail-window');
      const detailHeader = document.getElementById('step6-detail-header');
      const detailCanvas = document.getElementById('step6-detail-canvas');
      const focusBox = document.getElementById('step6-detail-focus-box');

      detailHeader?.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button') || !detailWin) return;
        e.stopPropagation();
        const rect = detailWin.getBoundingClientRect();
        const parentRect = detailWin.parentElement.getBoundingClientRect();
        detailWin.style.transform = 'none';
        detailWin.style.left = `${rect.left - parentRect.left}px`;
        detailWin.style.top = `${rect.top - parentRect.top}px`;
        detailWin.style.bottom = 'auto';

        Step6State.isDraggingDetailWin = true;
        Step6State.detailWinDragStart = {
          clientX: e.clientX,
          clientY: e.clientY,
          origLeft: rect.left - parentRect.left,
          origTop: rect.top - parentRect.top,
        };
      });

      focusBox?.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        Step6State.isDraggingFocusBox = true;
        Step6State.focusDragStart = {
          clientX: e.clientX,
          clientY: e.clientY,
          origX: Step6State.detailFocus.x,
          origY: Step6State.detailFocus.y,
        };
      });

      // ディテールウィンドウ内のステップ送りボタン（左 / 右 / 改行 / 閉じる）
      document.getElementById('btn-detail-step-left')?.addEventListener('click', () => {
        Step6State.detailFocus.x = Math.max(0, Step6State.detailFocus.x - Math.round(Step6State.detailFocus.width * 0.6));
        syncStep6AssistVisuals();
      });
      document.getElementById('btn-detail-step-right')?.addEventListener('click', () => {
        const page = getActiveEditorPage();
        const maxX = Math.max(0, getPageLogicalSize(page).width - Step6State.detailFocus.width);
        Step6State.detailFocus.x = Math.min(maxX, Step6State.detailFocus.x + Math.round(Step6State.detailFocus.width * 0.6));
        syncStep6AssistVisuals();
      });
      document.getElementById('btn-detail-newline')?.addEventListener('click', () => {
        const page = getActiveEditorPage();
        const maxY = Math.max(0, getPageLogicalSize(page).height - Step6State.detailFocus.height);
        Step6State.detailFocus.x = 36;
        Step6State.detailFocus.y = Math.min(maxY, Step6State.detailFocus.y + Math.round(Step6State.detailFocus.height * 0.85));
        syncStep6AssistVisuals();
      });
      document.getElementById('btn-detail-close')?.addEventListener('click', () => {
        AppState.editorUi.showDetailWindow = false;
        saveState();
        syncStep6AssistUi();
      });

      // ディテールウィンドウ内の2倍拡大精密描画 → 本キャンバスへリアルタイム反映
      if (detailCanvas) {
        const detailClientToLogical = (clientX, clientY) => {
          const r = detailCanvas.getBoundingClientRect();
          const f = Step6State.detailFocus;
          return {
            x: f.x + (clientX - r.left) / 2,
            y: f.y + (clientY - r.top) / 2,
          };
        };

        detailCanvas.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          const pt = detailClientToLogical(e.clientX, e.clientY);
          const preset = getActivePenPreset();
          Step6State.isDrawingInDetail = true;
          Step6State.detailDraftStroke = {
            id: generateId('stroke'),
            presetId: preset.id,
            color: preset.color,
            width: preset.width,
            opacity: preset.opacity,
            type: preset.type || 'pen',
            shapeType: 'freehand',
            points: [{ x: pt.x, y: pt.y, p: e.pressure || 0.5 }],
          };
          Step4State.draftStroke = Step6State.detailDraftStroke;
          try { detailCanvas.setPointerCapture(e.pointerId); } catch (_) {}
          renderStep6DetailWindow();
          renderStep4Overlay();
        });

        detailCanvas.addEventListener('pointermove', (e) => {
          if (!Step6State.isDrawingInDetail || !Step6State.detailDraftStroke) return;
          e.stopPropagation();
          const pt = detailClientToLogical(e.clientX, e.clientY);
          const pts = Step6State.detailDraftStroke.points;
          const last = pts[pts.length - 1];
          if (Math.hypot(pt.x - last.x, pt.y - last.y) >= 0.8) {
            pts.push({ x: pt.x, y: pt.y, p: e.pressure || 0.5 });
            renderStep6DetailWindow();
            renderStep4Overlay();
          }
        });

        const finishDetailDraw = (e) => {
          if (!Step6State.isDrawingInDetail || !Step6State.detailDraftStroke) return;
          e.stopPropagation();
          const note = getActiveEditorNote();
          const page = getActiveEditorPage();
          if (note && page) {
            pushEditorUndoSnapshot();
            page.strokes.push(Step6State.detailDraftStroke);
            note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
            saveState();
          }
          Step6State.isDrawingInDetail = false;
          Step6State.detailDraftStroke = null;
          Step4State.draftStroke = null;
          try { detailCanvas.releasePointerCapture(e.pointerId); } catch (_) {}
          renderEditorCanvas();
        };
        detailCanvas.addEventListener('pointerup', finishDetailDraw);
        detailCanvas.addEventListener('pointercancel', finishDetailDraw);
      }

      // グローバルドラッグ（リストガード高さ調整・ディテールウィンドウ移動・フォーカス枠移動）
      window.addEventListener('pointermove', (e) => {
        if (Step6State.isResizingWristGuard) {
          const dy = Step6State.wristResizeStartY - e.clientY;
          const maxH = Math.round(window.innerHeight * 0.55);
          Step6State.wristGuardHeight = Math.max(76, Math.min(maxH, Step6State.wristResizeStartH + dy));
          const panel = document.getElementById('step6-wrist-guard');
          if (panel) panel.style.height = `${Step6State.wristGuardHeight}px`;
        } else if (Step6State.isDraggingDetailWin && Step6State.detailWinDragStart && detailWin) {
          const s = Step6State.detailWinDragStart;
          detailWin.style.left = `${Math.max(8, s.origLeft + (e.clientX - s.clientX))}px`;
          detailWin.style.top = `${Math.max(8, s.origTop + (e.clientY - s.clientY))}px`;
        } else if (Step6State.isDraggingFocusBox && Step6State.focusDragStart) {
          const zoom = AppState.editorUi.zoom || 1.0;
          const s = Step6State.focusDragStart;
          Step6State.detailFocus.x = s.origX + (e.clientX - s.clientX) / zoom;
          Step6State.detailFocus.y = s.origY + (e.clientY - s.clientY) / zoom;
          syncStep6AssistVisuals();
        }
      });

      const endGlobalStep6Drag = () => {
        Step6State.isResizingWristGuard = false;
        Step6State.isDraggingDetailWin = false;
        Step6State.detailWinDragStart = null;
        Step6State.isDraggingFocusBox = false;
        Step6State.focusDragStart = null;
      };
      window.addEventListener('pointerup', endGlobalStep6Drag);
      window.addEventListener('pointercancel', endGlobalStep6Drag);

      // --- 6. 長押し判定（ペン／消しゴムモードで静止長押しするとクイック切替通知） ---
      const vp = document.getElementById('editor-viewport');
      if (vp) {
        vp.addEventListener('pointerdown', (e) => {
          clearTimeout(Step6State.longPressTimer);
          Step6State.longPressTimer = null;
          if (!AppState.systemOptions.longPressDetection) return;
          if (typeof V5 !== 'undefined' && ((V5.g && V5.g.active) || (V5.touchList && V5.touchList.length >= 2) || (typeof v5Touches === 'function' && v5Touches().length >= 2))) return;
          if (AppState.systemOptions.applePencilOnlyDraw && e.pointerType === 'touch') return;
          const tool = AppState.editorUi.activeTool;
          if (tool !== 'pen' && tool !== 'eraser') return;
          const delayMs = Math.max(300, Math.min(2000, Math.round((Number(AppState.systemOptions.longPressDelay) || 0.8) * 1000)));
          Step6State.longPressStartPt = { x: e.clientX, y: e.clientY };
          Step6State.longPressTimer = setTimeout(() => {
            Step6State.longPressTimer = null;
            if (typeof V5 !== 'undefined' && ((V5.g && V5.g.active) || (V5.touchList && V5.touchList.length >= 2) || (typeof v5Touches === 'function' && v5Touches().length >= 2))) return;
            if (AppState.currentView !== 'editor') return;
            if (tool === 'pen') {
              Step4State.openPopover = 'pen-settings';
              if (typeof V8 !== 'undefined') V8.subbarOpen = true;
              renderStep4Subbar();
              showSnackbar('長押し判定：ペン設定を開きました', { duration: 1600 });
            } else if (tool === 'eraser') {
              AppState.editorUi.eraserMode = AppState.editorUi.eraserMode === 'stroke' ? 'point' : 'stroke';
              saveState();
              renderStep4Subbar();
              showSnackbar(`長押し判定：${AppState.editorUi.eraserMode === 'stroke' ? 'ストローク消しゴム' : '範囲消しゴム'}へ切替`, { duration: 1600 });
            }
          }, delayMs);
        });
        vp.addEventListener('pointermove', (e) => {
          if (Step6State.longPressTimer && Step6State.longPressStartPt) {
            if (Math.hypot(e.clientX - Step6State.longPressStartPt.x, e.clientY - Step6State.longPressStartPt.y) > 8) {
              clearTimeout(Step6State.longPressTimer);
              Step6State.longPressTimer = null;
            }
          }
        });
        ['pointerup', 'pointercancel'].forEach((ev) => {
          vp.addEventListener(ev, () => {
            clearTimeout(Step6State.longPressTimer);
            Step6State.longPressTimer = null;
          });
        });
      }

      // --- 7. ノート内テキスト検索バーイベント ---
      document.getElementById('step6-note-search-input')?.addEventListener('input', (e) => {
        runStep6NoteTextSearch(e.target.value);
      });
      document.getElementById('btn-step6-search-prev')?.addEventListener('click', () => {
        jumpToStep6SearchMatch(Step6State.noteSearchCursor - 1);
      });
      document.getElementById('btn-step6-search-next')?.addEventListener('click', () => {
        jumpToStep6SearchMatch(Step6State.noteSearchCursor + 1);
      });
      document.getElementById('btn-step6-search-close')?.addEventListener('click', closeStep6NoteSearchBar);

      // --- 8. 画像画質選択モーダルイベント ---
      const imgQModal = document.getElementById('step6-image-quality-modal');
      imgQModal?.querySelectorAll('[data-img-quality]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const q = btn.dataset.imgQuality;
          imgQModal.classList.add('hidden');
          const cb = Step6State.pendingImageQualityCb;
          Step6State.pendingImageQualityCb = null;
          if (typeof cb === 'function') cb(q);
        });
      });
      document.getElementById('btn-cancel-img-quality')?.addEventListener('click', () => {
        Step6State.pendingImageQualityCb = null;
        imgQModal?.classList.add('hidden');
      });

      // --- 9. 配布／共有モーダルイベント ---
      const shareModal = document.getElementById('step6-share-modal');
      const closeShareModal = () => shareModal?.classList.add('hidden');
      document.getElementById('btn-close-share-modal')?.addEventListener('click', closeShareModal);
      document.getElementById('btn-cancel-share-modal')?.addEventListener('click', closeShareModal);
      shareModal?.addEventListener('click', (e) => { if (e.target === shareModal) closeShareModal(); });

      document.getElementById('btn-copy-share-link')?.addEventListener('click', () => {
        const val = document.getElementById('step6-share-link-input')?.value || '';
        const ok = copyTextToClipboardSafe(val);
        showSnackbar(ok ? '共有リンクをクリップボードにコピーしました' : '共有リンクをコピーできませんでした');
      });

      document.getElementById('btn-exec-share-distribute')?.addEventListener('click', () => {
        const checked = Array.from(document.querySelectorAll('#share-target-list input:checked')).map((el) => el.value);
        if (checked.length === 0) {
          showSnackbar('配布先または共有先を1つ以上選択してください');
          return;
        }
        const note = getActiveEditorNote();
        if (note) {
          note.isSharedLesson = true;
          note.cloudSynced = true;
          saveState();
          renderEditorTabBar();
        }
        closeShareModal();
        showSnackbar(
          Step6State.shareModalMode === 'distribute'
            ? `${checked.join('、')} へノートを配布しました`
            : `${checked.join('、')} とノートを共有しました`
        );
      });

      // --- 10. ノートの設定モーダルイベント ---
      const noteSetModal = document.getElementById('step6-note-settings-modal');
      const closeNoteSetModal = () => noteSetModal?.classList.add('hidden');
      document.getElementById('btn-close-note-settings')?.addEventListener('click', closeNoteSetModal);
      document.getElementById('btn-cancel-note-settings')?.addEventListener('click', closeNoteSetModal);
      noteSetModal?.addEventListener('click', (e) => { if (e.target === noteSetModal) closeNoteSetModal(); });

      document.getElementById('btn-save-note-settings')?.addEventListener('click', () => {
        const note = getActiveEditorNote();
        const newTitle = (document.getElementById('step6-note-title-field')?.value || '').trim();
        if (!newTitle) {
          showSnackbar('ノートタイトルを入力してください');
          return;
        }
        if (note) {
          note.title = newTitle;
          note.updatedAt = formatNowTimestamp(new Date()).updatedAt;
          saveState();
          renderEditorTabBar();
          renderEditorToolbar();
        }
        closeNoteSetModal();
        showSnackbar(`ノート設定を保存しました（「${newTitle}」）`);
      });

      // --- 11. 送る > PNG書き出し＆印刷モーダルイベント ---
      const sendModal = document.getElementById('step6-send-modal');
      document.getElementById('btn-close-send-modal')?.addEventListener('click', () => sendModal?.classList.add('hidden'));
      sendModal?.addEventListener('click', (e) => { if (e.target === sendModal) sendModal.classList.add('hidden'); });
      document.getElementById('btn-send-download-png')?.addEventListener('click', executeStep6CompositePngDownload);
      document.getElementById('btn-send-print-page')?.addEventListener('click', executeStep6PrintCurrentPage);

      // --- 12. 文字認識・翻訳パネルイベント ---
      const ocrModal = document.getElementById('step6-ocr-modal');
      document.getElementById('btn-close-ocr-modal')?.addEventListener('click', () => ocrModal?.classList.add('hidden'));
      ocrModal?.addEventListener('click', (e) => { if (e.target === ocrModal) ocrModal.classList.add('hidden'); });

      document.getElementById('btn-ocr-run-translate')?.addEventListener('click', () => {
        const src = document.getElementById('step6-ocr-source')?.value || '';
        const resEl = document.getElementById('step6-ocr-result');
        if (resEl) resEl.textContent = generateSimpleTranslationPreview(src);
      });
      document.getElementById('btn-ocr-copy-text')?.addEventListener('click', () => {
        const txt = document.getElementById('step6-ocr-source')?.value || '';
        const ok = copyTextToClipboardSafe(txt);
        showSnackbar(ok ? '認識テキストをコピーしました' : 'コピーできませんでした');
      });
      document.getElementById('btn-ocr-insert-box')?.addEventListener('click', () => {
        const translated = document.getElementById('step6-ocr-result')?.textContent || '';
        if (!translated.trim()) return;
        ocrModal?.classList.add('hidden');
        AppState.editorUi.activeTool = 'text';
        renderEditorToolbar();
        createTextBoxAt(64, 180, {
          width: 320,
          height: 110,
          content: translated,
          boxStyle: 'bordered',
          fontSize: 14,
        });
        showSnackbar('翻訳結果をテキストボックスとして挿入しました');
      });

      // --- 13. カスタマイズモーダルイベント ---
      const customModal = document.getElementById('step6-customize-modal');
      const closeCustomModal = () => customModal?.classList.add('hidden');
      document.getElementById('btn-close-customize-modal')?.addEventListener('click', closeCustomModal);
      document.getElementById('btn-done-customize-modal')?.addEventListener('click', closeCustomModal);
      customModal?.addEventListener('click', (e) => { if (e.target === customModal) closeCustomModal(); });

      document.querySelectorAll('#step6-theme-cards [data-custom-theme]').forEach((card) => {
        card.addEventListener('click', () => {
          applyThemeAndMode(card.dataset.customTheme, AppState.mode, true);
          syncStep6CustomizeModalUI();
          syncHomeModeToggleUI();
          showSnackbar(`テーマカラーを「${card.dataset.customTheme}」に切り替えました`, { duration: 1600 });
        });
      });

      document.querySelectorAll('#step6-mode-segment [data-custom-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          applyThemeAndMode(AppState.theme, btn.dataset.customMode, true);
          syncStep6CustomizeModalUI();
          syncHomeModeToggleUI();
          showSnackbar(btn.dataset.customMode === 'dark' ? 'ダークモードに切り替えました' : 'ライトモードに切り替えました', { duration: 1600 });
        });
      });

      document.getElementById('btn-custom-reset-pens')?.addEventListener('click', () => {
        AppState.penPresets = createDefaultPenPresets();
        AppState.editorUi.activePenPresetId = AppState.penPresets[0].id;
        saveState();
        renderStep4Subbar();
        showSnackbar('ペンプリセット（5種）を初期設定に戻しました');
      });

      // --- 14. ページジャンプモーダルイベント ---
      const jumpModal = document.getElementById('step6-jump-modal');
      const closeJumpModal = () => jumpModal?.classList.add('hidden');
      document.getElementById('btn-cancel-jump')?.addEventListener('click', closeJumpModal);
      jumpModal?.addEventListener('click', (e) => { if (e.target === jumpModal) closeJumpModal(); });

      const performJumpTo = (zeroIdx) => {
        const note = getActiveEditorNote();
        if (!note) return;
        const clamped = Math.max(0, Math.min(note.pages.length - 1, zeroIdx));
        AppState.editorUi.activePageIndex = clamped;
        saveState();
        closeJumpModal();
        renderEditorAll();
        showSnackbar(`ページ ${clamped + 1} へ移動しました`, { duration: 1600 });
      };
      document.getElementById('btn-jump-first')?.addEventListener('click', () => performJumpTo(0));
      document.getElementById('btn-jump-last')?.addEventListener('click', () => {
        const note = getActiveEditorNote();
        performJumpTo((note?.pages?.length || 1) - 1);
      });
      document.getElementById('btn-exec-jump')?.addEventListener('click', () => {
        const val = parseInt(document.getElementById('step6-jump-page-input')?.value || '1', 10) || 1;
        performJumpTo(val - 1);
      });

      // --- 15. ログアウト確認ダイアログイベント ---
      const logoutModal = document.getElementById('step6-logout-modal');
      document.getElementById('btn-cancel-logout')?.addEventListener('click', () => logoutModal?.classList.add('hidden'));
      logoutModal?.addEventListener('click', (e) => { if (e.target === logoutModal) logoutModal.classList.add('hidden'); });
      document.getElementById('btn-confirm-logout')?.addEventListener('click', () => {
        logoutModal?.classList.add('hidden');
        saveState();
        closeStep3NoteEditor();
        showSnackbar(`${AppState.user.displayName} さんをログアウトしました（再ログイン済みデモ状態）`);
      });

      // --- 16. AmiMoji ClassRoom について モーダルイベント ---
      const aboutModal = document.getElementById('step6-about-modal');
      document.getElementById('btn-close-about-modal')?.addEventListener('click', () => aboutModal?.classList.add('hidden'));
      aboutModal?.addEventListener('click', (e) => { if (e.target === aboutModal) aboutModal.classList.add('hidden'); });
      document.getElementById('btn-about-reset-all')?.addEventListener('click', () => {
        aboutModal?.classList.add('hidden');
        resetStateToDefault();
        closeStep3NoteEditor();
        renderHomeView();
        syncStep6AssistUi();
        showSnackbar('アプリの全データを初期状態にリセットしました');
      });

      // 初期同期
      syncStep6AssistUi();
    }

    /* =========================================================================
       7. Step 1 動作確認パネルの描画・イベント設定
          ※ Step 2 以降のビューが配置されると自動的にスキップされます。
       ========================================================================= */
    function renderStep1FoundationPreview() {
      const shell = document.getElementById('step1-foundation-shell');
      if (!shell) return;

      // Step 2 (HOME VIEW) または Step 3 (EDITOR VIEW) がすでに DOM に存在する場合は非表示
      const hasStep2Or3View = Boolean(
        document.getElementById('home-view') || document.getElementById('editor-view')
      );
      if (hasStep2Or3View) {
        shell.classList.add('hidden');
        return;
      }

      // ユーザーバッジ
      const userBadge = document.getElementById('step1-user-badge');
      if (userBadge) {
        userBadge.textContent = `${AppState.user.studentCode} ${AppState.user.displayName} ${AppState.user.romajiName}`;
      }

      // テーマドット状態同期
      document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.themePick === AppState.theme);
      });

      // モードセグメント同期
      document.querySelectorAll('[data-mode-pick]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.modePick === AppState.mode);
      });

      // スイッチ同期
      const demoSwitch = document.getElementById('step1-demo-switch');
      if (demoSwitch) {
        demoSwitch.checked = Boolean(AppState.systemOptions.showRecentTabs);
      }

      // コマンドボタン位置セグメント同期
      document.querySelectorAll('#step1-cmd-segment [data-pos]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.pos === AppState.systemOptions.commandButtonPosition);
      });

      // ペンプリセット5種のピル描画
      const penPill = document.getElementById('step1-pen-pill');
      if (penPill) {
        penPill.innerHTML = AppState.penPresets
          .map((preset) => {
            const isActive = preset.id === AppState.editorUi.activePenPresetId;
            return `
              <button
                type="button"
                data-step1-pen="${preset.id}"
                title="${preset.name}（太さ ${preset.width}px / 不透明度 ${Math.round(preset.opacity * 100)}%）"
                class="w-9 h-9 rounded-full flex items-center justify-center transition-transform hover:scale-105"
                style="
                  background-color: var(--md-surface-container-lowest);
                  border: 2px solid ${isActive ? 'var(--md-primary)' : 'var(--md-outline-variant)'};
                "
              >
                <span
                  style="
                    display:block;
                    width:20px;
                    height:${Math.min(Math.max(preset.width * 0.7, 2.5), 11)}px;
                    border-radius:999px;
                    background-color:${preset.color};
                    opacity:${preset.opacity};
                  "
                ></span>
              </button>
            `;
          })
          .join('');

        penPill.querySelectorAll('[data-step1-pen]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const id = btn.dataset.step1Pen;
            AppState.editorUi.activePenPresetId = id;
            const chosen = AppState.penPresets.find((p) => p.id === id);
            saveState();
            renderStep1FoundationPreview();
            if (chosen) showSnackbar(`ペンを選択: ${chosen.name}`);
          });
        });
      }

      // 状態サマリーカード
      const summaryEl = document.getElementById('step1-state-summary');
      if (summaryEl) {
        const myBoxCount = AppState.notes.filter((n) => n.folderId === 'mybox').length;
        const sharedCount = AppState.notes.filter((n) => n.isSharedLesson).length;
        summaryEl.innerHTML = `
          <div class="p-3 rounded-xl" style="background-color: var(--md-surface-container);">
            <div class="text-xl font-bold" style="color: var(--md-primary);">${AppState.notes.length}</div>
            <div class="text-xs" style="color: var(--md-on-surface-variant);">総ノート数</div>
          </div>
          <div class="p-3 rounded-xl" style="background-color: var(--md-surface-container);">
            <div class="text-xl font-bold" style="color: var(--md-primary);">${myBoxCount}</div>
            <div class="text-xs" style="color: var(--md-on-surface-variant);">マイボックス</div>
          </div>
          <div class="p-3 rounded-xl" style="background-color: var(--md-surface-container);">
            <div class="text-xl font-bold" style="color: var(--md-primary);">${sharedCount}</div>
            <div class="text-xs" style="color: var(--md-on-surface-variant);">共有授業ノート</div>
          </div>
        `;
      }

      // フォルダツリー描画
      const treeEl = document.getElementById('step1-folder-tree');
      if (treeEl) {
        const renderNodes = (nodes, depth = 0) =>
          nodes
            .map((node) => {
              const count = AppState.notes.filter((n) => n.folderId === node.id).length;
              const disabledStyle = node.disabled ? 'opacity: 0.45;' : '';
              const badge = count > 0
                ? `<span class="ml-auto text-xs px-2 py-0.5 rounded-full" style="background-color: var(--md-surface-container-highest); color: var(--md-on-surface-variant);">${count}</span>`
                : '';
              const childrenHtml = node.children?.length ? renderNodes(node.children, depth + 1) : '';
              return `
                <div class="flex items-center gap-2 py-1 px-2 rounded-lg" style="padding-left: ${depth * 18 + 8}px; ${disabledStyle}">
                  <span class="material-symbols-outlined" style="font-size: 18px; color: var(--md-on-surface-variant);">${node.icon}</span>
                  <span class="truncate">${node.name}</span>
                  ${node.disabled ? '<span class="text-[11px] ml-1">(アーカイブ)</span>' : ''}
                  ${badge}
                </div>
                ${childrenHtml}
              `;
            })
            .join('');
        treeEl.innerHTML = renderNodes(AppState.folders);
      }
    }

    /**
     * Step 1 プレビュー用のイベントバインド（1回のみ実行）
     */
    function bindStep1PreviewEvents() {
      const shell = document.getElementById('step1-foundation-shell');
      if (!shell || shell.dataset.bound === 'true') return;
      shell.dataset.bound = 'true';

      // テーマ切替
      document.querySelectorAll('[data-theme-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextTheme = btn.dataset.themePick;
          applyThemeAndMode(nextTheme, AppState.mode, true);
          renderStep1FoundationPreview();
          showSnackbar(`テーマを「${nextTheme}」に変更しました`);
        });
      });

      // ライト・ダーク切替
      document.querySelectorAll('[data-mode-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = btn.dataset.modePick;
          applyThemeAndMode(AppState.theme, nextMode, true);
          renderStep1FoundationPreview();
          showSnackbar(nextMode === 'dark' ? 'ダークモードに切り替えました' : 'ライトモードに切り替えました');
        });
      });

      // スイッチ連動
      const demoSwitch = document.getElementById('step1-demo-switch');
      if (demoSwitch) {
        demoSwitch.addEventListener('change', (e) => {
          AppState.systemOptions.showRecentTabs = e.target.checked;
          saveState();
          showSnackbar(`最近使ったノートのタブ: ${e.target.checked ? 'ON' : 'OFF'}`);
        });
      }

      // セグメントボタン連動
      document.querySelectorAll('#step1-cmd-segment [data-pos]').forEach((btn) => {
        btn.addEventListener('click', () => {
          AppState.systemOptions.commandButtonPosition = btn.dataset.pos;
          saveState();
          renderStep1FoundationPreview();
          showSnackbar(`コマンドボタン位置: ${btn.dataset.pos === 'left' ? '左' : '右'}`);
        });
      });

      // スナックバーテスト
      const snackBtn = document.getElementById('step1-btn-snack');
      if (snackBtn) {
        snackBtn.addEventListener('click', () => {
          showSnackbar('Material Design 3 スナックバー通知が正常に動作しています', {
            actionLabel: '閉じる',
          });
        });
      }

      // 初期データリセット
      const resetBtn = document.getElementById('step1-btn-reset');
      if (resetBtn) {
        resetBtn.addEventListener('click', () => {
          resetStateToDefault();
          renderStep1FoundationPreview();
          showSnackbar('AppState と localStorage を初期データにリセットしました');
        });
      }
    }

