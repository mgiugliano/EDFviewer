# EDF Viewer

🌐 [English](README.md) · [Français](README.fr.md) · **Deutsch** · [Italiano](README.it.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md)

[![Deploy to GitHub Pages](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-1.100%2B-orange.svg)](https://www.rust-lang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-WASM-purple.svg)](https://webassembly.org/)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00.svg)](https://svelte.dev/)

Eine hochperformante, vollständig clientseitige Webanwendung auf Basis von **Rust WebAssembly** zum Öffnen, Visualisieren, Filtern, Analysieren und Annotieren sehr langer Elektrophysiologie-Aufzeichnungen in den wichtigsten klinischen und Forschungsformaten:
- **EDF / EDF+ (`.edf`, `.rec`)**: Kontinuierliche und diskontinuierliche Aufzeichnungen im European Data Format mit voller Präzision.
- **Neuralynx / Persyst (`*.ncs`)**: Kontinuierlich abgetastete LFP-, sEEG/ECoG- und Mikroelektroden-Aufzeichnungen (mit automatischer chronologischer Verkettung von 4-Stunden-Segmenten und Import begleitender `.lay`-Kommentare).
- **Persyst (`.lay` + `.dat`)**: Klinische EEG-Layout-Metadaten gepaart mit binären Rohdaten.
- **ADInstruments LabChart (`.adicht`)**: Natives Dekodieren von PowerLab-Mehrkanaldateien (inkl. komprimierter Kanäle und eingebetteter LabChart-Kommentare).

Mehrere Gigabyte große Aufzeichnungen öffnen sich augenblicklich: Datenblöcke werden per `File.slice()` ausschließlich bei Bedarf direkt von der lokalen Festplatte dekodiert. **Es werden keinerlei Daten an entfernte Server übertragen** – maximale Privatsphäre und sofortige Reaktionszeit.

**Live-Anwendung**: [https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/)  
*(Alternativer Mirror: [https://mgiugliano.github.io/EDFviewer/](https://mgiugliano.github.io/EDFviewer/))*  
📖 **Umfassendes Benutzerhandbuch & Technik-Guide**: [docs/MANUAL.md](docs/MANUAL.md)  
🎞️ **Interaktive Funktionspräsentation & Tutorial (12 Folien)**: [https://blog.giugliano.info/EDFviewer/tutorial/](https://blog.giugliano.info/EDFviewer/tutorial/)  
🎬 **Interaktive Live-Video-Demo (YouTube)**: [https://youtu.be/Bm8mZxzBAwA](https://youtu.be/Bm8mZxzBAwA)

---

## Visuelle Tour

Alle folgenden Screenshots stammen direkt aus der Live-Anwendung mit der Laboraufnahme `20201007a_HFO_CUT.edf` ($f_s = 4000\text{ Hz}$, 6 Kanäle) und dem HFOapp-Bericht `20201007a_HFO_CUT.txt`:

| Mehrkanal-Elektrophysiologie-Ansicht | Zeit-Frequenz-Spektrogramm (Viridis) |
| :---: | :---: |
| ![Mehrkanal-Ansicht](docs/images/main_view.png) | ![Spektrogramm](docs/images/spectrogram.png) |
| *Kontinuierliche 6-Kanal-Aufzeichnung (`FCR`, `CA3D-R`, `CA3V-R`, `FCL`, `DGD-L`, `DGV-L`) mit kalibrierten Skalenbalken ($\pm\mu\text{V}$) und Zeitachse.* | *Interaktive STFT-Heatmap synchronisiert mit Kanal `FCR` im Bereich 0–500 Hz.* |

| Phasenfreie Online-Filterung (80–500 Hz + 50 Hz Notch) | Spektrogramm-Cursor & Leistungsanzeige |
| :---: | :---: |
| ![Gefilterte Ansicht](docs/images/filtered_view.png) | ![Spektrogramm-Cursor](docs/images/spectrogram_hover.png) |
| *Echtzeit-Butterworth-Filterung (`filtfilt`) mit Gustafsson-Randfortsetzung ohne Einschwingartefakte.* | *Präzisions-Fadenkreuz mit exaktem Zeitstempel ($t = 27.84\text{ s}$), Frequenz ($491.2\text{ Hz}$) und Leistung ($-18.4\text{ dB}$).* |

| HFO-Markierungen mit Detail-Tooltip | Multi-Detektor-Vergleich (`HFOapp` vs. `Clone`) |
| :---: | :---: |
| ![HFO-Markierungen](docs/images/hfo_trace_highlight.png) | ![Multi-Detektor-Vergleich](docs/images/hfo_comparison.png) |
| *Zoomansicht eines hochfrequenten Ripple-Ereignisses auf `FCR` mit Frequenz-, Z-Score- und Zyklen-Anzeige.* | *Überlagerung zweier unabhängiger Detektorläufe auf demselben Kanal zur direkten Bewertung von Übereinstimmungen.* |

| Annotations-Seitenleiste & Ebenenverwaltung | Quantitative HFO-Auswertung |
| :---: | :---: |
| ![Annotations-Seitenleiste](docs/images/annotations.png) | ![HFO-Zusammenfassung](docs/images/hfo_summary_modal.png) |
| *Ebenenliste mit Sichtbarkeitsschaltern (`👁️`/`🚫`), Farbwahl, Ereigniszählern und schneller Sprungnavigation.* | *Kanalweise Auswertungstabelle (Ripples, Fast Ripples, Spikes und kumulierte Dauern) mit Detektorvergleich.* |

---

## Hauptmerkmale

- **Lazy Chunked Data Engine**: Direkter Byte-Zugriff via `File.slice()` mit LRU-Cache (128 MB). Das Öffnen einer 5 GB großen 24-Stunden-EDF-Datei dauert **$< 1\text{ ms}$** bei unter **95 MB RAM**.
- **GPU-beschleunigtes WebGL2-Rendering**: Flüssige 60 FPS Mehrkanal-Darstellung mit einstellbarer Linienstärke (`1.0`–`3.0 px`) und GUI-Schriftskalierung (`100%`–`150%`).
- **Begrenzter Smart-Cache**: Inhaltsbasierter (SHA-256) IndexedDB-Übersichtscache (max. 50 MB / 10 Dateien / 7 Tage TTL) mit manuellem „Clear Cache“ in `?` und frischem Annotations-Start bei Seiten-Reload.
- **STFT-Spektrogramm**: Sofortige Einzelkanal-Spektralanalyse (Hann-Fenster, 0–500 Hz oder volle Nyquist-Bandbreite, FFT 256/512/1024).
- **Phasenfreie Digitalfilter (`filtfilt`)**: Kausale & antikausale Butterworth-Filter (Hoch-, Tief-, Bandpass) und 50/60 Hz Notch-Filter via SOS in Rust WASM (Genauigkeit $10^{-15}$ zu `scipy.signal`).
- **Multi-Format-Unterstützung & EDF+-Clip-Export**: Öffnet `.edf`, `.rec`, `.adicht`, automatisch verkettete `*.ncs` (+ `.lay`-Kommentare) sowie `.lay`+`.dat`. Exportiert beliebige Zeitbereiche aus jedem Format als standardkonforme **EDF+C**-Datei inkl. TAL-Annotationen über **`✂️ Export EDF+`**.
- **Synchronisierte lokale Video-EEG-Wiedergabe**: Über **`🎬 Video`** (oder Drag-and-Drop von `.mp4`/`.webm`/`.mov`) öffnet sich ein angedockter oder schwebender (PiP) Videoplayer, bidirektional synchronisiert mit einem roten EEG-Playhead, Einzelbildschritten (`±1f`), Geschwindigkeit (`0.25×`–`4×`) und Ein-Klick-Zeitsynchronisation (**`⚓ Anchor Here`**).
- **Kommentare, Exporte & HFOapp**: Schnelle Markierung (`1`–`9`, `Shift+Klick`/`Ziehen`), Export als **CSV (`⬇ CSV`)** und **Persyst (`⬇ .lay`)**, direkter Import von HFOapp `*_events.txt` und `*_summary.txt`.
- **Vollständige Datensicherheit**: 100 % lokale Verarbeitung im Browser, keine Telemetrie, kein Upload.

---

## Mathematische Grundlagen

$$H(z) = g \prod_{k=1}^K \frac{b_{0k} + b_{1k} z^{-1} + b_{2k} z^{-2}}{1 + a_{1k} z^{-1} + a_{2k} z^{-2}}, \qquad \Omega = 2 f_s \tan\left(\frac{\pi f_c}{f_s}\right)$$

$$X(m, k) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}, \qquad P_{\text{dB}}(m, k) = 10 \log_{10} \left(\frac{|X(m, k)|^2}{(N/2)^2} + 10^{-12}\right)$$

---

## Tastenkürzel & Maussteuerung

| Taste / Aktion | Funktion |
| :--- | :--- |
| `←` / `→` | Eine Seite zurück / vor |
| `Shift + ← / →` | 10 Seiten zurück / vor springen |
| `↑` / `↓` | Amplitude aller sichtbaren Kanäle skalieren |
| `+` / `-` oder Mausrad | Zeitfenster vergrößern / verkleinern |
| `1` – `9` | Annotations-Preset wählen |
| `Shift + Klick / Ziehen` | Punkt- oder Bereichsannotation setzen |
| `N` / `P` | Zur nächsten / vorherigen Annotation springen |
| `A` / `S` / `G` | Kommentare / Spektrogramm / Zu Zeitstempel springen |
| `Space` / `?` | Wiedergabe/Pause (EEG + Video) / Hilfe & Cache |

---

## Lokale Entwicklung

```bash
git clone https://github.com/mgiugliano/EDFviewer.git
cd EDFviewer/web && npm install
npm run build:wasm
npm run dev
```

Tests: `cd core && cargo test` und `cd web && npm test`.

---

## Danksagung & Lizenz

**EDF & Electrophysiology Viewer v0.2**  
Entwickelt von **M. Giugliano** und **O. Kryukova** für das **Labor von G. Curia** (UNIMORE, *November 2026*).  
Veröffentlicht unter der [MIT-Lizenz](LICENSE).
