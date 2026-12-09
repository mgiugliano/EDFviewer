# EDF Viewer

🌐 [English](README.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Italiano](README.it.md) · [日本語](README.ja.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · **한국어**

[![Deploy to GitHub Pages](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml/badge.svg)](https://github.com/mgiugliano/EDFviewer/actions/workflows/deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Rust](https://img.shields.io/badge/Rust-1.100%2B-orange.svg)](https://www.rust-lang.org/)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-WASM-purple.svg)](https://webassembly.org/)
[![Svelte 5](https://img.shields.io/badge/Svelte-5-ff3e00.svg)](https://svelte.dev/)

**Rust WebAssembly** 기반으로 브라우저에서 100% 클라이언트 측으로 실행되는 초고속 웹 애플리케이션입니다. 주요 연구·임상 형식의 대용량 장시간 전기생리학 기록을 설치 없이 바로 열고 시각화, 필터링, 분석 및 주석 작업을 수행할 수 있습니다:
- **EDF / EDF+ (`.edf`, `.rec`)**: 연속 및 비연속 European Data Format 기록을 전체 정밀도로 지원.
- **Neuralynx / Persyst (`*.ncs`)**: 연속 샘플링 LFP, 두개내 sEEG/ECoG 및 미세전극 기록(4시간 분할 파일 자동 시간순 병합 및 동반 `.lay` 주석 자동 가져오기 지원).
- **Persyst (`.lay` + `.dat`)**: 임상 EEG 레이아웃 메타데이터와 멀티플렉싱된 원시 바이너리 파형.
- **ADInstruments LabChart (`.adicht`)**: PowerLab 다채널 압축 파일 및 내장 LabChart 주석의 네이티브 디코딩(채널별 주석 속성 유지).

수 GB 규모의 대용량 파일도 `File.slice()`를 통해 로컬 디스크에서 필요한 청크만 온디맨드로 디코딩하여 즉시 열립니다. **원격 서버로 데이터가 전혀 전송되지 않아** 완벽한 개인정보 보호와 즉각적인 반응성을 제공합니다.

**라이브 웹 앱**: [https://blog.giugliano.info/EDFviewer/](https://blog.giugliano.info/EDFviewer/)  
*(대체 미러: [https://mgiugliano.github.io/EDFviewer/](https://mgiugliano.github.io/EDFviewer/))*  
📖 **전체 사용자 매뉴얼 및 기술 가이드**: [docs/MANUAL.md](docs/MANUAL.md)  
🎞️ **인터랙티브 기능 소개 및 튜토리얼 슬라이드(12장)**: [https://blog.giugliano.info/EDFviewer/tutorial/](https://blog.giugliano.info/EDFviewer/tutorial/)  
🎬 **라이브 인터랙티브 데모 영상 (YouTube)**: [https://youtu.be/Bm8mZxzBAwA](https://youtu.be/Bm8mZxzBAwA)

---

## 비주얼 투어

아래 스크린샷은 실험실 샘플 데이터 `20201007a_HFO_CUT.edf`($f_s = 4000\text{ Hz}$, 6채널)와 HFOapp 검출 리포트 `20201007a_HFO_CUT.txt`를 사용하여 라이브 앱에서 직접 캡처했습니다:

| 다채널 원시 전기생리학 파형 뷰 | 시간-주파수 스펙트로그램 (Viridis) |
| :---: | :---: |
| ![다채널 파형](docs/images/main_view.png) | ![스펙트로그램](docs/images/spectrogram.png) |
| *6채널 연속 기록(`FCR`, `CA3D-R`, `CA3V-R`, `FCL`, `DGD-L`, `DGV-L`)과 교정된 스케일 바($\pm\mu\text{V}$) 및 시간 눈금.* | *`FCR` 채널과 동기화된 인터랙티브 STFT 히트맵 (0–500 Hz).* |

| 온라인 제로-페이즈 필터링 (80–500 Hz + 50 Hz 노치) | 호버 커서 및 스펙트럼 파워 표시 |
| :---: | :---: |
| ![필터링 뷰](docs/images/filtered_view.png) | ![스펙트로그램 호버](docs/images/spectrogram_hover.png) |
| *Gustafsson 경계 패딩을 적용한 실시간 Butterworth 제로-페이즈 필터링.* | *정확한 타임스탬프($t = 27.84\text{ s}$), 주파수($491.2\text{ Hz}$), 파워($-18.4\text{ dB}$) 실시간 표시.* |

| HFO 하이라이트 및 상세 툴팁 | 다중 검출기 교차 비교 (`HFOapp` vs. `Clone`) |
| :---: | :---: |
| ![HFO 하이라이트](docs/images/hfo_trace_highlight.png) | ![다중 검출기 비교](docs/images/hfo_comparison.png) |
| *`FCR` 채널의 리플 이벤트를 확대하여 반투명 밴드와 주파수/Z-점수/사이클 수 표시.* | *동일 채널에 두 검출기 결과를 겹쳐 일치도 및 차이를 즉시 비교.* |

| 주석 사이드바 및 레이어 관리 | HFO 정량 분석 및 비교 리포트 |
| :---: | :---: |
| ![주석 사이드바](docs/images/annotations.png) | ![HFO 요약 모달](docs/images/hfo_summary_modal.png) |
| *레이어별 표시 토글(`👁️`/`🚫`), 사용자 색상, 이벤트 카운트 및 빠른 이동.* | *채널별 Ripple / Fast Ripple / Spike 횟수 및 누적 지속시간 정량 표.* |

---

## 주요 기능

- **지연 청크 데이터 엔진**: `File.slice()` + LRU 캐시(128 MB)로 5 GB 24시간 EDF 파일을 **$< 1\text{ ms}$** 만에 열며 RAM 사용량은 **95 MB 미만**입니다.
- **GPU 가속 WebGL2 렌더링**: 60 fps 부드러운 다채널 렌더링, 선 굵기(`1.0–3.0 px`) 및 GUI 글꼴 배율(`100%–150%`) 조절 지원.
- **제한형 스마트 캐시**: SHA-256 콘텐츠 지문 기반 IndexedDB 개요 캐시(최대 50 MB / 10개 파일 / 7일 TTL). `?` 메뉴에서 수동 삭제 가능하며 새로고침 시 주석은 항상 깨끗한 상태로 시작.
- **STFT 스펙트로그램**: 단일 채널 실시간 시간-주파수 분석(Hann 윈도우, 0–500 Hz 또는 전체 나이퀴스트, FFT 256/512/1024).
- **제로-페이즈 디지털 필터(`filtfilt`)**: Rust WASM 2차 섹션(SOS) 기반 Butterworth 및 50/60 Hz 노치 필터(`scipy.signal`과 $10^{-15}$ 정밀도 일치).
- **멀티 포맷 네이티브 지원 및 EDF+ 클립 내보내기**: `.edf`, `.rec`, `.adicht`, 자동 병합 `*.ncs`(+ `.lay` 주석), `.lay`+`.dat` 지원. **`✂️ Export EDF+`** 를 통해 모든 형식에서 원하는 구간을 TAL 주석이 포함된 표준 **EDF+C** 파일로 내보내기 가능.
- **동기화 로컬 Video-EEG 재생**: **`🎬 Video`** 버튼(또는 `.mp4`/`.webm`/`.mov` 드래그 앤 드롭)으로 도킹/플로팅(PiP) 로컬 비디오 플레이어를 열고 빨간 EEG 재생 헤드와 양방향 동기화. 프레임 단위 이동(`±1f`), 배속(`0.25×`–`4×`), 원클릭 시계 정렬(**`⚓ Anchor Here`**) 지원.
- **주석 및 개방형 내보내기**: `1`–`9` 프리셋, `Shift+클릭/드래그` 마킹, **CSV (`⬇ CSV`)** 및 **Persyst (`⬇ .lay`)** 내보내기, HFOapp 리포트 통합.
- **완벽한 데이터 보안**: 100% 브라우저 로컬 처리, 서버 전송 및 원격 측정 없음.

---

## 수학적 수식

$$H(z) = g \prod_{k=1}^K \frac{b_{0k} + b_{1k} z^{-1} + b_{2k} z^{-2}}{1 + a_{1k} z^{-1} + a_{2k} z^{-2}}, \qquad \Omega = 2 f_s \tan\left(\frac{\pi f_c}{f_s}\right)$$

$$X(m, k) = \sum_{n=0}^{N-1} x[m \cdot H + n] \cdot w[n] \cdot e^{-j \frac{2\pi}{N} k n}, \qquad P_{\text{dB}}(m, k) = 10 \log_{10} \left(\frac{|X(m, k)|^2}{(N/2)^2} + 10^{-12}\right)$$

---

## 키보드 및 마우스 단축키

| 키 / 동작 | 기능 |
| :--- | :--- |
| `←` / `→` | 이전 / 다음 페이지 이동 |
| `Shift + ← / →` | 10페이지 뒤로 / 앞으로 이동 |
| `↑` / `↓` | 표시된 모든 채널의 진폭 스케일 조절 |
| `+` / `-` 또는 마우스 휠 | 시간 창 확대 / 축소 |
| `1` – `9` | 빠른 주석 프리셋 선택 |
| `Shift + 클릭 / 드래그` | 포인트 또는 구간 주석 추가 |
| `N` / `P` | 다음 / 이전 주석으로 이동 |
| `A` / `S` / `G` | 주석 패널 / 스펙트로그램 / 타임스탬프 이동 |
| `Space` / `?` | 재생/일시정지(EEG + 비디오) / 단축키 및 캐시 관리 |

---

## 로컬 개발 환경

```bash
git clone https://github.com/mgiugliano/EDFviewer.git
cd EDFviewer/web && npm install
npm run build:wasm
npm run dev
```

테스트 실행: `cd core && cargo test` 및 `cd web && npm test`.

---

## 크레딧 및 라이선스

**EDF & Electrophysiology Viewer v0.2**  
**G. Curia 연구실**(UNIMORE, *2026년 11월*)을 위해 **M. Giugliano**와 **O. Kryukova**가 개발했습니다.  
[MIT 라이선스](LICENSE) 하에 배포됩니다.
