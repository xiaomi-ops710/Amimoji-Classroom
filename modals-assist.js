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
          ctx.drawImage(el, imgObj.x || 40, imgObj.y || 40, imgObj.width || 200, imgObj.height || 150);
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
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(tx, ty, tw, th);
          ctx.strokeStyle = '#49454F';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(tx, ty, tw, th);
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
        renderHomeView();
      }
      // ホバーセレクターOFF時はインジケーターを隠す
      if (!AppState.systemOptions.hoverSelector) {
        document.getElementById('step6-hover-indicator')?.classList.add('hidden');
      }
    }

    function closeStep6SystemOptionsModal(commitChanges) {
      const modal = document.getElementById('step6-system-options-modal');
      if (!modal) return;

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
      modal.classList.add('hidden');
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
          ctx.drawImage(el, imgObj.x || 40, imgObj.y || 40, imgObj.width || 200, imgObj.height || 150);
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
        const scale = AppState.systemOptions.exportHighResolutionImage ? 2.0 : 1.5;
        const canvas = await renderCompositePageToCanvas(page, scale);
        const printImg = document.getElementById('step6-print-img');
        const printSheet = document.getElementById('step6-print-sheet');
        if (printImg && printSheet) {
          printImg.src = canvas.toDataURL('image/png');
          printSheet.classList.remove('hidden');
          hideStep6WaitOverlay();
          setTimeout(() => {
            window.print();
            printSheet.classList.add('hidden');
          }, 120);
        } else {
          hideStep6WaitOverlay();
        }
      } catch (err) {
        console.error('[Step 6 Print Error]', err);
        hideStep6WaitOverlay();
        showSnackbar('印刷準備に失敗しました');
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

      // --- 6. 長押し判定（ペン／消しゴムモードで650ms静止長押しするとクイック切替通知） ---
      const vp = document.getElementById('editor-viewport');
      if (vp) {
        vp.addEventListener('pointerdown', (e) => {
          clearTimeout(Step6State.longPressTimer);
          if (!AppState.systemOptions.longPressDetection) return;
          const tool = AppState.editorUi.activeTool;
          if (tool !== 'pen' && tool !== 'eraser') return;
          Step6State.longPressStartPt = { x: e.clientX, y: e.clientY };
          Step6State.longPressTimer = setTimeout(() => {
            if (tool === 'pen') {
              Step4State.openPopover = 'pen-settings';
              renderStep4Subbar();
              showSnackbar('長押し判定：ペン設定を開きました', { duration: 1600 });
            } else if (tool === 'eraser') {
              AppState.editorUi.eraserMode = AppState.editorUi.eraserMode === 'stroke' ? 'point' : 'stroke';
              saveState();
              renderStep4Subbar();
              showSnackbar(`長押し判定：${AppState.editorUi.eraserMode === 'stroke' ? 'ストローク消しゴム' : '範囲消しゴム'}へ切替`, { duration: 1600 });
            }
          }, 680);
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

