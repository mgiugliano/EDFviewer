import type { BlobLike, EdfHeaderInfo, EdfSignalInfo } from '../types.js';

export interface NcsSegmentMeta {
  label: string;
  canonicalKey: string;
  segmentSuffixNum: number;
  samplingRate: number;
  adBitVolts: number; // Volts per ADC unit
  scaleUv: number;    // µV per ADC unit (adBitVolts * 1e6)
  recordCount: number;
  durationSeconds: number;
  firstTimestampUs: bigint;
  lastTimestampUs: bigint;
  timeCreatedIso: string | null;
  file: BlobLike;
  fileName: string;
  /** Assigned after stitching: start time in seconds relative to global session start */
  startSec: number;
}

export interface NcsChannelMeta {
  channelIndex: number;
  label: string;
  samplingRate: number;
  adBitVolts: number;
  scaleUv: number;
  recordCount: number;
  durationSeconds: number;
  firstTimestampUs: bigint;
  timeCreatedIso: string | null;
  /** Ordered chronological segments belonging to this logical channel */
  segments: NcsSegmentMeta[];
  /** Primary file reference (first segment) for backward compatibility */
  file: BlobLike;
  fileName: string;
}

const NCS_HEADER_SIZE = 16384;
const NCS_RECORD_SIZE = 1044;
const SAMPLES_PER_RECORD = 512;

/**
 * Strips Neuralynx automatic split suffix (e.g. `_0001`, `_0002`) from a filename stem
 * and returns both the base channel name and the numeric segment index (0 for unsuffixed).
 */
export function parseNcsFileNameParts(fileName: string): { baseName: string; suffixNum: number } {
  const stem = fileName.replace(/\.[^/.]+$/, '').trim();
  const m = stem.match(/^(.*?)_(\d{1,5})$/);
  if (m) {
    return {
      baseName: m[1].trim(),
      suffixNum: parseInt(m[2], 10),
    };
  }
  return { baseName: stem, suffixNum: 0 };
}

/**
 * Parses a Neuralynx `-TimeCreated YYYY/MM/DD HH:MM:SS` header line into an ISO string.
 */
function parseTimeCreated(text: string): string | null {
  const m = text.match(/(?:##|-|\s)TimeCreated\s+(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/i);
  if (!m) return null;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z`;
}

/**
 * Parses the 16 KB ASCII header and probes first/last record timestamps of a Neuralynx / Persyst .ncs file.
 */
export async function parseNcsSegment(
  file: BlobLike,
  fileName: string
): Promise<NcsSegmentMeta> {
  const headerSize = Math.min(file.size, NCS_HEADER_SIZE);
  if (headerSize < 512) {
    throw new Error(`File "${fileName}" is too small for a valid .ncs file (${file.size} bytes).`);
  }

  const headerBuf = await file.slice(0, headerSize).arrayBuffer();
  const text = new TextDecoder('ascii').decode(headerBuf);

  // Extract sampling frequency
  let samplingRate = 0;
  const fsMatch = text.match(/(?:##|-|\s)SamplingFrequency\s+([0-9.]+)/i);
  if (fsMatch) {
    samplingRate = parseFloat(fsMatch[1]);
  }

  // Extract ADBitVolts (conversion factor to Volts)
  let adBitVolts = 0;
  const bitVoltsMatch = text.match(/(?:##|-|\s)ADBitVolts\s+([0-9.eE+-]+)/i);
  if (bitVoltsMatch) {
    adBitVolts = parseFloat(bitVoltsMatch[1]);
  }

  // Extract channel name from header or filename
  const { baseName, suffixNum } = parseNcsFileNameParts(fileName);
  let acqEntName = '';
  const labelMatch = text.match(/(?:##|-|\s)(?:AcqEntName|ChannelName)\s+([^\r\n]+)/i);
  if (labelMatch) {
    acqEntName = labelMatch[1].trim();
  }

  const label = acqEntName || baseName || 'CSC';
  // Canonical grouping key strips any trailing _0001 suffix from AcqEntName too
  const canonicalKey = label.replace(/_\d{1,5}$/, '').trim().toLowerCase();

  const timeCreatedIso = parseTimeCreated(text);

  // Number of 1044-byte binary records
  const dataBytes = Math.max(0, file.size - NCS_HEADER_SIZE);
  const recordCount = Math.floor(dataBytes / NCS_RECORD_SIZE);

  let firstTimestampUs = 0n;
  let lastTimestampUs = 0n;

  if (recordCount > 0) {
    const probeLen = Math.min(dataBytes, NCS_RECORD_SIZE * 2);
    const probeBuf = await file.slice(NCS_HEADER_SIZE, NCS_HEADER_SIZE + probeLen).arrayBuffer();
    const dv = new DataView(probeBuf);

    firstTimestampUs = dv.getBigUint64(0, true);

    if (samplingRate <= 0 && probeLen >= NCS_RECORD_SIZE * 2) {
      const nextTimestampUs = dv.getBigUint64(NCS_RECORD_SIZE, true);
      const dtUs = Number(nextTimestampUs - firstTimestampUs);
      if (dtUs > 0) {
        samplingRate = Math.round((SAMPLES_PER_RECORD / dtUs) * 1e6);
      }
    }

    // Probe last record timestamp
    const lastRecOff = NCS_HEADER_SIZE + (recordCount - 1) * NCS_RECORD_SIZE;
    const lastBuf = await file.slice(lastRecOff, lastRecOff + 8).arrayBuffer();
    lastTimestampUs = new DataView(lastBuf).getBigUint64(0, true);
  }

  if (samplingRate <= 0) {
    samplingRate = 2000;
  }

  if (adBitVolts <= 0 || !isFinite(adBitVolts)) {
    adBitVolts = 1000e-6 / 32768;
  }

  const scaleUv = adBitVolts * 1e6;
  const totalSamples = recordCount * SAMPLES_PER_RECORD;
  const durationSeconds = samplingRate > 0 ? totalSamples / samplingRate : 0;

  return {
    label,
    canonicalKey,
    segmentSuffixNum: suffixNum,
    samplingRate,
    adBitVolts,
    scaleUv,
    recordCount,
    durationSeconds,
    firstTimestampUs,
    lastTimestampUs,
    timeCreatedIso,
    file,
    fileName,
    startSec: 0,
  };
}

/**
 * Backward-compatible single-file header parser returning a 1-segment NcsChannelMeta.
 */
export async function parseNcsHeader(
  file: BlobLike,
  fileName: string,
  channelIndex: number = 0
): Promise<NcsChannelMeta> {
  const seg = await parseNcsSegment(file, fileName);
  return {
    channelIndex,
    label: seg.label,
    samplingRate: seg.samplingRate,
    adBitVolts: seg.adBitVolts,
    scaleUv: seg.scaleUv,
    recordCount: seg.recordCount,
    durationSeconds: seg.durationSeconds,
    firstTimestampUs: seg.firstTimestampUs,
    timeCreatedIso: seg.timeCreatedIso,
    segments: [seg],
    file: seg.file,
    fileName: seg.fileName,
  };
}

/**
 * Groups multi-segment Neuralynx `.ncs` files (e.g., 4-hour auto-splits like
 * `CA3D.ncs`, `CA3D_0001.ncs`, `CA3D_0002.ncs`) by canonical channel name and
 * stitches sequential segments chronologically into continuous logical channels.
 *
 * Distinct channels or simultaneous recordings with identical timestamps are kept separate.
 */
export function stitchNcsChannels(segments: NcsSegmentMeta[]): NcsChannelMeta[] {
  if (segments.length === 0) return [];

  // Group by canonical channel key while preserving first-seen channel order
  const groups = new Map<string, NcsSegmentMeta[]>();
  for (const seg of segments) {
    let list = groups.get(seg.canonicalKey);
    if (!list) {
      list = [];
      groups.set(seg.canonicalKey, list);
    }
    list.push(seg);
  }

  // Determine global start timestamp across all non-zero timestamps
  let globalStartUs: bigint | null = null;
  for (const seg of segments) {
    if (seg.firstTimestampUs > 0n) {
      if (globalStartUs === null || seg.firstTimestampUs < globalStartUs) {
        globalStartUs = seg.firstTimestampUs;
      }
    }
  }

  const stitchedChannels: NcsChannelMeta[] = [];

  for (const [, groupSegs] of groups) {
    // Sort chronologically by firstTimestampUs, then by segmentSuffixNum, then by fileName
    const sorted = [...groupSegs].sort((a, b) => {
      if (a.firstTimestampUs !== b.firstTimestampUs) {
        return a.firstTimestampUs < b.firstTimestampUs ? -1 : 1;
      }
      if (a.segmentSuffixNum !== b.segmentSuffixNum) {
        return a.segmentSuffixNum - b.segmentSuffixNum;
      }
      return a.fileName.localeCompare(b.fileName);
    });

    // Partition into non-overlapping sequential chains.
    // (If two files somehow have the exact same canonicalKey AND identical non-zero start timestamp,
    // keep them as separate channels rather than overwriting each other.)
    const chains: NcsSegmentMeta[][] = [];
    for (const seg of sorted) {
      let placed = false;
      for (const chain of chains) {
        const last = chain[chain.length - 1];
        const sameExactStart =
          seg.firstTimestampUs > 0n &&
          last.firstTimestampUs > 0n &&
          seg.firstTimestampUs === last.firstTimestampUs;
        if (!sameExactStart) {
          chain.push(seg);
          placed = true;
          break;
        }
      }
      if (!placed) {
        chains.push([seg]);
      }
    }

    for (const chain of chains) {
      // Assign startSec for each segment in the chain
      let cursorSec = 0;
      for (let i = 0; i < chain.length; i++) {
        const seg = chain[i];
        if (globalStartUs !== null && seg.firstTimestampUs > 0n) {
          const tsSec = Number(seg.firstTimestampUs - globalStartUs) / 1e6;
          // If the timestamp is within 2 seconds of cursorSec, snap seamlessly when contiguous,
          // otherwise respect the real timestamp offset (allowing true recording gaps).
          if (i > 0 && Math.abs(tsSec - cursorSec) < 0.05) {
            seg.startSec = cursorSec;
          } else {
            seg.startSec = Math.max(cursorSec, tsSec);
          }
        } else {
          seg.startSec = cursorSec;
        }
        cursorSec = seg.startSec + seg.durationSeconds;
      }

      const first = chain[0];
      const totalRecords = chain.reduce((acc, s) => acc + s.recordCount, 0);
      const totalDuration = chain.reduce(
        (acc, s) => Math.max(acc, s.startSec + s.durationSeconds),
        0
      );

      stitchedChannels.push({
        channelIndex: stitchedChannels.length,
        label: first.label.replace(/_\d{1,5}$/, '').trim() || first.label,
        samplingRate: first.samplingRate,
        adBitVolts: first.adBitVolts,
        scaleUv: first.scaleUv,
        recordCount: totalRecords,
        durationSeconds: totalDuration,
        firstTimestampUs: first.firstTimestampUs,
        timeCreatedIso: first.timeCreatedIso,
        segments: chain,
        file: first.file,
        fileName: first.fileName,
      });
    }
  }

  return stitchedChannels;
}

/**
 * Builds an EdfHeaderInfo compatible metadata structure from a collection of NCS channels.
 */
export function buildNcsHeaderInfo(
  channels: NcsChannelMeta[],
  displayName: string
): EdfHeaderInfo {
  const maxDuration = Math.max(...channels.map((c) => c.durationSeconds), 0);
  const primaryFs = channels[0]?.samplingRate ?? 2000;

  let startIso = channels.find((c) => c.timeCreatedIso)?.timeCreatedIso ?? null;
  let startDate = new Date().toLocaleDateString('en-GB').replace(/\//g, '.');
  let startTime = new Date().toLocaleTimeString('en-GB').replace(/:/g, '.');
  if (startIso) {
    const dt = new Date(startIso);
    if (!isNaN(dt.getTime())) {
      const pad = (n: number) => String(n).padStart(2, '0');
      startDate = `${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth() + 1)}.${String(dt.getUTCFullYear()).slice(-2)}`;
      startTime = `${pad(dt.getUTCHours())}.${pad(dt.getUTCMinutes())}.${pad(dt.getUTCSeconds())}`;
    }
  } else {
    startIso = new Date().toISOString();
  }

  const signals: EdfSignalInfo[] = channels.map((ch, idx) => ({
    index: idx,
    label: ch.label,
    transducer: 'Neuralynx / Persyst NCS',
    phys_dim: 'µV',
    phys_min: -32768 * ch.scaleUv,
    phys_max: 32767 * ch.scaleUv,
    dig_min: -32768,
    dig_max: 32767,
    prefilter: '',
    samples_per_record: SAMPLES_PER_RECORD,
    gain: ch.scaleUv,
    offset: 0,
    byte_offset_in_record: 0,
    sample_rate: ch.samplingRate,
    is_annotation: false,
    occurrence: 0,
  }));

  const dataSignals = signals.map((_, i) => i);

  return {
    version: '0 (Neuralynx / Persyst NCS)',
    patient: 'Persyst / Neuralynx Recording',
    recording: displayName,
    start_date: startDate,
    start_time: startTime,
    start_iso: startIso,
    header_bytes: NCS_HEADER_SIZE,
    reserved: 'NCS',
    is_edfplus: false,
    is_discontinuous: false,
    num_records: Math.max(...channels.map((c) => c.recordCount), 0),
    num_records_declared: Math.max(...channels.map((c) => c.recordCount), 0),
    record_duration: SAMPLES_PER_RECORD / primaryFs,
    record_bytes: NCS_RECORD_SIZE,
    signals,
    data_signals: dataSignals,
    annotation_signals: [],
    duration_seconds: maxDuration,
    warnings: [],
  };
}

/**
 * Reads calibrated samples [localStartSample, localEndSample) from a single NCS segment file.
 */
async function readSingleSegmentSamples(
  seg: NcsSegmentMeta,
  localStartSample: number,
  localEndSample: number
): Promise<Float32Array> {
  const maxSamples = seg.recordCount * SAMPLES_PER_RECORD;
  const startSample = Math.max(0, localStartSample);
  const endSample = Math.min(maxSamples, localEndSample);
  const numSamples = endSample - startSample;
  if (numSamples <= 0 || seg.recordCount <= 0) {
    return new Float32Array(0);
  }

  const startRecord = Math.floor(startSample / SAMPLES_PER_RECORD);
  const endRecord = Math.min(seg.recordCount - 1, Math.floor((endSample - 1) / SAMPLES_PER_RECORD));
  const numRecords = endRecord - startRecord + 1;

  const result = new Float32Array(numSamples);
  const scale = seg.scaleUv;

  // Read in <= 8 MB record-aligned chunks so multi-minute high-rate exports never stall File.slice()
  const MAX_CHUNK_RECORDS = Math.max(1, Math.floor((8 * 1024 * 1024) / NCS_RECORD_SIZE));
  let outIdx = 0;

  for (let recOff = 0; recOff < numRecords; recOff += MAX_CHUNK_RECORDS) {
    const chunkRecs = Math.min(MAX_CHUNK_RECORDS, numRecords - recOff);
    const chunkStartRec = startRecord + recOff;
    const byteStart = NCS_HEADER_SIZE + chunkStartRec * NCS_RECORD_SIZE;
    const byteLen = chunkRecs * NCS_RECORD_SIZE;

    let buffer: ArrayBuffer;
    try {
      buffer = await seg.file.slice(byteStart, byteStart + byteLen).arrayBuffer();
    } catch (err: any) {
      const msg = err?.message || String(err);
      if (err?.name === 'NotFoundError' || /NotFoundError|could not be found/i.test(msg)) {
        throw new Error(
          `NotFoundError reading "${seg.fileName}": the browser lost access to this local file.`
        );
      }
      throw err;
    }
    const dv = new DataView(buffer);

    for (let r = 0; r < chunkRecs; r++) {
      const recordGlobalIdx = chunkStartRec + r;
      const recBase = r * NCS_RECORD_SIZE;
      const recStartSample = recordGlobalIdx * SAMPLES_PER_RECORD;
      const recEndSample = recStartSample + SAMPLES_PER_RECORD;

      const takeStart = Math.max(startSample, recStartSample);
      const takeEnd = Math.min(endSample, recEndSample);

      if (takeStart < takeEnd) {
        const offsetInRecord = takeStart - recStartSample;
        const count = takeEnd - takeStart;
        const sampleByteBase = recBase + 20 + offsetInRecord * 2;
        for (let s = 0; s < count; s++) {
          const rawInt16 = dv.getInt16(sampleByteBase + s * 2, true);
          result[outIdx++] = rawInt16 * scale;
        }
      }
    }
  }

  return result;
}

/**
 * Reads a calibrated segment of samples [t0, t1] from a (possibly multi-segment stitched)
 * NCS channel in physical µV. Seamlessly spans segment boundaries and zero-fills any gaps.
 */
export async function readNcsChannelSlice(
  ch: NcsChannelMeta,
  t0: number,
  t1: number
): Promise<Float32Array> {
  if (t0 >= t1 || ch.recordCount <= 0 || ch.samplingRate <= 0 || ch.segments.length === 0) {
    return new Float32Array(0);
  }

  const fs = ch.samplingRate;
  const totalSamples = Math.round(ch.durationSeconds * fs);
  const startSample = Math.max(0, Math.floor(t0 * fs));
  const endSample = Math.min(totalSamples, Math.ceil(t1 * fs));
  const numRequestedSamples = endSample - startSample;

  if (numRequestedSamples <= 0) {
    return new Float32Array(0);
  }

  // Fast path: single-segment channel starting at 0
  if (ch.segments.length === 1 && ch.segments[0].startSec === 0) {
    return readSingleSegmentSamples(ch.segments[0], startSample, endSample);
  }

  const result = new Float32Array(numRequestedSamples);

  for (const seg of ch.segments) {
    const segStartSample = Math.round(seg.startSec * fs);
    const segLenSamples = seg.recordCount * SAMPLES_PER_RECORD;
    const segEndSample = segStartSample + segLenSamples;

    const overlapStart = Math.max(startSample, segStartSample);
    const overlapEnd = Math.min(endSample, segEndSample);

    if (overlapStart < overlapEnd) {
      const localStart = overlapStart - segStartSample;
      const localEnd = overlapEnd - segStartSample;
      const segSamples = await readSingleSegmentSamples(seg, localStart, localEnd);
      const dstOff = overlapStart - startSample;
      result.set(segSamples, dstOff);
    }
  }

  return result;
}
