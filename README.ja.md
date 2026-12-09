# EDF Viewer

🌐 [English](README.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Italiano](README.it.md) · **日本語** · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md)

[![Deploy to GitHub Pages](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-1.100%2B-orange.svg)](https://www.rust-lang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-WASM-purple.svg)](https://webassembly.org/)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00.svg)](https://svelte.dev/)

**Rust WebAssembly** 上で完全にクライアントサイド動作する超高速 Web アプリケーションです。主要な研究・臨床フォーマットの長時間電気生理学データをブラウザ上で直接開き、表示・フィルタリング・解析・アノテーションできます：
- **EDF / EDF+ (`.edf`, `.rec`)**: European Data Format の連続・不連続記録をフル精度でサポート。
- **Neuralynx / Persyst (`*.ncs`)**: 連続サンプリングの LFP・頭蓋内 sEEG/ECoG・微小電極記録（4時間分割ファイルの自動時系列結合および `.lay` コメント自動インポート対応）。
- **Persyst (`.lay` + `.dat`)**: 臨床 EEG レイアウト定義と生バイナリ波形のペア。
- **ADInstruments LabChart (`.adicht`)**: PowerLab マルチチャネル圧縮ファイルおよび埋め込みコメントのネイティブデコード（チャネル別コメント対応）。

数 GB の長時間記録も `File.slice()` によるオンデマンド読み込みで瞬時に開きます。**リモートサーバーへのデータ送信は一切行われず**、完全なプライバシーと高速レスポンスを実現します。

**ライブアプリ**: [https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/)  
*(ミラー: [https://mgiugliano.github.io/EDFviewer/](https://mgiugliano.github.io/EDFviewer/))*  
📖 **詳細マニュアル・技術ガイド**: [docs/MANUAL.md](docs/MANUAL.md)  
🎞️ **インタラクティブ機能紹介・チュートリアル（全12スライド）**: [https://blog.giugliano.info/EDFviewer/tutorial/](https://blog.giugliano.info/EDFviewer/tutorial/)  
🎬 **ライブ操作デモ動画（YouTube）**: [https://youtu.be/Bm8mZxzBAwA](https://youtu.be/Bm8mZxzBAwA)

---

## ビジュアルツアー

以下のスクリーンショットは実験室サンプル記録 `20201007a_HFO_CUT.edf`（$f_s = 4000\text{ Hz}$、6チャネル）および HFOapp 検出レポート `20201007a_HFO_CUT.txt` で撮影したものです：

| マルチチャネル電気生理波形表示 | 時間-周波数スペクトログラム（Viridis） |
| :---: | :---: |
| ![マルチチャネル波形](docs/images/main_view.png) | ![スペクトログラム](docs/images/spectrogram.png) |
| *6チャネル連続記録（`FCR`, `CA3D-R`, `CA3V-R`, `FCL`, `DGD-L`, `DGV-L`）と較正スケールバー（$\pm\mu\text{V}$）。* | *チャネル `FCR` と同期したインタラクティブ STFT ヒートマップ（0–500 Hz）。* |

| オンラインゼロ位相フィルタ（80–500 Hz + 50 Hz ノッチ） | ホバーカーソル＆パワー読み取り |
| :---: | :---: |
| ![フィルタ後波形](docs/images/filtered_view.png) | ![スペクトログラムホバー](docs/images/spectrogram_hover.png) |
| *Gustafsson 境界パディングを用いたリアルタイム Butterworth ゼロ位相フィルタリング。* | *正確な時刻（$t = 27.84\text{ s}$）、周波数（$491.2\text{ Hz}$）、パワー（$-18.4\text{ dB}$）をリアルタイム表示。* |

| HFO ハイライト＆詳細ツールチップ | マルチ検出器比較（`HFOapp` vs. `Clone`） |
| :---: | :---: |
| ![HFO ハイライト](docs/images/hfo_trace_highlight.png) | ![マルチ検出器比較](docs/images/hfo_comparison.png) |
| *`FCR` チャネルのリップル波形に半透明バンドと周波数・Zスコア・サイクル数を表示。* | *2つの独立した検出器結果を同一チャネルに重ねて一致・不一致を比較。* |

| アノテーションサイドバー＆レイヤー管理 | HFO 定量解析サマリー |
| :---: | :---: |
| ![アノテーションサイドバー](docs/images/annotations.png) | ![HFO サマリーモーダル](docs/images/hfo_summary_modal.png) |
| *レイヤー別の表示切替（`👁️`/`🚫`）、色設定、件数表示、ジャンプ移動。* | *チャネル別の Ripple / Fast Ripple / Spike 件数と累積持続時間の比較表。* |

---

## 主な特徴

- **遅延チャンク読み込みエンジン**: `File.slice()` と LRU キャッシュ（128 MB）により、5 GB・24時間の EDF ファイルを **$< 1\text{ ms}$** でオープン（メモリ消費 95 MB 未満）。
- **GPU 高速化 WebGL2 描画**: 60 fps の滑らかなマルチチャネル表示、線幅（`1.0–3.0 px`）・GUI フォント倍率（`100%–150%`）調整対応。
- **制限付きスマートキャッシュ**: SHA-256 コンテンツ指紋に基づく IndexedDB 概要キャッシュ（最大 50 MB / 10 ファイル / 7日 TTL）。`?` モーダルから手動クリア可能、リロード時はアノテーションを常にクリーン状態で開始。
- **STFT スペクトログラム**: 単一チャネルのリアルタイム時間-周波数解析（Hann 窓、0–500 Hz / 全ナイキスト、FFT 256/512/1024）。
- **ゼロ位相デジタルフィルタ（`filtfilt`）**: Rust WASM の二次縦続セクション（SOS）による Butterworth（HP/LP/BP）および 50/60 Hz ノッチフィルタ（`scipy.signal` と $10^{-15}$ 精度で一致）。
- **マルチフォーマット対応＆EDF+ クリップ書き出し**: `.edf`, `.rec`, `.adicht`, 自動結合 `*.ncs`（+ `.lay` コメント）, `.lay`+`.dat` に対応。任意の区間を **`✂️ Export EDF+`** で TAL アノテーション埋め込み済み **EDF+C** ファイルとして書き出し可能。
- **同期ローカル Video-EEG 再生**: **`🎬 Video`**（または `.mp4`/`.webm`/`.mov` のドラッグ＆ドロップ）でドック／フローティング（PiP）動画プレーヤーを開き、赤い EEG 再生ヘッドと双方向同期。コマ送り（`±1f`）、速度変更（`0.25×`–`4×`）、ワンクリック時刻合わせ（**`⚓ Anchor Here`**）に対応。
- **アノテーション＆外部出力**: `1`–`9` プリセット、`Shift+クリック/ドラッグ`、**CSV (`⬇ CSV`)** および **Persyst (`⬇ .lay`)** 出力、HFOapp 連携。
- **完全プライバシー**: すべての処理・描画をブラウザ内で完結し、外部送信は一切ありません。

---

## 数学的定式化

$$H(z) = g \prod_{k=1}^K \frac{b_{0k} + b_{1k} z^{-1} + b_{2k} z^{-2}}{1 + a_{1k} z^{-1} + a_{2k} z^{-2}}, \qquad \Omega = 2 f_s \tan\left(\frac{\pi f_c}{f_s}\right)$$

$$X(m, k) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}, \qquad P_{\text{dB}}(m, k) = 10 \log_{10} \left(\frac{|X(m, k)|^2}{(N/2)^2} + 10^{-12}\right)$$

---

## キーボード＆マウスショートカット

| キー / 操作 | 機能 |
| :--- | :--- |
| `←` / `→` | 1ページ戻る / 進む |
| `Shift + ← / →` | 10ページ戻る / 進む |
| `↑` / `↓` | 全表示チャネルの振幅スケール調整 |
| `+` / `-` またはホイール | 時間幅のズームイン / アウト |
| `1` – `9` | アノテーションプリセット選択 |
| `Shift + クリック / ドラッグ` | ポイントまたは区間アノテーション作成 |
| `N` / `P` | 次 / 前のアノテーションへジャンプ |
| `A` / `S` / `G` | コメント欄 / スペクトログラム / 時刻ジャンプ |
| `Space` / `?` | 再生・一時停止（EEG + 動画） / ヘルプ＆キャッシュ |

---

## ローカル開発環境

```bash
git clone https://github.com/mgiugliano/EDFviewer.git
cd EDFviewer/web && npm install
npm run build:wasm
npm run dev
```

テスト実行：`cd core && cargo test` および `cd web && npm test`。

---

## クレジット＆ライセンス

**EDF & Electrophysiology Viewer v0.2**  
**M. Giugliano**・**O. Kryukova** 開発（**G. Curia 研究室**、UNIMORE、*2026年11月*）。  
[MIT ライセンス](LICENSE) の下で公開されています。
