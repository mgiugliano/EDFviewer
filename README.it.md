# EDF Viewer

🌐 [English](README.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · **Italiano** · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md)

[![Deploy to GitHub Pages](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-1.100%2B-orange.svg)](https://www.rust-lang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-WASM-purple.svg)](https://webassembly.org/)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00.svg)](https://svelte.dev/)

Un'applicazione web ultra-efficiente, eseguita interamente lato client tramite **Rust WebAssembly**, per aprire, visualizzare, filtrare, analizzare e annotare registrazioni elettrofisiologiche molto lunghe nei principali formati clinici e di ricerca:
- **EDF / EDF+ (`.edf`, `.rec`)**: Registrazioni continue e discontinue in formato European Data Format a piena precisione.
- **Neuralynx / Persyst (`*.ncs`)**: Registrazioni LFP, sEEG/ECoG intracraniche e microelettrodi a campionamento continuo (con unione cronologica automatica dei segmenti da 4 ore e importazione dei commenti dai file `.lay` associati).
- **Persyst (`.lay` + `.dat`)**: Layout clinici EEG abbinati ai dati binari grezzi multiplexati.
- **ADInstruments LabChart (`.adicht`)**: Decodifica nativa dei file multi-canale PowerLab (inclusi canali compressi e commenti LabChart integrati, assegnati al rispettivo canale).

File da diversi gigabyte si aprono all'istante come piccoli documenti: i blocchi vengono decodificati rigorosamente su richiesta dal disco locale tramite `File.slice()`. **Nessun dato viene mai inviato a server remoti**, garantendo privacy totale e massima reattività.

**Applicazione online**: [https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/)  
*(Mirror alternativo: [https://mgiugliano.github.io/EDFviewer/](https://mgiugliano.github.io/EDFviewer/))*  
📖 **Manuale operativo completo & guida tecnica**: [docs/MANUAL.md](docs/MANUAL.md)  
🎞️ **Presentazione interattiva & tutorial (12 slide)**: [https://blog.giugliano.info/EDFviewer/tutorial/](https://blog.giugliano.info/EDFviewer/tutorial/)  
🎬 **Video dimostrativo interattivo (YouTube)**: [https://youtu.be/Bm8mZxzBAwA](https://youtu.be/Bm8mZxzBAwA)

---

## Tour visivo

Tutte le schermate seguenti sono state acquisite direttamente dall'applicazione live con la registrazione di laboratorio `20201007a_HFO_CUT.edf` ($f_s = 4000\text{ Hz}$, 6 canali) e il report HFOapp `20201007a_HFO_CUT.txt`:

| Vista elettrofisiologica multi-canale | Spettrogramma tempo-frequenza (Viridis) |
| :---: | :---: |
| ![Tracce multi-canale](docs/images/main_view.png) | ![Spettrogramma](docs/images/spectrogram.png) |
| *Registrazione continua a 6 canali (`FCR`, `CA3D-R`, `CA3V-R`, `FCL`, `DGD-L`, `DGV-L`) con barre di scala calibrate ($\pm\mu\text{V}$), derivazioni e asse temporale.* | *Mappa tempo-frequenza STFT interattiva sincronizzata con il canale `FCR` sulla banda 0–500 Hz.* |

| Filtraggio online a fase zero (80–500 Hz + Notch 50 Hz) | Cursore di ispezione & lettura spettrale |
| :---: | :---: |
| ![Vista filtrata](docs/images/filtered_view.png) | ![Ispezione spettrogramma](docs/images/spectrogram_hover.png) |
| *Filtraggio Butterworth causale e anti-causale in tempo reale con padding ai bordi di Gustafsson.* | *Cursore ad alta precisione con timestamp ($t = 27.84\text{ s}$), frequenza ($491.2\text{ Hz}$) e potenza ($-18.4\text{ dB}$).* |

| Evidenziazione HFO con tooltip dettagliato | Confronto multi-rilevatore (`HFOapp` vs. `Clone`) |
| :---: | :---: |
| ![Evidenziazione HFO](docs/images/hfo_trace_highlight.png) | ![Confronto multi-rilevatore](docs/images/hfo_comparison.png) |
| *Zoom centrato su un evento ripple su `FCR` con banda traslucida e tooltip (frequenza, Z-score, cicli).* | *Due rilevatori indipendenti sovrapposti sullo stesso canale per confrontare concordanze e discrepanze.* |

| Barra laterale commenti & gestione livelli | Analisi quantitativa HFO & tabella comparativa |
| :---: | :---: |
| ![Barra commenti](docs/images/annotations.png) | ![Riepilogo HFO](docs/images/hfo_summary_modal.png) |
| *Elenco livelli con visibilità indipendente (`👁️`/`🚫`), colori personalizzati, contatori e navigazione rapida.* | *Tabella canale per canale (Ripples, Fast Ripples, Spikes e durate cumulative) con confronto tra rilevatori.* |

---

## Funzionalità principali

- **Motore di lettura lazy a blocchi**: Accesso casuale tramite `File.slice()` con cache LRU (128 MB). L'apertura di un file EDF da 5 GB (24 ore) richiede **$< 1\text{ ms}$** e meno di **95 MB di RAM**.
- **Rendering GPU WebGL2**: Tracce multi-canale fluide a 60 fps con spessore linea regolabile (`1.0`–`3.0 px`) e scala font GUI (`100%`–`150%`).
- **Cache intelligente limitata**: Cache IndexedDB delle piramidi di panoramica basata su impronta SHA-256 (max 50 MB / 10 file / TTL 7 giorni), gestione manuale in `?` e ripartenza pulita delle annotazioni al ricaricamento della pagina.
- **Spettrogramma STFT**: Analisi tempo-frequenza istantanea su singolo canale (finestra di Hann, 0–500 Hz o Nyquist completo, FFT 256/512/1024).
- **Filtraggio digitale a fase zero (`filtfilt`)**: Filtri Butterworth (passa-alto, passa-basso, passa-banda) e notch 50/60 Hz in sezioni del secondo ordine (SOS) in Rust WASM, allineati a `scipy.signal` entro $10^{-15}$.
- **Supporto multi-formato nativo & esportazione clip EDF+**: Apre `.edf`, `.rec`, `.adicht`, `*.ncs` (unione automatica dei segmenti da 4 h + commenti `.lay`) e `.lay`+`.dat`. Ritaglia ed esporta qualsiasi intervallo in un file **EDF+C** standard con commenti TAL incorporati tramite **`✂️ Export EDF+`**.
- **Player Video-EEG locale sincronizzato**: Clicca su **`🎬 Video`** (o trascina un `.mp4`/`.webm`/`.mov`) per aprire un pannello video ancorato o flottante (PiP) sincronizzato bidirezionalmente con un cursore rosso sull'EEG, avanzamento frame-by-frame (`±1f`), velocità (`0.25×`–`4×`) e allineamento orologio in un clic (**`⚓ Anchor Here`**).
- **Annotazioni, esportazioni e HFOapp**: Scoring rapido (`1`–`9`, `Shift+Click`/`Trascina`), esportazione **CSV (`⬇ CSV`)** e **Persyst (`⬇ .lay`)**, importazione report HFOapp `*_events.txt` e `*_summary.txt`.
- **Privacy totale**: 100 % dei calcoli e del rendering avvengono localmente nel browser, senza alcun upload.

---

## Formulazioni matematiche

$$H(z) = g \prod_{k=1}^K \frac{b_{0k} + b_{1k} z^{-1} + b_{2k} z^{-2}}{1 + a_{1k} z^{-1} + a_{2k} z^{-2}}, \qquad \Omega = 2 f_s \tan\left(\frac{\pi f_c}{f_s}\right)$$

$$X(m, k) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}, \qquad P_{\text{dB}}(m, k) = 10 \log_{10} \left(\frac{|X(m, k)|^2}{(N/2)^2} + 10^{-12}\right)$$

---

## Scorciatoie da tastiera e mouse

| Tasto / Azione | Funzione |
| :--- | :--- |
| `←` / `→` | Pagina precedente / successiva |
| `Shift + ← / →` | Salta 10 pagine indietro / avanti |
| `↑` / `↓` | Scala l'ampiezza di tutti i canali visibili |
| `+` / `-` o Rotellina | Zoom avanti / indietro sulla finestra temporale |
| `1` – `9` | Seleziona preset di annotazione |
| `Shift + Click / Trascina` | Inserisci marcatore puntuale o intervallo |
| `N` / `P` | Vai all'annotazione successiva / precedente |
| `A` / `S` / `G` | Pannello Commenti / Spettrogramma / Vai al tempo |
| `Space` / `?` | Play/Pausa (EEG + Video) / Guida scorciatoie e cache |

---

## Sviluppo locale

```bash
git clone https://github.com/mgiugliano/EDFviewer.git
cd EDFviewer/web && npm install
npm run build:wasm
npm run dev
```

Test: `cd core && cargo test` e `cd web && npm test`.

---

## Attribuzione & Licenza

**EDF & Electrophysiology Viewer v0.2**  
Sviluppato da **M. Giugliano** e **O. Kryukova** per il **Laboratorio di G. Curia** (UNIMORE, *novembre 2026*).  
Rilasciato sotto [Licenza MIT](LICENSE).
