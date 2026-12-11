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

      host.innerHTML = `
        <div class="m3-pill pointer-events-auto px-2 py-1.5 gap-1.5 flex-wrap justify-center" role="toolbar" aria-label="消しゴム設定">
          <button type="button"
                  class="step4-pill-chip ${mode === 'stroke' ? 'is-active' : ''}"
                  data-step4-eraser-mode="stroke"
                  title="なぞったストロークを1本丸ごと消去">
            <span class="material-symbols-outlined" style="font-size: 18px;">ink_eraser</span>
            <span>ストローク消しゴム</span>
          </button>

          <button type="button"
                  class="step4-pill-chip ${mode === 'point' ? 'is-active' : ''}"
                  data-step4-eraser-mode="point"
                  title="太めの範囲判定でなぞった部分を消去">
            <span class="material-symbols-outlined" style="font-size: 18px;">blur_circular</span>
            <span>範囲消しゴム</span>
          </button>

          <span class="w-px h-5 mx-0.5" style="background-color: var(--md-outline-variant);"></span>

          <button type="button"
                  id="btn-step4-clear-all-strokes"
                  class="step4-pill-chip is-danger"
                  title="このページの手書きをすべて消去（確認付き・Undo対応）">
            <span class="material-symbols-outlined" style="font-size: 18px;">delete_sweep</span>
            <span>このページの手書きを全消去</span>
          </button>
        </div>
      `;

      host.querySelectorAll('[data-step4-eraser-mode]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          AppState.editorUi.eraserMode = btn.dataset.step4EraserMode;
          saveState();
          renderStep4Subbar();
        });
      });

      host.querySelector('#btn-step4-clear-all-strokes')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const page = getActiveEditorPage();
        if (!page || !page.strokes || page.strokes.length === 0) {
          showSnackbar('このページに消去する手書きはありません', { duration: 1800 });
          return;
        }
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
          ctx.fillStyle = 'rgba(25, 118, 210, 0.10)';
          ctx.strokeStyle = '#1976D2';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([5, 4]);
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 1; i < pts.length; i++) {
            ctx.lineTo(pts[i].x, pts[i].y);
          }
          ctx.closePath();
          ctx.fill();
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
          ctx.fillStyle = 'rgba(25, 118, 210, 0.10)';
          ctx.strokeStyle = '#1976D2';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([6, 4]);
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
          shapeType: Step4State.shapeMode || 'freehand',
          points: [{ x: pt.x, y: pt.y, p: e.pressure || 0.5 }],
        };
        try { vp.setPointerCapture(e.pointerId); } catch (_) {}
        renderStep4Overlay();
      } else if (tool === 'eraser') {
        const page = getActiveEditorPage();
        Step4State.isErasing = true;
        Step4State.activePointerId = e.pointerId;
        Step4State.eraserPreSnapshot = page ? deepClone(page) : null;
        Step4State.eraserDidErase = false;
        Step4State.eraserCursor = { x: pt.x, y: pt.y };
        try { vp.setPointerCapture(e.pointerId); } catch (_) {}
        applyEraserAtPoint(pt);
        renderStep4Overlay();
      } else if (tool === 'select') {
        Step4State.activePointerId = e.pointerId;
        try { vp.setPointerCapture(e.pointerId); } catch (_) {}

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

