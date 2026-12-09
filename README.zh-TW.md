# EDF Viewer

🌐 [English](README.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Italiano](README.it.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · **繁體中文** · [한국어](README.ko.md)

[![Deploy to GitHub Pages](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-1.100%2B-orange.svg)](https://www.rust-lang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-WASM-purple.svg)](https://webassembly.org/)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00.svg)](https://svelte.dev/)

一款基於 **Rust WebAssembly** 的超高效純用戶端 Web 應用程式，可在瀏覽器中直接開啟、檢視、濾波、分析與標註超長電生理記錄，完整支援主流科研與臨床資料格式：
- **EDF / EDF+ (`.edf`, `.rec`)**：全精度連續及非連續 European Data Format 記錄。
- **Neuralynx / Persyst (`*.ncs`)**：連續取樣 LFP、顱內 sEEG/ECoG 與微電極記錄（自動依時間戳記無縫串接 4 小時分段檔案，並自動匯入配套 `.lay` 註解）。
- **Persyst (`.lay` + `.dat`)**：臨床 EEG 版面中繼資料與多工原始二進位波形。
- **ADInstruments LabChart (`.adicht`)**：原生解碼 PowerLab 多通道壓縮檔案及內嵌 LabChart 註解（精確保留通道歸屬）。

數 GB 的長程記錄可如小檔案般瞬間開啟：透過 `File.slice()` 依需求直接從本機磁碟解碼資料區塊。**零資料上傳至遠端伺服器**，確保完全隱私與即時回應。

**線上應用程式**：[https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/)  
*(備用鏡像：[https://mgiugliano.github.io/EDFviewer/](https://mgiugliano.github.io/EDFviewer/))*  
📖 **完整操作手冊與技術架構指南**：[docs/MANUAL.md](docs/MANUAL.md)  
🎞️ **互動式功能展示與教學投影片（12 頁）**：[https://blog.giugliano.info/EDFviewer/tutorial/](https://blog.giugliano.info/EDFviewer/tutorial/)  
🎬 **即時互動示範影片（YouTube）**：[https://youtu.be/Bm8mZxzBAwA](https://youtu.be/Bm8mZxzBAwA)

---

## 視覺導覽

以下擷圖皆直接取自線上應用程式，使用實驗室範例記錄 `20201007a_HFO_CUT.edf`（$f_s = 4000\text{ Hz}$，6 通道）及 HFOapp 偵測報告 `20201007a_HFO_CUT.txt`：

| 多通道原始電生理波形檢視 | 時頻譜圖分割檢視（Viridis） |
| :---: | :---: |
| ![多通道波形](docs/images/main_view.png) | ![時頻譜圖](docs/images/spectrogram.png) |
| *6 通道連續記錄（`FCR`, `CA3D-R`, `CA3V-R`, `FCL`, `DGD-L`, `DGV-L`），含校準比例尺（$\pm\mu\text{V}$）與時間軸。* | *與 `FCR` 通道同步的互動式 STFT 時頻熱圖（0–500 Hz）。* |

| 線上零相位濾波（80–500 Hz 帶通 + 50 Hz 陷波） | 譜圖懸停十字游標與功率讀值 |
| :---: | :---: |
| ![濾波檢視](docs/images/filtered_view.png) | ![譜圖懸停檢視](docs/images/spectrogram_hover.png) |
| *採用 Gustafsson 邊界反射填補的即時 Butterworth 零相位濾波，消除邊緣暫態偽影。* | *高精度十字游標即時顯示時間戳記（$t = 27.84\text{ s}$）、頻率（$491.2\text{ Hz}$）與功率（$-18.4\text{ dB}$）。* |

| HFO 波形高亮與詳細提示 | 多偵測器交叉比對（`HFOapp` vs. `Clone`） |
| :---: | :---: |
| ![HFO 高亮](docs/images/hfo_trace_highlight.png) | ![多偵測器比對](docs/images/hfo_comparison.png) |
| *聚焦 `FCR` 通道的高頻漣波事件，顯示半透明高亮帶及頻率/Z 分數/週期數提示。* | *同一通道疊加兩組獨立偵測結果，直覺比對一致性與差異。* |

| 註解側邊欄與圖層管理 | HFO 定量分析與比對統計表 |
| :---: | :---: |
| ![註解側邊欄](docs/images/annotations.png) | ![HFO 彙總視窗](docs/images/hfo_summary_modal.png) |
| *獨立圖層顯示切換（`👁️`/`🚫`）、自訂色彩、事件計數與快速跳轉。* | *分通道統計表（Ripples、Fast Ripples、Spikes 次數及累積時長）與跨偵測器比對。* |

---

## 核心特色

- **延遲分塊資料引擎**：透過 `File.slice()` 與 LRU 快取（128 MB），開啟 5 GB 24 小時 EDF 僅需 **$< 1\text{ ms}$**，記憶體佔用低於 **95 MB**。
- **WebGL2 GPU 加速繪圖**：60 fps 流暢多通道渲染，支援線寬（`1.0–3.0 px`）與介面字型縮放（`100%–150%`）。
- **有界智慧快取**：以 SHA-256 內容指紋為鍵值的 IndexedDB 概覽快取（上限 50 MB / 10 檔案 / 7 天 TTL），可於 `?` 視窗手動清除，重新整理頁面時註解永遠保持乾淨初始狀態。
- **STFT 時頻譜圖**：單通道即時時頻分析（Hann 窗，0–500 Hz 或全奈奎斯特頻寬，FFT 256/512/1024）。
- **零相位數位濾波（`filtfilt`）**：Rust WASM 二階節（SOS）級聯 Butterworth 與 50/60 Hz 陷波濾波，與 `scipy.signal` 精度一致達 $10^{-15}$。
- **原生多格式支援與 EDF+ 片段匯出**：原生開啟 `.edf`, `.rec`, `.adicht`, 自動串接 `*.ncs`（+ `.lay` 註解）及 `.lay`+`.dat`。透過 **`✂️ Export EDF+`** 可將任意格式的選定時間區段匯出為標準 **EDF+C** 檔案（自動內嵌並平移 TAL 註解）。
- **本機同步影片-EEG 播放**：點擊 **`🎬 Video`**（或拖入 `.mp4`/`.webm`/`.mov`）開啟停靠或浮動（子母畫面）本機影片播放器，與紅色 EEG 播放頭雙向同步，支援逐格步進（`±1f`）、倍速（`0.25×`–`4×`）及一鍵時鐘對齊（**`⚓ Anchor Here`**）。
- **無阻塞標註與開放匯出**：支援 `1`–`9` 快捷鍵、`Shift+點擊/拖曳` 標註、**CSV (`⬇ CSV`)** 與 **Persyst (`⬇ .lay`)** 匯出及 HFOapp 報告整合。
- **完全隱私保護**：100% 本機瀏覽器運算與繪製，無任何遙測或檔案上傳。

---

## 數學公式

$$H(z) = g \prod_{k=1}^K \frac{b_{0k} + b_{1k} z^{-1} + b_{2k} z^{-2}}{1 + a_{1k} z^{-1} + a_{2k} z^{-2}}, \qquad \Omega = 2 f_s \tan\left(\frac{\pi f_c}{f_s}\right)$$

$$X(m, k) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}, \qquad P_{\text{dB}}(m, k) = 10 \log_{10} \left(\frac{|X(m, k)|^2}{(N/2)^2} + 10^{-12}\right)$$

---

## 鍵盤與滑鼠快捷鍵

| 快捷鍵 / 操作 | 功能說明 |
| :--- | :--- |
| `←` / `→` | 向前 / 向後翻頁 |
| `Shift + ← / →` | 向前 / 向後跳轉 10 頁 |
| `↑` / `↓` | 縮放所有可見通道振幅 |
| `+` / `-` 或滾輪 | 縮放時間視窗 |
| `1` – `9` | 選擇快速標註預設 |
| `Shift + 點擊 / 拖曳` | 在波形上新增點標記或區間標註 |
| `N` / `P` | 跳轉至下一則 / 上一則註解 |
| `A` / `S` / `G` | 註解側邊欄 / 時頻譜圖 / 跳轉時間戳記 |
| `Space` / `?` | 播放/暫停（EEG + 影片） / 快捷鍵與快取管理 |

---

## 本機開發設定

```bash
git clone https://github.com/mgiugliano/EDFviewer.git
cd EDFviewer/web && npm install
npm run build:wasm
npm run dev
```

執行測試：`cd core && cargo test` 與 `cd web && npm test`。

---

## 致謝與授權

**EDF & Electrophysiology Viewer v0.2**  
由 **M. Giugliano** 與 **O. Kryukova** 為 **G. Curia 實驗室**（UNIMORE，*2026 年 11 月*）開發。  
依 [MIT 授權條款](LICENSE) 開源釋出。
