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
        showPositionMap: true,               // ポジションマップ ON/OFF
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

