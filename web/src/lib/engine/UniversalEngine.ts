import type { PyramidJs } from '../../wasm/pkg/edf_core.js';
import type {
  Annotation,
  BlobLike,
  ChannelReq,
  ChannelViewResult,
  EdfHeaderInfo,
  ExportEdfRequest,
  ScanProgress,
  SpectrogramRequest,
  SpectrogramResult,
  ViewRequest,
  ViewResult,
  WasmModule,
} from './types.js';
import { EdfEngine } from './EdfEngine.js';
import { encodeEdfPlus, type EdfExportChannelData } from './edfWriter.js';
import {
  buildNcsHeaderInfo,
  parseNcsSegment,
  readNcsChannelSlice,
  stitchNcsChannels,
  type NcsChannelMeta,
  type NcsSegmentMeta,
} from './readers/NcsReader.js';
import {
  parsePersystAnnotations,
  parsePersystLay,
  readPersystChannelSlice,
  type PersystParsedInfo,
} from './readers/PersystLayReader.js';
import {
  isAdichtFile,
  parseAdicht,
  readAdichtChannelSlice,
  type AdichtParsedInfo,
} from './readers/AdichtReader.js';

export type SupportedFormat = 'edf' | 'ncs' | 'persyst' | 'adicht';

/**
 * Universal electrophysiology data engine.
 * Decodes EDF/EDF+, Persyst (.lay + .dat), Neuralynx/Persyst (*.ncs),
 * and ADInstruments (.adicht) files.
 */
export class UniversalEngine {
  private files: File[];
  private wasm: WasmModule;
  private format: SupportedFormat = 'edf';

  // Sub-engines / states
  private edfEngine: EdfEngine | null = null;
  private ncsChannels: NcsChannelMeta[] = [];
  private ncsAnnotations: Annotation[] = [];
  private persystInfo: PersystParsedInfo | null = null;
  private persystDatFile: File | null = null;
  private adichtInfo: AdichtParsedInfo | null = null;

  private header: EdfHeaderInfo | null = null;
  private pendingViewRequests = 0;

  constructor(files: File | File[], wasm: WasmModule) {
    this.files = Array.isArray(files) ? files : [files];
    this.wasm = wasm;
  }

  /**
   * Identifies file format and opens the respective parser.
   */
  async open(): Promise<EdfHeaderInfo> {
    if (this.files.length === 0) {
      throw new Error('No files provided to UniversalEngine.');
    }

    const first = this.files[0];
    const nameLower = first.name.toLowerCase();

    // 1. Check for Neuralynx / Persyst NCS
    const hasNcs = this.files.some((f) => f.name.toLowerCase().endsWith('.ncs'));
    if (hasNcs) {
      this.format = 'ncs';
      const ncsFiles = this.files.filter((f) => f.name.toLowerCase().endsWith('.ncs'));
      const segments: NcsSegmentMeta[] = [];
      for (const f of ncsFiles) {
        segments.push(await parseNcsSegment(f, f.name));
      }
      this.ncsChannels = stitchNcsChannels(segments);

      // Parse optional companion Persyst .lay comment files dropped alongside .ncs files
      const companionLays = this.files.filter((f) => f.name.toLowerCase().endsWith('.lay'));
      this.ncsAnnotations = [];
      for (const lay of companionLays) {
        const annots = await parsePersystAnnotations(lay);
        this.ncsAnnotations.push(...annots);
      }
      this.ncsAnnotations.sort((a, b) => a.onset - b.onset);

      const totalSegs = segments.length;
      const chCount = this.ncsChannels.length;
      const displayName =
        chCount === 1
          ? totalSegs > 1
            ? `${this.ncsChannels[0].label} (${totalSegs} stitched segments)`
            : ncsFiles[0].name
          : totalSegs > chCount
            ? `${this.ncsChannels[0].label} + ${chCount - 1} channels (${totalSegs} files stitched)`
            : `${this.ncsChannels[0].label} + ${chCount - 1} channels`;
      this.header = buildNcsHeaderInfo(this.ncsChannels, displayName);
      if (this.ncsAnnotations.length > 0) {
        this.header.is_edfplus = true;
      }
      return this.header;
    }

    // 2. Check for Persyst .lay (+ optional .dat)
    const layFile = this.files.find((f) => f.name.toLowerCase().endsWith('.lay'));
    if (layFile) {
      this.format = 'persyst';
      const datFile = this.files.find((f) => f.name.toLowerCase().endsWith('.dat')) || null;
      this.persystDatFile = datFile;
      this.persystInfo = await parsePersystLay(layFile, datFile, layFile.name);
      this.header = this.persystInfo.header;
      return this.header;
    }

    // 3. Check for ADInstruments LabChart (.adicht)
    if (nameLower.endsWith('.adicht') || (await isAdichtFile(first))) {
      this.format = 'adicht';
      this.adichtInfo = await parseAdicht(first, first.name);
      this.header = this.adichtInfo.header;
      return this.header;
    }

    // 4. Default: Standard EDF / EDF+ engine
    this.format = 'edf';
    this.edfEngine = new EdfEngine(first, this.wasm);
    this.header = await this.edfEngine.open();
    return this.header;
  }

  getHeader(): EdfHeaderInfo | null {
    return this.header;
  }

  isOverviewReady(): boolean {
    if (this.format === 'edf' && this.edfEngine) {
      return this.edfEngine.isOverviewReady();
    }
    return false;
  }

  /**
   * Multi-channel view slice request.
   */
  async getView(req: ViewRequest): Promise<ViewResult> {
    if (this.format === 'edf' && this.edfEngine) {
      return this.edfEngine.getView(req);
    }

    const { t0, t1, widthPx, channels } = req;
    if (!this.header) {
      throw new Error('UniversalEngine is not open.');
    }

    this.pendingViewRequests++;
    try {
      if (channels.length === 0 || t0 >= t1 || widthPx <= 0) {
        return {
          t0,
          t1,
          widthPx,
          channels: channels.map(() => ({
            kind: 'raw',
            values: new Float32Array(0),
            t0,
            step: 0,
          })),
        };
      }

      const results: ChannelViewResult[] = [];
      for (const chReq of channels) {
        const res = await this.evaluateChannel(chReq, t0, t1, widthPx);
        results.push(res);
      }

      return {
        t0,
        t1,
        widthPx,
        channels: results,
      };
    } finally {
      this.pendingViewRequests--;
    }
  }

  /**
   * Computes spectrogram over [t0, t1] for any supported format.
   */
  async getSpectrogram(req: SpectrogramRequest): Promise<SpectrogramResult> {
    if (this.format === 'edf' && this.edfEngine) {
      return this.edfEngine.getSpectrogram(req);
    }

    if (!this.header) {
      throw new Error('UniversalEngine is not open.');
    }

    const { t0, t1, channel, nFft = 512, hopSize = 128 } = req;
    const sigA = this.header.signals[channel.a];
    if (!sigA) throw new Error(`Signal ${channel.a} not found`);

    const fs = sigA.sample_rate;
    const rawSamples = await this.decodeRawChannelSamples(channel, fs, t0, t1);

    if (!this.wasm.compute_spectrogram_json) {
      throw new Error('compute_spectrogram_json not available in WASM');
    }

    const jsonStr = this.wasm.compute_spectrogram_json(rawSamples, fs, nFft, hopSize, t0);
    const parsed = JSON.parse(jsonStr) as SpectrogramResult;
    parsed.power_db = new Float32Array(parsed.power_db);
    return parsed;
  }

  /**
   * Exports a selected time slice [t0, t1] from ANY supported recording format
   * (.edf, .adicht, stitched .ncs, .lay/.dat) as a standards-compliant EDF+C binary file,
   * shifting any annotations inside [t0, t1] to clip-relative timestamps.
   */
  async exportEdf(req: ExportEdfRequest): Promise<Uint8Array> {
    if (!this.header) {
      throw new Error('UniversalEngine is not open.');
    }

    const dur = this.header.duration_seconds;
    const t0 = Math.max(0, Math.min(dur, req.t0));
    const t1 = Math.max(t0, Math.min(dur, req.t1));
    if (t1 <= t0) {
      throw new Error('Export time window must have end > start.');
    }
    if (req.channels.length === 0) {
      throw new Error('Select at least one channel to export.');
    }

    const channelPayloads: EdfExportChannelData[] = [];
    for (const ch of req.channels) {
      const sigA = this.header.signals[ch.a];
      if (!sigA) continue;
      const fs = sigA.sample_rate;
      const chReq: ChannelReq = { a: ch.a, b: ch.b, filter: ch.filter };

      let samples: Float32Array;
      if (this.format === 'edf' && this.edfEngine) {
        samples = await this.edfEngine.getRawSamples(chReq, t0, t1);
      } else {
        samples = await this.decodeRawChannelSamples(chReq, fs, t0, t1);
      }

      channelPayloads.push({
        label: ch.label || sigA.label,
        transducer: sigA.transducer,
        unit: ch.unit || sigA.phys_dim || 'uV',
        prefilter: sigA.prefilter,
        sampleRate: fs,
        samples,
      });
    }

    // Shift annotations falling inside [t0, t1] to clip-relative time [0, t1 - t0]
    const clipDuration = t1 - t0;
    const shiftedAnnotations: Annotation[] = [];
    if (req.includeAnnotations !== false && req.annotations) {
      for (const ann of req.annotations) {
        if (ann.onset >= t0 && ann.onset <= t1) {
          const relOnset = Math.max(0, ann.onset - t0);
          const relDur =
            ann.duration && ann.duration > 0
              ? Math.min(ann.duration, Math.max(0, clipDuration - relOnset))
              : null;
          shiftedAnnotations.push({
            onset: relOnset,
            duration: relDur,
            text: ann.text,
          });
        }
      }
    }

    // Compute clip start Date shifted by +t0 seconds if recording start_iso is known
    let clipStartDate: Date | undefined;
    if (this.header.start_iso) {
      const base = new Date(this.header.start_iso);
      if (!isNaN(base.getTime())) {
        clipStartDate = new Date(base.getTime() + Math.round(t0 * 1000));
      }
    }

    return encodeEdfPlus(channelPayloads, {
      patient: this.header.patient,
      startDate: clipStartDate,
      annotations: shiftedAnnotations,
      includeAnnotations: req.includeAnnotations !== false,
    });
  }

  /**
   * Background scan for annotations & overview.
   */
  async scan(
    onProgress?: (prog: ScanProgress) => void,
    signal?: AbortSignal,
    onAnnotations?: (annots: Annotation[]) => void
  ): Promise<{ annotations: Annotation[]; overviewBytes?: Uint8Array }> {
    if (this.format === 'edf' && this.edfEngine) {
      return this.edfEngine.scan(onProgress, signal, onAnnotations);
    }

    // Pre-parsed annotations (Persyst, ADInstruments LabChart, or Neuralynx companion .lay)
    const preParsed = this.getAnnotations();
    onProgress?.({
      bytesDone: 100,
      bytesTotal: 100,
      annotationsSoFar: preParsed.length,
    });
    if (preParsed.length > 0) {
      onAnnotations?.(preParsed);
    }
    return { annotations: preParsed };
  }

  getAnnotations(): Annotation[] {
    if (this.format === 'edf' && this.edfEngine) {
      return this.edfEngine.getAnnotations();
    }
    if (this.format === 'persyst' && this.persystInfo) {
      return this.persystInfo.annotations;
    }
    if (this.format === 'adicht' && this.adichtInfo) {
      return this.adichtInfo.annotations;
    }
    if (this.format === 'ncs') {
      return this.ncsAnnotations;
    }
    return [];
  }

  exportOverview(): Uint8Array {
    if (this.format === 'edf' && this.edfEngine) {
      return this.edfEngine.exportOverview();
    }
    return new Uint8Array(0);
  }

  importOverview(bytes: Uint8Array): void {
    if (this.format === 'edf' && this.edfEngine) {
      this.edfEngine.importOverview(bytes);
    }
  }

  async prefetch(t0: number, t1: number): Promise<void> {
    if (this.format === 'edf' && this.edfEngine) {
      await this.edfEngine.prefetch(t0, t1);
    }
  }

  close(): void {
    this.dispose();
  }

  dispose(): void {
    if (this.edfEngine && typeof (this.edfEngine as any).dispose === 'function') {
      (this.edfEngine as any).dispose();
    }
    this.edfEngine = null;
  }

  // -------------------------------------------------------------------------
  // Private Channel Evaluator
  // -------------------------------------------------------------------------

  private async evaluateChannel(
    chReq: ChannelReq,
    t0: number,
    t1: number,
    widthPx: number
  ): Promise<ChannelViewResult> {
    const hdr = this.header!;
    const sigA = hdr.signals[chReq.a];
    if (!sigA) {
      return { kind: 'raw', values: new Float32Array(0), t0, step: 0, error: `Signal ${chReq.a} not found` };
    }

    const fs = sigA.sample_rate;
    const dt = t1 - t0;
    const windowSamples = Math.round(dt * fs);
    const rawLimit = 2048 * widthPx;

    if (windowSamples <= rawLimit) {
      // Decode raw signal (+ der/filter)
      let samples = await this.decodeRawChannelSamples(chReq, fs, t0, t1);

      if (windowSamples <= 2 * widthPx) {
        return {
          kind: 'raw',
          values: samples,
          t0,
          step: dt / Math.max(1, samples.length),
        };
      }

      // Min/max downsample buckets
      if (this.wasm.minmax_buckets_js) {
        const buckets = this.wasm.minmax_buckets_js(samples, 0, samples.length / widthPx, widthPx);
        return {
          kind: 'minmax',
          values: buckets,
          t0,
          step: dt / widthPx,
        };
      }

      return {
        kind: 'raw',
        values: samples,
        t0,
        step: dt / Math.max(1, samples.length),
      };
    }

    // Wide window decimation
    const samples = await this.decodeRawChannelSamples(chReq, fs, t0, t1);
    if (this.wasm.minmax_buckets_js) {
      const buckets = this.wasm.minmax_buckets_js(samples, 0, samples.length / widthPx, widthPx);
      return {
        kind: 'minmax',
        values: buckets,
        t0,
        step: dt / widthPx,
      };
    }

    return {
      kind: 'raw',
      values: samples,
      t0,
      step: dt / Math.max(1, samples.length),
    };
  }

  private async decodeRawChannelSamples(
    chReq: ChannelReq,
    fs: number,
    t0: number,
    t1: number
  ): Promise<Float32Array> {
    let rawA = await this.readSignalSlice(chReq.a, t0, t1);

    if (chReq.b !== undefined) {
      const rawB = await this.readSignalSlice(chReq.b, t0, t1);
      const minLen = Math.min(rawA.length, rawB.length);
      const diff = new Float32Array(minLen);
      for (let i = 0; i < minLen; i++) {
        diff[i] = rawA[i] - rawB[i];
      }
      rawA = diff;
    }

    if (chReq.filter && this.wasm.filter_signal && rawA.length > 0) {
      return this.wasm.filter_signal(rawA, fs, JSON.stringify(chReq.filter));
    }

    return rawA;
  }

  private async readSignalSlice(chIdx: number, t0: number, t1: number): Promise<Float32Array> {
    if (this.format === 'ncs') {
      const ch = this.ncsChannels[chIdx];
      if (!ch) return new Float32Array(0);
      return readNcsChannelSlice(ch, t0, t1);
    }

    if (this.format === 'persyst') {
      if (!this.persystDatFile || !this.persystInfo) return new Float32Array(0);
      return readPersystChannelSlice(this.persystDatFile, this.persystInfo, chIdx, t0, t1);
    }

    if (this.format === 'adicht') {
      if (!this.adichtInfo) return new Float32Array(0);
      return readAdichtChannelSlice(this.files[0], this.adichtInfo, chIdx, t0, t1);
    }

    return new Float32Array(0);
  }
}
