# EDF Viewer

🌐 **English** · [Français](README.fr.md) · [Deutsch](README.de.md) · [Italiano](README.it.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md)

[![Deploy to GitHub Pages](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-1.100%2B-orange.svg)](https://www.rust-lang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-WASM-purple.svg)](https://webassembly.org/)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00.svg)](https://svelte.dev/)

An ultra-efficient, client-side web application running **Rust WebAssembly** to open, visualize, filter, analyze, and annotate very long electrophysiology recordings across major research and clinical data formats:
- **EDF / EDF+ (`.edf`, `.rec`)**: European Data Format full precision continuous and discontinuous records.
- **Neuralynx / Persyst (`*.ncs`)**: Continuously sampled single- and multi-channel LFP, intracranial sEEG/ECoG, and microelectrode recordings.
- **Persyst (`.lay` + `.dat`)**: Multi-channel clinical EEG layouts paired with raw multiplexed binary waveform data.
- **ADInstruments LabChart (`.adicht`)**: Multi-channel PowerLab physiology and electrophysiology recordings.

Multi-gigabyte recordings load seamlessly as if they were tiny files: data chunks are decoded strictly on demand directly from the local disk using `File.slice()`. **Zero data is uploaded to remote servers**, ensuring complete privacy and instantaneous responsiveness.

**Live Application**: [https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/)  
*(Alternative mirror: [https://mgiugliano.github.io/EDFviewer/](https://mgiugliano.github.io/EDFviewer/))*  
📖 **Comprehensive Operator Manual & Technical Guide**: [docs/MANUAL.md](docs/MANUAL.md)  
🎞️ **Interactive Feature Showcase & Tutorial Slide Deck**: [https://blog.giugliano.info/EDFviewer/tutorial/](https://blog.giugliano.info/EDFviewer/tutorial/) *(12 live slides with high-DPI screenshots & toggleable voiceover script)*  
🎬 **Live Interactive Video Demo (YouTube)**: [https://youtu.be/Bm8mZxzBAwA](https://youtu.be/Bm8mZxzBAwA)

---

## Visual Tour

All screenshots below were captured directly from the live application using the laboratory sample recording `20201007a_HFO_CUT.edf` ($f_s = 4000\text{ Hz}$, 6 channels) and its HFOapp detection report `20201007a_HFO_CUT.txt`:

| Multi-Channel Raw Electrophysiology View | Split Time-Frequency Spectrogram (Viridis) |
| :---: | :---: |
| ![Multi-Channel Live Traces](docs/images/main_view.png) | ![Spectrogram View](docs/images/spectrogram.png) |
| *6-channel continuous recording (`FCR`, `CA3D-R`, `CA3V-R`, `FCL`, `DGD-L`, `DGV-L`) with calibrated vertical scale bars ($\pm\mu\text{V}$), channel derivations, zero-lines, and time ruler.* | *Interactive STFT time-frequency heatmap synchronized with channel `FCR`, displaying localized spectral power across 0–500 Hz.* |

| Online Zero-Phase Filtering (80–500 Hz Bandpass + 50 Hz Notch) | Spectrogram Hover Cursor & Power Readout |
| :---: | :---: |
| ![Filtered Electrophysiology View](docs/images/filtered_view.png) | ![Spectrogram Hover Inspection](docs/images/spectrogram_hover.png) |
| *Real-time causal & anti-causal Butterworth filtering on channel `FCR` with reflected Gustafsson boundary padding to eliminate edge transients.* | *High-precision crosshair cursor reporting exact timestamp ($t = 27.84\text{ s}$), oscillation frequency ($491.2\text{ Hz}$), and calibrated power ($-18.4\text{ dB}$).* |

| HFO Trace Highlights with Rich Tooltip | Multi-Detector Cross-Comparison (`HFOapp` vs. `Clone`) |
| :---: | :---: |
| ![HFO Trace Highlights](docs/images/hfo_trace_highlight.png) | ![Multi-Detector Comparison](docs/images/hfo_comparison.png) |
| *Zoomed trace view centered on a high-frequency ripple event on channel `FCR` with translucent highlight band, upper badge, and frequency/Z-score/cycles tooltip.* | *Two independent detector runs overlaid on the same channel trace (`HFOapp Reference` in Blue vs. `Detector Clone` in Magenta) to inspect agreement and discrepancies.* |

| Annotations Sidebar & Layer Management | Quantitative HFO Analysis & Cross-Detector Report |
| :---: | :---: |
| ![Annotations Sidebar](docs/images/annotations.png) | ![HFO Summary Modal](docs/images/hfo_summary_modal.png) |
| *Layer list with individual visibility toggles (`👁️`/`🚫`), custom color swatches, event counts, type chips (All: 280, ripple: 279, fastripple: 1), and jump navigation.* | *Channel-by-channel quantitative breakdown table (Ripples, Fast Ripples, Spikes, and cumulative durations) with side-by-side detector comparison.* |

| Keyboard Shortcuts & Laboratory Attribution |
| :---: |
| ![Attribution Modal](docs/images/help_modal.png) |
| *Full keyboard shortcuts reference and laboratory acknowledgment for Michele Giugliano and Olga Kryukova (Giulia Curia's Laboratory, Nov 2026, version 0.1).* |

---

## Key Highlights

- **Lazy Chunked Data Engine**: Random-access byte reading via `File.slice()` with an LRU cache budget (128 MB). Opening a 5 GB 24-hour recording takes **$< 1\text{ ms}$** and consumes under **95 MB of RAM**.
- **Hardware-Accelerated WebGL2 Traces**: Multi-channel trace lanes rendered via GPU vertex shaders with subpixel multi-pass anti-aliasing and configurable line thickness (1.0 to 3.0 px).
- **Multi-Level Overview Pyramid**: Streaming min/max decimation hierarchy built in the background and cached in IndexedDB (~25 MB for a 24-hour file).
- **Time-Frequency Spectrogram (STFT)**: Instant single-channel spectrogram with Hann windowing, customizable frequency range (e.g. 0–500 Hz for rodent HFOs / ripples, or full Nyquist), FFT size (256, 512, 1024), and hover inspection.
- **Zero-Phase Digital Filtering**: Causal & anti-causal Butterworth filters (High-pass, Low-pass, Band-pass) and 50/60 Hz Notch filters evaluated via Second-Order Sections (SOS) matching `scipy.signal` within $10^{-15}$.
- **Flexible Montages & Derivations**: Channel visibility toggling, amplitude re-scaling, polarity inversion, bipolar re-referencing ($V_a - V_b$), and exportable JSON montage presets.
- **Multi-Format Native Support & EDF+ Clip Export**: Opens **EDF/EDF+** (`.edf`, `.rec`), **ADInstruments LabChart** (`.adicht`, including compressed channels & embedded comments), **Neuralynx / Persyst** (`*.ncs` with automatic 4-hour segment stitching + companion `.lay` comments), and **Persyst** (`.lay` + `.dat`). Export any selected clip or full recording from any format into a standards-compliant **EDF+C** file with embedded TAL annotations via **`✂️ Export EDF+`**.
- **Synchronized Local Video-EEG Playback**: Click **`🎬 Video`** (or drop a `.mp4`/`.webm`/`.mov` file) to open a docked or floating (PiP) local video player bidirectionally synced to a red EEG playhead cursor, complete with frame stepping (`±1f`), playback speed (`0.25×`–`4×`), and one-click **`⚓ Anchor Here`** clock alignment.
- **Bounded Smart Cache**: Content-fingerprinted IndexedDB overview cache (50 MB / 10 files / 7-day LRU+TTL) with manual **Clear Cache** controls in `?` and a fresh annotation slate on every page reload.
- **Non-Blocking Annotation Suite**: Click-and-drag or single-click point marking without interruption, quick presets (Seizure, Spike, Artifact, Sleep, etc.), bidirectional navigation (`N`/`P`), scrollable comment sidebar with count indicators, and **CSV (`⬇ CSV`) + Persyst (`⬇ .lay`)** export.
- **HFOapp & Detector Clone Integration**: Direct drag-and-drop or file import of HFOapp `.txt` and `_summary.txt` reports. Individual layer visibility toggles (`👁️`/`🚫`), customizable layer colors, and cross-detector side-by-side comparison analytics.
- **Total Data Privacy**: 100% of the computations, signal processing, and rendering occur locally inside the browser. No telemetry or file transmission ever takes place.

---

## Mathematical Formulations

### 1. Digital Filtering Architecture

Signal filtering is implemented in Rust (`core/src/filter.rs`) and executed in WebAssembly using cascaded **Second-Order Sections (SOS)** to prevent numeric coefficient quantization instabilities:

$$H(z) = g \prod_{k=1}^K \frac{b_{0k} + b_{1k} z^{-1} + b_{2k} z^{-2}}{1 + a_{1k} z^{-1} + a_{2k} z^{-2}}$$

#### Bilinear Transform Warping
Analog prototype poles are mapped to discrete digital frequencies using pre-warping:

$$\Omega = 2 f_s \tan\left(\frac{\pi f_c}{f_s}\right)$$

where $f_c$ is the cutoff frequency and $f_s$ is the sampling rate in Hertz.

#### Mains Hum Notch Filter
The notch filter eliminates 50 Hz or 60 Hz electrical interference using a zero-pole pair with quality factor $Q$:

$$H_{\text{notch}}(z) = \frac{1 - 2\cos(\omega_0) z^{-1} + z^{-2}}{1 - 2 r \cos(\omega_0) z^{-1} + r^2 z^{-2}}$$

where:
$$\omega_0 = \frac{2\pi f_0}{f_s}, \quad \text{Bandwidth } BW = \frac{f_0}{Q}, \quad r = 1 - \frac{\pi \cdot BW}{f_s}$$

#### Zero-Phase Forward-Backward Filtering (`filtfilt`)
To eliminate phase distortion and preserve peak latencies critical for electrophysiology, the signal is filtered forward, time-reversed, filtered again, and time-reversed:

$$y[n] = x[n] * h[n] \implies Y(\omega) = X(\omega) \cdot |H(\omega)|^2, \quad \angle Y(\omega) = 0$$

Boundary transient artifacts are mitigated using reflected odd Gustafsson edge padding:

$$x_{\text{pad}} = [2x[0] - x[N_p \dots 1], \quad x[0 \dots N-1], \quad 2x[N-1] - x[N-2 \dots N-1-N_p]]$$

---

### 2. Short-Time Fourier Transform (STFT) & Spectrogram

The spectrogram evaluates localized frequency content over sliding windows:

$$X(m, k) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}, \quad k = 0, 1, \dots, \frac{N}{2}$$

where:
- $N$ is the FFT window size (default $N = 512$ or $1024$).
- $H$ is the hop size (default $H = N/4$, representing 75% overlap).
- $w[n]$ is the symmetric **Hann window** minimizing spectral leakage:

$$w[n] = 0.5 \left(1 - \cos\left(\frac{2\pi n}{N - 1}\right)\right)$$

#### Power Spectral Density (PSD) in Decibels
Power spectral density normalized by the window energy is converted to logarithmic decibels (dB):

$$P_{\text{norm}}(m, k) = \frac{|X(m, k)|^2}{\left(\frac{1}{2} N\right)^2}$$

$$P_{\text{dB}}(m, k) = 10 \log_{10} \left(P_{\text{norm}}(m, k) + 10^{-12}\right)$$

#### Frequency Calibration
Each bin $k$ directly maps to physical frequency:

$$f_k = k \cdot \frac{f_s}{N} \quad \text{for } k \in \left[0, \frac{N}{2}\right]$$

The matrix is rasterized to an offscreen image and mapped via the **Viridis** colormap, utilizing GPU bilinear interpolation for 60 fps rendering.

---

## Tutorial Appendix

### Step 1: Opening a File
1. Visit [https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/) in Chrome, Edge, Safari, or Firefox.
2. Click **📂 Open File** in the top-left toolbar, or drag and drop any supported recording anywhere onto the browser window:
   - **EDF / EDF+**: Drop a `.edf` or `.rec` file (e.g., sample recording `20201007a_HFO_CUT.edf`).
   - **Neuralynx / Persyst NCS**: Drop one or more `*.ncs` channel files simultaneously (e.g. `CSC1.ncs`, `CSC2.ncs`).
   - **Persyst Layout**: Drop both `basename.lay` and `basename.dat` together into the window.
   - **ADInstruments LabChart**: Drop a `.adicht` recording directly.
3. The recording duration, primary sampling rate, channel count, and format indicator will appear in the top metadata pill.

### Step 2: Navigating the Recording
- **Smooth Panning**: Click and drag horizontally across the traces to glide through time.
- **Page Flipping**: Use the `←` / `→` arrow keys (or the `◀` / `▶` buttons in the bottom scrubber bar). Press `Shift + ← / →` or `PageUp / PageDown` to jump 10 pages.
- **Window Zoom**: Choose standard page durations from the **Window** selector (`1s`, `5s`, `10s`, `30s`, `60s`, `5m`, `15m`, `1h`) or press `+` and `-`.
- **Go To Timestamp**: Press `G` to open the timestamp jump dialog and enter a target second or `HH:MM:SS`.
- **Continuous Auto-Scroll**: Press `Spacebar` to toggle smooth playback.

### Step 3: Configuring Channels & Montages
- **Toggle Channels**: Click the checkbox next to any channel name in the left sidebar to show or hide it.
- **Adjust Amplitude Scale**: Click `+` or `-` on any channel card to zoom voltage in or out, or press `↑` / `↓` to scale all channels simultaneously.
- **Line Thickness**: Select `1.0 px`, `1.5 px`, `2.0 px`, `2.5 px`, or `3.0 px` from the **Line** dropdown in the toolbar.
- **GUI Font Size & Readability Scale**: Click **A⁻** / **A⁺** or select from the **Font** dropdown in the toolbar (`100%`, `115%`, `130%`, `150%`) to comfortably scale all GUI elements, sidebars, modals, and canvas channel/voltage labels across displays of any size or DPI.
- **Bipolar Derivation**: Click **+ Add Bipolar Derivation** in the sidebar to compute differential signals ($V_A - V_B$).
- **Save Montage**: Save your customized channel layout, colors, and gains as a JSON preset via the Montage menu for reuse across recordings.

### Step 4: Applying Real-Time Filters
1. Click the gear icon (`⚙`) next to any channel name in the sidebar.
2. Choose from standard presets:
   - **High-pass**: `0.1 Hz`, `0.5 Hz`, `1.0 Hz`
   - **Low-pass**: `30 Hz`, `70 Hz`, `100 Hz`
   - **Notch**: `50 Hz` (Europe/Asia) or `60 Hz` (Americas)
3. Click **Apply to Channel** or **Apply to All Channels**.

### Step 5: High-Frequency Oscillation (HFO) & Spectrogram Inspection
1. In the left sidebar, uncheck other channels so that **exactly one channel is visible**.
2. Click the **`[ 📊 Spectrogram ]`** button in the toolbar (or press `S`).
3. The viewport cleanly splits into:
   - **Top 35%**: Raw/filtered trace signal.
   - **Bottom 65%**: High-resolution time-frequency spectrogram heatmap.
4. Use the **Range** dropdown to zoom to `0 – 500 Hz` (ideal for ripples and fast ripples) or `0 – 100 Hz` (for local field potentials).
5. Hover anywhere on the spectrogram to view crosshairs and numerical values (`Timestamp`, `Frequency Hz`, and `Power dB`).

### Step 6: Marking & Exporting Annotations
- **Quick Presets**: Press number keys `1` through `9` to select preset labels (e.g., `1` for Seizure, `2` for Spike, `3` for Artifact).
- **Duration Marking**: Hold `Shift` and drag across any region on the canvas.
- **Point Marking**: Hold `Shift` and click at any point on the trace.
- **Browse Events**: Open the Comments sidebar (`A`) or jump sequentially using `N` (Next) and `P` (Previous).
- **CSV & Persyst `.lay` Export**: Click **⬇ CSV** to export an RFC-4180 CSV log, or **⬇ .lay** to export a Persyst-compatible `.lay` sidecar file for Neuralynx/Persyst folders.
- **Export Clip as EDF+**: Click **✂️ Export EDF+** in the top toolbar to crop any time range (from `.edf`, `.adicht`, stitched `.ncs`, or `.lay/.dat`) into a standalone **EDF+C** file with all annotations in that range embedded and shifted to clip start.

### Step 7: Importing HFOapp Reports & Comparing Detector Runs
1. **Importing Reports**:
   - Open your EDF file first (e.g., `20201007a_HFO_CUT.edf`).
   - Click **⚡ HFOapp** in the Annotations panel, or simply **drag-and-drop** any `.txt` detection report (e.g., `20201007a_HFO_CUT.txt`) or `_summary.txt` file directly onto the viewer.
   - The viewer automatically converts sample locations to exact timestamps based on channel sampling rates:
     $$\text{onset (s)} = \frac{\text{start\_sample}}{f_s}, \quad \text{duration (s)} = \frac{\text{end\_sample} - \text{start\_sample}}{f_s}$$
   - For `20201007a_HFO_CUT.txt`, 280 events are loaded across the 6 channels (including 42 ripples and 1 fast ripple on channel `FCR`).
2. **Channel-Specific Visual Highlights**:
   - Detected events (Ripples, Fast Ripples, Spikes) are rendered directly over their respective channel lanes as translucent highlight bands with upper boundary badges.
   - Click on any event card in the sidebar (or press `N`/`P`) to center the view directly on that event (e.g., the fast ripple at $t = 27.84\text{ s}$ on `FCR`).
   - Hovering over an event on the trace displays its detected frequency, peak z-score, and cycle count (e.g., `1000.0 Hz | Z=5.6 | 4.3 cyc`).
3. **Multi-Layer Toggle & Comparison**:
   - Each imported report creates an independent **Layer** in the **Layers / Files** panel.
   - Click the **Eye icon (`👁️` / `🚫`)** next to any layer to toggle its visibility on and off independently.
   - This allows instant visual comparison of multiple detector runs or algorithm variants (e.g. comparing the original HFOapp detections in Blue with a newly trained clone model in Magenta) on the same traces.
   - Use the color swatch next to each layer to assign distinct colors.
4. **Summary & Cross-Detector Metrics**:
   - Click **📊 Summary** to view the comprehensive channel-by-channel breakdown (event counts, cumulative durations) and cross-detector comparison tables.

---

## Keyboard & Mouse Shortcuts

| Key | Description |
| :--- | :--- |
| `←` / `→` | Page backward / forward by one window |
| `Shift + ← / →` | Jump 10 pages backward / forward |
| `PageUp` / `PageDown` | Jump 10 pages backward / forward |
| `Home` / `End` | Jump to start / end of recording |
| `↑` / `↓` | Scale amplitude across all visible channels |
| `+` / `-` | Zoom time window in / out |
| `Mouse Drag` | Pan smoothly along the time axis |
| `Mouse Wheel` | Zoom time window centered at mouse position |
| `1` – `9` | Select quick annotation preset (Seizure, Spike, etc.) |
| `Shift + Drag` | Draw duration annotation directly on trace |
| `Shift + Click` | Mark point annotation directly on trace |
| `N` / `P` | Jump to Next / Previous annotation |
| `S` | Toggle Spectrogram view (when 1 channel is visible) |
| `R` | Force redraw / re-query display traces |
| `A` | Toggle Annotations sidebar |
| `G` | Jump to specific timestamp (`HH:MM:SS` or seconds) |
| `Space` | Toggle continuous playback auto-scroll |
| `?` | Show keyboard shortcuts and about dialog |
| `Esc` | Close open modal dialogs |

---

## Architecture & Technology Stack

```
edf_viewer/
├── core/                       # Rust WebAssembly Core (crate: edf_core)
│   ├── src/
│   │   ├── annotations.rs      # EDF+ TAL UTF-8 annotation parser
│   │   ├── decimate.rs         # Min/Max downsampling & pyramid mipmaps
│   │   ├── decode.rs           # Fast 16-bit integer to physical float decoder
│   │   ├── filter.rs           # Butterworth & notch digital IIR SOS filter
│   │   ├── header.rs           # 256-byte header & signal header parser
│   │   ├── reader.rs           # High-level EdfReader wasm object
│   │   └── spectrogram.rs     # Radix-2 Cooley-Tukey STFT & Hann window
│   └── Cargo.toml
│
└── web/                        # Svelte 5 + TypeScript Web Application
    ├── src/
    │   ├── lib/
    │   │   ├── annotations/    # Store, IndexedDB autosaver, CSV export
    │   │   ├── components/     # UI components (Viewport, Toolbar, Spectrogram)
    │   │   ├── engine/         # Web Worker RPC client & protocol
    │   │   ├── montage/        # Montage state, derivations, JSON presets
    │   │   └── render/         # WebGL2 TraceRenderer, Overlay, Colormap
    │   ├── worker/
    │   │   └── edf.worker.ts   # Off-thread WebAssembly compute worker
    │   ├── App.svelte          # Main application orchestrator
    │   └── main.ts
    └── package.json
```

---

## Local Developer Setup

### Prerequisites
- **Rust Toolchain**: `rustup target add wasm32-unknown-unknown`
- **wasm-pack**: `cargo install wasm-pack`
- **Node.js**: Node 22+ and npm

### Build & Run
```bash
# Clone the repository
git clone https://github.com/mgiugliano/EDFviewer.git
cd EDFviewer

# Install web dependencies
cd web && npm install

# Build WebAssembly core module
npm run build:wasm

# Start local development server with hot-reload
npm run dev
```

### Running Test Suites
```bash
# Run Rust unit tests & signal processing benchmarks
cd core && cargo test

# Run frontend unit tests
cd web && npm test

# Run full end-to-end headless browser test
cd web && node smoke_test.mjs
```

---

## Attribution & Acknowledgments

**EDF & Electrophysiology Viewer v0.2**  
Developed by **M. Giugliano** and **O. Kryukova** for **G. Curia's Laboratory**.  
*November 2026.*

Detailed documentation is available in the [Comprehensive Operator Manual & Technical Guide](docs/MANUAL.md).

Released under the [MIT License](LICENSE).
