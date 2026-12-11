    // === SLOT: STEP 5 ===

    /* =========================================================================
       Step 5: 文字モード（リッチテキスト編集）・画像リサイズ・付箋・音声メモ
       ========================================================================= */

    /** フォント名 → CSS font-family マッピング */
    const STEP5_FONT_MAP = {
      'UDデジタル教科書体 ProN': '"UD Digi Kyokasho N-R", "UD デジタル 教科書体 N-R", "BIZ UDPGothic", "Noto Sans JP", sans-serif',
      'ゴシック': '"Noto Sans JP", "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif',
      '明朝': '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif',
      '丸ゴシック': '"Hiragino Maru Gothic ProN", "Rounded Mplus 1c", "Noto Sans JP", sans-serif',
      '等幅': 'ui-monospace, "SFMono-Regular", "BIZ UDGothic", Menlo, monospace',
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

      layer.style.width = `${baseW}px`;
      layer.style.height = `${baseH}px`;
      layer.style.transform = `scale(${zoom})`;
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
          frame.style.left = `${imgObj.x || 40}px`;
          frame.style.top = `${imgObj.y || 40}px`;
          frame.style.width = `${imgObj.width || 200}px`;
          frame.style.height = `${imgObj.height || 150}px`;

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

      // 2. テキストボックス（文字モード時はクリック選択＋赤い破線枠＋8つの白い丸ハンドル＋ライブ編集）
      if (tool === 'text') {
        (page.texts || []).forEach((t) => {
          const isSelected = Step5State.selectedTextId === t.id;
          const box = document.createElement('div');
          box.className = `step5-textbox ${isSelected ? 'is-selected' : ''}`;
          box.dataset.step5Textbox = t.id;

          if (!isSelected) {
            // 非選択テキストはクリックで選択・編集に入るための透明ヒット領域
            box.style.left = `${t.x || 40}px`;
            box.style.top = `${t.y || 40}px`;
            box.style.width = `${t.width || 220}px`;
            box.style.height = `${t.height || 80}px`;
            box.style.cursor = 'text';
            box.addEventListener('pointerdown', (e) => {
              e.stopPropagation();
              Step5State.selectedTextId = t.id;
              Step5State.selectedImageId = null;
              Step5State.openPopover = null;
              renderEditorCanvas();
              renderStep5Toolbars();
              focusSelectedTextEditor(true);
            });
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
      }

      // 3. 音声メモチップ（全モードで再生・操作可能）
      (page.audios || []).forEach((audioObj) => {
        const isPlaying = Step5State.playingAudioId === audioObj.id;
        const chip = document.createElement('div');
        chip.className = 'step5-audio-chip';
        chip.dataset.step5AudioId = audioObj.id;
        chip.style.left = `${audioObj.x || 48}px`;
        chip.style.top = `${audioObj.y || 48}px`;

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
    }

    /**
     * テキストボックス DOM に最新の位置・サイズ・書式スタイルを適用
     */
    function applyDomStylesToTextBox(boxEl, editorEl, t) {
      const boxStyle = getNormalizedBoxStyle(t);
      boxEl.classList.remove('box-transparent', 'box-bordered', 'box-sticky');
      boxEl.classList.add(`box-${boxStyle}`);

      boxEl.style.left = `${t.x || 40}px`;
      boxEl.style.top = `${t.y || 40}px`;
      boxEl.style.width = `${t.width || 220}px`;
      boxEl.style.height = `${t.height || 84}px`;

      editorEl.style.fontFamily = resolveStep5FontFamily(t.fontFamily);
      editorEl.style.fontSize = `${Math.max(8, Number(t.fontSize) || 16)}px`;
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
          boxEl.style.left = `${t.x}px`;
          boxEl.style.top = `${t.y}px`;
          boxEl.style.width = `${t.width}px`;
          boxEl.style.height = `${t.height}px`;
        }
      } else if (op.kind === 'audio') {
        const chipEl = document.querySelector(`[data-step5-audio-id="${t.id}"]`);
        if (chipEl) {
          chipEl.style.left = `${t.x}px`;
          chipEl.style.top = `${t.y}px`;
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

