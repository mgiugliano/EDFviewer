# EDF Viewer

🌐 [English](README.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Italiano](README.it.md) · [日本語](README.ja.md) · **简体中文** · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md)

[![Deploy to GitHub Pages](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-1.100%2B-orange.svg)](https://www.rust-lang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-WASM-purple.svg)](https://webassembly.org/)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00.svg)](https://svelte.dev/)

一款基于 **Rust WebAssembly** 的超高效纯客户端 Web 应用，可在浏览器中直接打开、浏览、滤波、分析和标注超长电生理记录，全面支持主流科研与临床数据格式：
- **EDF / EDF+ (`.edf`, `.rec`)**：全精度连续及非连续 European Data Format 记录。
- **Neuralynx / Persyst (`*.ncs`)**：连续采样 LFP、颅内 sEEG/ECoG 与微电极记录（自动按时间戳无缝拼接 4 小时分段文件，并自动导入配套 `.lay` 注释）。
- **Persyst (`.lay` + `.dat`)**：临床 EEG 布局元数据与多路复用原始二进制波形。
- **ADInstruments LabChart (`.adicht`)**：原生解码 PowerLab 多通道压缩文件及内嵌 LabChart 注释（精确保留通道归属）。

数 GB 的长程记录可如小文件般瞬时打开：通过 `File.slice()` 按需从本地磁盘直接解码数据块。**零数据上传至远程服务器**，确保绝对隐私与即时响应。

**在线应用**：[https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/)  
*(备用镜像：[https://mgiugliano.github.io/EDFviewer/](https://mgiugliano.github.io/EDFviewer/))*  
📖 **完整用户手册与技术架构指南**：[docs/MANUAL.md](docs/MANUAL.md)  
🎞️ **交互式功能展示与教程幻灯片（12 页）**：[https://blog.giugliano.info/EDFviewer/tutorial/](https://blog.giugliano.info/EDFviewer/tutorial/)  
🎬 **实时交互演示视频（YouTube）**：[https://youtu.be/Bm8mZxzBAwA](https://youtu.be/Bm8mZxzBAwA)

---

## 界面导览

以下截图均直接截取自在线应用，使用实验室示例记录 `20201007a_HFO_CUT.edf`（$f_s = 4000\text{ Hz}$，6 通道）及 HFOapp 检测报告 `20201007a_HFO_CUT.txt`：

| 多通道原始电生理波形视图 | 时频谱图分屏视图（Viridis） |
| :---: | :---: |
| ![多通道波形](docs/images/main_view.png) | ![时频谱图](docs/images/spectrogram.png) |
| *6 通道连续记录（`FCR`, `CA3D-R`, `CA3V-R`, `FCL`, `DGD-L`, `DGV-L`），带校准比例尺（$\pm\mu\text{V}$）与时间标尺。* | *与 `FCR` 通道同步的交互式 STFT 时频热图（0–500 Hz）。* |

| 在线零相位滤波（80–500 Hz 带通 + 50 Hz 陷波） | 谱图悬停十字准星与功率读数 |
| :---: | :---: |
| ![滤波视图](docs/images/filtered_view.png) | ![谱图悬停检测](docs/images/spectrogram_hover.png) |
| *采用 Gustafsson 边界反射延拓的实时 Butterworth 零相位滤波，消除边缘瞬态伪迹。* | *高精度十字准星实时读取时间戳（$t = 27.84\text{ s}$）、频率（$491.2\text{ Hz}$）与功率（$-18.4\text{ dB}$）。* |

| HFO 波形高亮与详细提示框 | 多检测器交叉对比（`HFOapp` vs. `Clone`） |
| :---: | :---: |
| ![HFO 高亮](docs/images/hfo_trace_highlight.png) | ![多检测器对比](docs/images/hfo_comparison.png) |
| *聚焦 `FCR` 通道的高频涟波事件，显示半透明高亮带及频率/Z 分数/周期数提示。* | *同一通道叠加两组独立检测结果，直观比对一致性与差异。* |

| 注释侧边栏与图层管理 | HFO 定量分析与对比统计表 |
| :---: | :---: |
| ![注释侧边栏](docs/images/annotations.png) | ![HFO 汇总弹窗](docs/images/hfo_summary_modal.png) |
| *独立图层显隐切换（`👁️`/`🚫`）、自定义颜色、事件计数与快速跳转。* | *分通道统计表（Ripples、Fast Ripples、Spikes 数量及累计时长）与跨检测器对比。* |

---

## 核心特性

- **按需分块数据引擎**：基于 `File.slice()` 与 LRU 缓存（128 MB），打开 5 GB 24 小时 EDF 仅需 **$< 1\text{ ms}$**，内存占用低于 **95 MB**。
- **WebGL2 GPU 加速渲染**：60 fps 流畅多通道绘制，支持线宽（`1.0–3.0 px`）与界面字号缩放（`100%–150%`）。
- **有界智能缓存**：基于 SHA-256 内容指纹的 IndexedDB 概览缓存（上限 50 MB / 10 文件 / 7 天 TTL），可在 `?` 弹窗手动清理，每次刷新页面均以干净的注释状态启动。
- **STFT 时频谱图**：单通道即时时频分析（Hann 窗，0–500 Hz 或全奈奎斯特频段，FFT 256/512/1024）。
- **零相位数字滤波（`filtfilt`）**：Rust WASM 二阶节（SOS）级联 Butterworth（高通/低通/带通）与 50/60 Hz 陷波滤波，与 `scipy.signal` 精度一致达 $10^{-15}$。
- **原生多格式支持与 EDF+ 片段导出**：原生打开 `.edf`, `.rec`, `.adicht`, 自动拼接 `*.ncs`（+ `.lay` 注释）及 `.lay`+`.dat`。通过 **`✂️ Export EDF+`** 可将任意格式的指定时间片段导出为标准 **EDF+C** 文件（自动内嵌并平移 TAL 注释）。
- **本地同步视频-EEG 播放**：点击 **`🎬 Video`**（或拖入 `.mp4`/`.webm`/`.mov`）打开停靠或浮动（画中画）本地视频播放器，与红色 EEG 播放头双向同步，支持逐帧步进（`±1f`）、倍速（`0.25×`–`4×`）及一键时钟对齐（**`⚓ Anchor Here`**）。
- **无阻塞标注与开放导出**：支持 `1`–`9` 快捷键、`Shift+点击/拖拽` 标注、**CSV (`⬇ CSV`)** 与 **Persyst (`⬇ .lay`)** 导出及 HFOapp 报告集成。
- **完全隐私保护**：100% 本地浏览器计算与渲染，无任何遥测或文件上传。

---

## 数学公式

$$H(z) = g \prod_{k=1}^K \frac{b_{0k} + b_{1k} z^{-1} + b_{2k} z^{-2}}{1 + a_{1k} z^{-1} + a_{2k} z^{-2}}, \qquad \Omega = 2 f_s \tan\left(\frac{\pi f_c}{f_s}\right)$$

$$X(m, k) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}, \qquad P_{\text{dB}}(m, k) = 10 \log_{10} \left(\frac{|X(m, k)|^2}{(N/2)^2} + 10^{-12}\right)$$

---

## 键盘与鼠标快捷键

| 快捷键 / 操作 | 功能说明 |
| :--- | :--- |
| `←` / `→` | 向前 / 向后翻页 |
| `Shift + ← / →` | 向前 / 向后跳转 10 页 |
| `↑` / `↓` | 缩放所有可见通道幅值 |
| `+` / `-` 或滚轮 | 缩放时间窗口 |
| `1` – `9` | 选择快速标注预设 |
| `Shift + 点击 / 拖拽` | 在波形上添加点标记或区间标注 |
| `N` / `P` | 跳转至下一条 / 上一条注释 |
| `A` / `S` / `G` | 注释侧边栏 / 时频谱图 / 跳转时间戳 |
| `Space` / `?` | 播放/暂停（EEG + 视频） / 快捷键与缓存管理 |

---

## 本地开发指南

```bash
git clone https://github.com/mgiugliano/EDFviewer.git
cd EDFviewer/web && npm install
npm run build:wasm
npm run dev
```

运行测试：`cd core && cargo test` 与 `cd web && npm test`。

---

## 致谢与许可证

**EDF & Electrophysiology Viewer v0.2**  
由 **M. Giugliano** 与 **O. Kryukova** 为 **G. Curia 实验室**（UNIMORE，*2026 年 11 月*）开发。  
采用 [MIT 许可证](LICENSE) 开源发布。
