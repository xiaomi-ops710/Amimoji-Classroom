# AmiMoji ClassRoom

Material Design 3（M3）ベースのタブレット／Web向けデジタルノート＆授業ワークスペースアプリ（PWA対応）です。

## 主な機能
- **手書き・図形描画（書く／消す／選ぶ）**: 二次ベジェ曲線による滑らかなペン・蛍光ペン、図形描画（直線・矢印・四角・楕円）、ストローク／範囲消しゴム、投げ縄・矩形選択＆一括移動・複製。
- **リッチテキスト・付箋・画像・音声メモ**: フォント／サイズ／太字／斜体／下線／縦書き対応テキストボックス、黄色い付箋、画像挿入＆8ハンドルリサイズ、音声メモ録音・再生。
- **3層レイヤー（ページ単位）**: 「背景・プリント」「先生板書」「自分のノート」の切り替え、表示/非表示、ロック保護、不透明度調整。
- **PDF読込＆マルチページPDF書出**: `pdf.js` によるPDFページの背景レイヤー展開、`jsPDF` による全ページPDF出力、高解像度PNG出力、印刷対応。
- **カメラ撮影挿入**: デバイスのカメラから直接撮影してノートへ挿入（または新規ノート化）。
- **マルチタッチ＆iPad最適化**: 2本指ピンチズーム・パン、描画中の誤タッチ即時キャンセル、Apple Pencil専用描画モード（パームリジェクション）、ダブルタップズーム、PWAホーム画面追加対応。
- **テーマ＆カスタマイズ**: Material Design 3 の4カラーテーマ（Crimson / Indigo / Teal / Violet）＋ライト／ダークモード対応、`localStorage` 自動保存。

## ファイル構成
```text
amimoji-classroom/
├── index.html                  # アプリケーション本体 HTML
├── manifest.webmanifest        # PWA マニフェスト
├── sw.js                       # Service Worker（オフラインキャッシュ）
├── .nojekyll                   # GitHub Pages 静的配信設定
├── css/
│   └── style.css               # Material Design 3 ＆ UI スタイル
├── js/
│   ├── state.js                # AppState 管理・localStorage 永続化
│   ├── home.js                 # ホーム画面（ボックス階層・ノート一覧・カレンダー）
│   ├── editor-core.js          # エディタ画面・用紙テンプレート・ページ一覧
│   ├── editor-draw.js          # 手書き描画・消しゴム・選択エンジン
│   ├── editor-objects.js       # テキスト・付箋・画像・音声メモ
│   ├── modals-assist.js        # システムオプション・アシストUI・各種モーダル
│   ├── features-layers-pdf-camera.js # 3層レイヤー・PDF入出力・カメラ撮影
│   ├── features-multitouch-ipad.js   # マルチタッチ・iPad最適化・ホーム＋メニュー
│   ├── features-perf-ui.js     # GPUズーム・高速化・実機レイアウト最適化
│   └── app.js                  # 初期化エントリポイント・SW登録
└── icons/
    ├── icon.svg                # マスター SVG アイコン
    ├── icon-192.png            # PWA アイコン (192x192)
    ├── icon-512.png            # PWA アイコン (512x512)
    └── apple-touch-icon.png    # iOS / iPadOS ホーム画面アイコン (180x180)
```

## GitHub Pages での公開方法
1. このフォルダ内の全ファイルを GitHub リポジトリへプッシュします。
2. リポジトリの **Settings → Pages** で公開ブランチ（例: `main` / `/ (root)`）を選択して保存します。
3. 公開された HTTPS URL を iPad Safari 等で開き、「共有 → ホーム画面に追加」から PWA として利用できます。
