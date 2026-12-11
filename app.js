    /* =========================================================================
       8. アプリケーション初期化エントリポイント
       ========================================================================= */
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

        // 4. Step 1 単体実行時のプレビューパネル表示＆イベント設定
        bindStep1PreviewEvents();
        renderStep1FoundationPreview();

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
