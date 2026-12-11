import type { Annotation } from './types.js';

export interface EdfExportChannelData {
  label: string;
  transducer?: string;
  unit?: string;
  prefilter?: string;
  sampleRate: number;
  samples: Float32Array;
}

export interface EdfExportOptions {
  patient?: string;
  recording?: string;
  /** Clip start timestamp (Date); defaults to current time if omitted */
  startDate?: Date;
  /** Annotations with onset ALREADY relative to the clip start (0 .. duration) */
  annotations?: Annotation[];
  /** Include the EDF+ TAL annotation channel (defaults to true) */
  includeAnnotations?: boolean;
}

const ASCII_ENCODER = new TextEncoder();

/**
 * Pads or truncates an ASCII string to exact fixed field width `len`.
 * Non-ASCII characters are sanitized to printable ASCII (e.g. µ -> u).
 */
function padAscii(str: string, len: number): string {
  const clean = str
    .replace(/[µμ]/g, 'u')
    .replace(/[^\x20-\x7e]/g, ' ')
    .trim();
  if (clean.length >= len) return clean.slice(0, len);
  return clean.padEnd(len, ' ');
}

/**
 * Formats a floating-point physical bound into an 8-character EDF header field.
 */
function formatEdfFloat8(val: number): string {
  if (!Number.isFinite(val)) return '0       ';
  // Try fixed decimals that fit in 8 chars
  for (let dec = 4; dec >= 0; dec--) {
    const s = val.toFixed(dec);
    if (s.length <= 8) return s.padEnd(8, ' ');
  }
  // Fallback to exponential notation fitting 8 chars
  const exp = val.toExponential(1);
  return exp.slice(0, 8).padEnd(8, ' ');
}

function formatDateDdMmYy(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yr = d.getUTCFullYear() % 100;
  return `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${pad(yr)}`;
}

function formatTimeHhMmSs(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCHours())}.${pad(d.getUTCMinutes())}.${pad(d.getUTCSeconds())}`;
}

function formatEdfPlusStartDate(d: Date): string {
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${day}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

const STRICT_EDFPLUS_PATIENT_RE =
  /^[^\s]+ [MFX] (?:X|\d{2}-(?:JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)-\d{4}) [^\s]+(?:\s+.*)?$/;

/**
 * Formats an EDF+ §2.1.3.3 compliant 80-byte local patient identification field:
 * `<hospital_code|X> <M|F|X> <dd-MMM-yyyy|X> <name_no_spaces|X>`.
 *
 * Strict EDF+ parsers (Persyst, LabChart, EDFbrowser) reject EDF+ mode and ignore
 * the `EDF Annotations` TAL channel if this field does not follow the 4-subfield syntax.
 */
export function formatEdfPlusPatient(raw?: string): string {
  const clean = (raw || '')
    .replace(/[µμ]/g, 'u')
    .replace(/[^\x20-\x7e]/g, ' ')
    .trim();
  if (!clean) return 'X X X X';
  if (STRICT_EDFPLUS_PATIENT_RE.test(clean)) {
    return clean;
  }
  const safeName = clean
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9._-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return `X X X ${safeName || 'X'}`;
}

/**
 * Encodes a single EDF+ TAL record (time-keeping TAL + any annotations in this 1 s record).
 */
function encodeTalRecord(recordIndex: number, recordAnnotations: Annotation[]): Uint8Array {
  // Time-keeping TAL: "+<onset>\x14\x14\x00"
  let talStr = `+${recordIndex}\x14\x14\x00`;

  for (const ann of recordAnnotations) {
    const onset = Math.max(0, ann.onset);
    const onsetStr = Number.isInteger(onset) ? String(onset) : onset.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    const dur = ann.duration ?? 0;
    const durPart =
      dur > 0
        ? `\x15${Number.isInteger(dur) ? String(dur) : dur.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`
        : '';
    // Sanitize control bytes \x00, \x14, \x15 inside annotation text
    const safeText = (ann.text || '')
      .replace(/[\x00\x14\x15\r\n]+/g, ' ')
      .trim();
    if (safeText) {
      talStr += `+${onsetStr}${durPart}\x14${safeText}\x14\x00`;
    }
  }

  return ASCII_ENCODER.encode(talStr);
}

/**
 * Encodes calibrated multi-channel Float32Array waveforms and optional annotations
 * into a standards-compliant EDF+C binary file (`Uint8Array`).
 *
 * Uses 1.0-second data records, dynamic per-channel 16-bit scaling for maximum
 * resolution, and a standard `EDF Annotations` TAL signal when enabled.
 */
export function encodeEdfPlus(
  channels: EdfExportChannelData[],
  options: EdfExportOptions = {}
): Uint8Array {
  if (channels.length === 0) {
    throw new Error('Cannot export EDF+: at least one channel is required.');
  }

  const includeAnnotations = options.includeAnnotations !== false;
  const recordDuration = 1.0;

  // Compute total duration in seconds across all channels
  let maxDurationSec = 0;
  for (const ch of channels) {
    const fs = Math.max(1, Math.round(ch.sampleRate));
    const dur = ch.samples.length / fs;
    if (dur > maxDurationSec) maxDurationSec = dur;
  }
  const numRecords = Math.max(1, Math.ceil(maxDurationSec / recordDuration));

  // Bucket annotations into their corresponding 1-second data records
  const annotationsByRecord: Annotation[][] = Array.from({ length: numRecords }, () => []);
  if (includeAnnotations && options.annotations && options.annotations.length > 0) {
    const sorted = [...options.annotations].sort((a, b) => a.onset - b.onset);
    for (const ann of sorted) {
      if (!Number.isFinite(ann.onset) || ann.onset < 0 || ann.onset > numRecords) continue;
      const recIdx = Math.min(numRecords - 1, Math.max(0, Math.floor(ann.onset / recordDuration)));
      annotationsByRecord[recIdx].push(ann);
    }
  }

  // Pre-encode all TAL records to determine exact required EDF Annotations samples_per_record
  let talBuffers: Uint8Array[] = [];
  let annotSamplesPerRecord = 0;
  if (includeAnnotations) {
    let maxTalBytes = 0;
    talBuffers = annotationsByRecord.map((anns, r) => {
      const buf = encodeTalRecord(r, anns);
      if (buf.byteLength > maxTalBytes) maxTalBytes = buf.byteLength;
      return buf;
    });
    // Each sample in EDF is 2 bytes (int16); enforce minimum 60 samples (120 bytes)
    // and +2 trailing NUL sentinel bytes for strict C-based EDF+ TAL parsers
    annotSamplesPerRecord = Math.max(60, Math.ceil((maxTalBytes + 2) / 2));
  }

  // Compute per-channel physical min/max for optimal 16-bit dynamic range
  const chMeta = channels.map((ch) => {
    const spr = Math.max(1, Math.round(ch.sampleRate));
    let minV = Infinity;
    let maxV = -Infinity;
    for (let i = 0; i < ch.samples.length; i++) {
      const v = ch.samples[i];
      if (!Number.isFinite(v)) continue;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
      minV = -100;
      maxV = 100;
    } else if (Math.abs(maxV - minV) < 1e-6) {
      minV -= 1;
      maxV += 1;
    } else {
      const pad = (maxV - minV) * 0.05;
      minV -= pad;
      maxV += pad;
    }
    // Parse back the exact formatted 8-char floats so encoding matches header bounds exactly
    const physMinStr = formatEdfFloat8(minV);
    const physMaxStr = formatEdfFloat8(maxV);
    let physMin = parseFloat(physMinStr);
    let physMax = parseFloat(physMaxStr);
    if (!Number.isFinite(physMin) || !Number.isFinite(physMax) || physMax <= physMin) {
      physMin = -32768;
      physMax = 32767;
    }
    return {
      ch,
      spr,
      physMin,
      physMax,
      physMinStr: formatEdfFloat8(physMin),
      physMaxStr: formatEdfFloat8(physMax),
    };
  });

  const numSignals = channels.length + (includeAnnotations ? 1 : 0);
  const headerBytes = 256 + numSignals * 256;
  const recordSamplesTotal =
    chMeta.reduce((acc, m) => acc + m.spr, 0) + (includeAnnotations ? annotSamplesPerRecord : 0);
  const recordBytes = recordSamplesTotal * 2;
  const totalBytes = headerBytes + numRecords * recordBytes;

  const out = new Uint8Array(totalBytes);
  const dv = new DataView(out.buffer);

  // 1. Write 256-byte Main EDF+ Header
  const dt = options.startDate && !isNaN(options.startDate.getTime()) ? options.startDate : new Date();
  const patientField = padAscii(formatEdfPlusPatient(options.patient), 80);
  const recordingField = padAscii(
    options.recording || `Startdate ${formatEdfPlusStartDate(dt)} X X EDFViewer`,
    80
  );

  const mainHeaderStr =
    padAscii('0', 8) +
    patientField +
    recordingField +
    padAscii(formatDateDdMmYy(dt), 8) +
    padAscii(formatTimeHhMmSs(dt), 8) +
    padAscii(String(headerBytes), 8) +
    padAscii(includeAnnotations ? 'EDF+C' : '', 44) +
    padAscii(String(numRecords), 8) +
    padAscii('1', 8) +
    padAscii(String(numSignals), 4);

  out.set(ASCII_ENCODER.encode(mainHeaderStr), 0);

  // 2. Write Per-Signal Columnar Header Fields (256 * numSignals bytes)
  const labels: string[] = [];
  const transducers: string[] = [];
  const physDims: string[] = [];
  const physMins: string[] = [];
  const physMaxs: string[] = [];
  const digMins: string[] = [];
  const digMaxs: string[] = [];
  const prefilters: string[] = [];
  const sprs: string[] = [];
  const reserveds: string[] = [];

  for (const m of chMeta) {
    labels.push(padAscii(m.ch.label, 16));
    transducers.push(padAscii(m.ch.transducer || '', 80));
    physDims.push(padAscii(m.ch.unit || 'uV', 8));
    physMins.push(m.physMinStr);
    physMaxs.push(m.physMaxStr);
    digMins.push(padAscii('-32768', 8));
    digMaxs.push(padAscii('32767', 8));
    prefilters.push(padAscii(m.ch.prefilter || '', 80));
    sprs.push(padAscii(String(m.spr), 8));
    reserveds.push(padAscii('', 32));
  }

  if (includeAnnotations) {
    labels.push(padAscii('EDF Annotations', 16));
    transducers.push(padAscii('', 80));
    physDims.push(padAscii('', 8));
    physMins.push(padAscii('-1', 8));
    physMaxs.push(padAscii('1', 8));
    digMins.push(padAscii('-32768', 8));
    digMaxs.push(padAscii('32767', 8));
    prefilters.push(padAscii('', 80));
    sprs.push(padAscii(String(annotSamplesPerRecord), 8));
    reserveds.push(padAscii('', 32));
  }

  const sigHeaderStr =
    labels.join('') +
    transducers.join('') +
    physDims.join('') +
    physMins.join('') +
    physMaxs.join('') +
    digMins.join('') +
    digMaxs.join('') +
    prefilters.join('') +
    sprs.join('') +
    reserveds.join('');

  out.set(ASCII_ENCODER.encode(sigHeaderStr), 256);

  // 3. Write Data Records
  const digMin = -32768;
  const digMax = 32767;
  const digSpan = digMax - digMin; // 65535

  let cursor = headerBytes;
  for (let r = 0; r < numRecords; r++) {
    for (const m of chMeta) {
      const samples = m.ch.samples;
      const spr = m.spr;
      const startIdx = r * spr;
      const physSpan = m.physMax - m.physMin;
      const invGain = digSpan / physSpan;
      const physMin = m.physMin;

      for (let s = 0; s < spr; s++) {
        const idx = startIdx + s;
        const val = idx < samples.length && Number.isFinite(samples[idx]) ? samples[idx] : 0;
        let q = Math.round((val - physMin) * invGain + digMin);
        if (q < digMin) q = digMin;
        else if (q > digMax) q = digMax;
        dv.setInt16(cursor, q, true);
        cursor += 2;
      }
    }

    if (includeAnnotations) {
      const talBytes = talBuffers[r];
      const slotBytes = annotSamplesPerRecord * 2;
      out.set(talBytes.subarray(0, Math.min(talBytes.byteLength, slotBytes)), cursor);
      // Remaining bytes in slot are already 0x00 from Uint8Array initialization
      cursor += slotBytes;
    }
  }

  return out;
}
