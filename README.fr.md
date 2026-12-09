# EDF Viewer

🌐 [English](README.md) · **Français** · [Deutsch](README.de.md) · [Italiano](README.it.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md)

[![Deploy to GitHub Pages](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-1.100%2B-orange.svg)](https://www.rust-lang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-WASM-purple.svg)](https://webassembly.org/)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00.svg)](https://svelte.dev/)

Une application web ultra-performante, exécutée côté client via **Rust WebAssembly**, permettant d'ouvrir, visualiser, filtrer, analyser et annoter de très longs enregistrements électrophysiologiques dans les principaux formats de recherche et cliniques :
- **EDF / EDF+ (`.edf`, `.rec`)** : Enregistrements continus et discontinus au format European Data Format en pleine précision.
- **Neuralynx / Persyst (`*.ncs`)** : Enregistrements LFP, sEEG/ECoG intracrâniens et microélectrodes à échantillonnage continu (avec assemblage chronologique automatique des segments de 4 heures et import des commentaires `.lay` associés).
- **Persyst (`.lay` + `.dat`)** : Métadonnées EEG cliniques couplées aux données binaires brutes multiplexées.
- **ADInstruments LabChart (`.adicht`)** : Enregistrements multi-canaux PowerLab décodés nativement (y compris les canaux compressés et les commentaires LabChart intégrés).

Les enregistrements de plusieurs gigaoctets s'ouvrent instantanément comme de petits fichiers : les blocs de données sont décodés strictement à la demande directement depuis le disque local via `File.slice()`. **Aucune donnée n'est envoyée vers des serveurs distants**, garantissant une confidentialité totale et une réactivité immédiate.

**Application en ligne** : [https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/)  
*(Miroir alternatif : [https://mgiugliano.github.io/EDFviewer/](https://mgiugliano.github.io/EDFviewer/))*  
📖 **Manuel utilisateur complet & guide technique** : [docs/MANUAL.md](docs/MANUAL.md)  
🎞️ **Présentation interactive & tutoriel (12 diapositives)** : [https://blog.giugliano.info/EDFviewer/tutorial/](https://blog.giugliano.info/EDFviewer/tutorial/)  
🎬 **Démo vidéo interactive en direct (YouTube)** : [https://youtu.be/Bm8mZxzBAwA](https://youtu.be/Bm8mZxzBAwA)

---

## Aperçu visuel

Toutes les captures d'écran ci-dessous proviennent directement de l'application avec l'enregistrement de laboratoire `20201007a_HFO_CUT.edf` ($f_s = 4000\text{ Hz}$, 6 canaux) et son rapport HFOapp `20201007a_HFO_CUT.txt` :

| Vue électrophysiologique multi-canaux | Spectrogramme temps-fréquence (Viridis) |
| :---: | :---: |
| ![Tracés multi-canaux](docs/images/main_view.png) | ![Spectrogramme](docs/images/spectrogram.png) |
| *Enregistrement continu 6 canaux (`FCR`, `CA3D-R`, `CA3V-R`, `FCL`, `DGD-L`, `DGV-L`) avec barres d'échelle calibrées ($\pm\mu\text{V}$), dérivations et règle temporelle.* | *Carte temps-fréquence STFT interactive synchronisée avec le canal `FCR` sur 0–500 Hz.* |

| Filtrage en ligne à phase nulle (80–500 Hz + Notch 50 Hz) | Curseur de survol & mesure spectrale |
| :---: | :---: |
| ![Vue filtrée](docs/images/filtered_view.png) | ![Survol spectrogramme](docs/images/spectrogram_hover.png) |
| *Filtrage Butterworth causal & anti-causal en temps réel avec prolongement aux bords de Gustafsson.* | *Curseur de précision affichant l'horodatage ($t = 27.84\text{ s}$), la fréquence ($491.2\text{ Hz}$) et la puissance ($-18.4\text{ dB}$).* |

| Mise en évidence HFO & infobulle détaillée | Comparaison multi-détecteurs (`HFOapp` vs. `Clone`) |
| :---: | :---: |
| ![Surlignage HFO](docs/images/hfo_trace_highlight.png) | ![Comparaison multi-détecteurs](docs/images/hfo_comparison.png) |
| *Zoom centré sur une ondulation haute fréquence sur `FCR` avec bande translucide et infobulle (fréquence, Z-score, cycles).* | *Superposition de deux détecteurs indépendants sur le même canal pour comparer accords et divergences.* |

| Panneau d'annotations & gestion des couches | Analyse quantitative HFO & tableau comparatif |
| :---: | :---: |
| ![Panneau d'annotations](docs/images/annotations.png) | ![Résumé HFO](docs/images/hfo_summary_modal.png) |
| *Liste de couches avec bascule de visibilité (`👁️`/`🚫`), couleurs personnalisées, compteurs et navigation rapide.* | *Tableau canal par canal (Ripples, Fast Ripples, Spikes et durées cumulées) avec comparaison inter-détecteurs.* |

---

## Points forts

- **Moteur de lecture paresseuse par blocs** : Lecture aléatoire via `File.slice()` avec cache LRU (128 Mo). L'ouverture d'un fichier EDF de 5 Go (24 h) prend **$< 1\text{ ms}$** pour moins de **95 Mo de RAM**.
- **Rendu GPU WebGL2** : Tracés multi-canaux anti-aliasés à 60 ips avec épaisseur de trait réglable (`1.0` à `3.0 px`) et mise à l'échelle des polices GUI (`100%`–`150%`).
- **Pyramide d'aperçu multi-niveaux** : Décimation min/max en arrière-plan stockée dans un cache IndexedDB borné (50 Mo / 10 fichiers / TTL 7 jours) indexé par empreinte SHA-256.
- **Spectrogramme STFT** : Calcul temps-fréquence instantané (fenêtre de Hann, 0–500 Hz ou Nyquist complet, FFT 256/512/1024).
- **Filtrage numérique à phase nulle (`filtfilt`)** : Filtres Butterworth (passe-haut, passe-bas, passe-bande) et coupe-bande 50/60 Hz en sections du second ordre (SOS) conformes à `scipy.signal` à $10^{-15}$ près.
- **Support multi-format natif & export EDF+** : Ouvre `.edf`, `.rec`, `.adicht`, `*.ncs` (assemblage automatique des fichiers de 4 h + commentaires `.lay`), et `.lay`+`.dat`. Exporte n'importe quel extrait ou enregistrement complet en **EDF+C** avec annotations TAL intégrées via **`✂️ Export EDF+`**.
- **Lecture vidéo-EEG locale synchronisée** : Cliquez sur **`🎬 Video`** (ou glissez un `.mp4`/`.webm`/`.mov`) pour ouvrir un lecteur vidéo local (ancré ou flottant PiP) synchronisé bidirectionnellement avec un curseur rouge sur l'EEG, avance image par image (`±1f`), vitesse (`0.25×`–`4×`) et calage d'horloge en un clic (**`⚓ Anchor Here`**).
- **Annotations & exports ouverts** : Marquage rapide (`1`–`9`, `Shift+Clic`/`Glisser`), navigation `N`/`P`, export **CSV (`⬇ CSV`)** et **Persyst (`⬇ .lay`)**, intégration HFOapp.
- **Confidentialité totale** : 100 % des calculs et du rendu s'effectuent localement dans le navigateur.

---

## Formulations mathématiques

### 1. Architecture de filtrage numérique (SOS & `filtfilt`)

$$H(z) = g \prod_{k=1}^K \frac{b_{0k} + b_{1k} z^{-1} + b_{2k} z^{-2}}{1 + a_{1k} z^{-1} + a_{2k} z^{-2}}$$

$$\Omega = 2 f_s \tan\left(\frac{\pi f_c}{f_s}\right), \qquad H_{\text{notch}}(z) = \frac{1 - 2\cos(\omega_0) z^{-1} + z^{-2}}{1 - 2 r \cos(\omega_0) z^{-1} + r^2 z^{-2}}$$

$$y[n] = x[n] * h[n] \implies Y(\omega) = X(\omega) \cdot |H(\omega)|^2, \quad \angle Y(\omega) = 0$$

### 2. Transformée de Fourier à court terme (STFT)

$$X(m, k) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}, \qquad P_{\text{dB}}(m, k) = 10 \log_{10} \left(\frac{|X(m, k)|^2}{(N/2)^2} + 10^{-12}\right)$$

---

## Raccourcis clavier et souris

| Touche / Action | Fonction |
| :--- | :--- |
| `←` / `→` | Reculer / avancer d'une page |
| `Shift + ← / →` | Sauter 10 pages en arrière / en avant |
| `↑` / `↓` | Ajuster l'amplitude de tous les canaux visibles |
| `+` / `-` ou Molette | Zoomer / dézoomer la fenêtre temporelle |
| `1` – `9` | Sélectionner un préréglage d'annotation |
| `Shift + Clic / Glisser` | Ajouter un marqueur ponctuel ou une durée |
| `N` / `P` | Aller à l'annotation suivante / précédente |
| `A` / `S` / `G` | Afficher Commentaires / Spectrogramme / Aller au temps |
| `Space` / `?` | Lecture/Pause (EEG + vidéo) / Aide et cache |

---

## Installation locale (Développeurs)

```bash
git clone https://github.com/mgiugliano/EDFviewer.git
cd EDFviewer/web && npm install
npm run build:wasm
npm run dev
```

Tests : `cd core && cargo test` et `cd web && npm test`.

---

## Attribution & Licence

**EDF & Electrophysiology Viewer v0.2**  
Développé par **M. Giugliano** et **O. Kryukova** pour le **Laboratoire de G. Curia** (UNIMORE, *novembre 2026*).  
Distribué sous [licence MIT](LICENSE).
