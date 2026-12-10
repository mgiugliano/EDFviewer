import type { Annotation, BlobLike, EdfHeaderInfo, EdfSignalInfo } from '../types.js';

export interface PersystChannelMeta {
  index: number;
  label: string;
  scaleUv: number;
  samplingRate: number;
}

export interface PersystParsedInfo {
  header: EdfHeaderInfo;
  samplingRate: number;
  waveformFormat: number; // 0 = int16, 1 = int32, 2 = float32
  bytesPerSample: number;
  numChannels: number;
  channels: PersystChannelMeta[];
  durationSeconds: number;
  annotations: Annotation[];
  datFileName?: string;
}

/**
 * Parses `[Comments]` and `[Events]` annotations from a Persyst `.lay` file
 * (including companion `.lay` files accompanying Neuralynx `.ncs` sessions).
 */
export async function parsePersystAnnotations(layFile: BlobLike): Promise<Annotation[]> {
  const buf = await layFile.slice(0, layFile.size).arrayBuffer();
  const text = new TextDecoder('utf-8').decode(buf);
  const lines = text.split(/\r?\n/);

  let currentSection = '';
  const annotations: Annotation[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;

    if (line.startsWith('[') && line.endsWith(']')) {
      currentSection = line.slice(1, -1).trim().toLowerCase();
      continue;
    }

    if (currentSection === 'comments') {
      // Format: onset,duration,flag,color,text (e.g. "1229.038611,0.000000,0,65536,Spike train start (35.1)")
      const parts = line.split(',');
      if (parts.length >= 2) {
        const onset = parseFloat(parts[0].trim());
        if (!isNaN(onset)) {
          const durVal = parseFloat(parts[1].trim());
          const duration = !isNaN(durVal) && durVal > 0 ? durVal : null;
          const labelText =
            parts.length >= 5
              ? parts.slice(4).join(',').trim()
              : parts.slice(parts.length >= 3 ? 2 : 1).join(',').trim();
          if (labelText) {
            annotations.push({ onset, duration, text: labelText });
          }
        }
      }
    } else if (currentSection === 'events') {
      const eqIdx = line.indexOf('=');
      const key = eqIdx !== -1 ? line.slice(0, eqIdx).trim() : '';
      const val = eqIdx !== -1 ? line.slice(eqIdx + 1).trim() : line;
      const parts = val.split(',').map((p) => p.trim());
      if (parts.length >= 1) {
        const onset = parseFloat(parts[0]);
        if (!isNaN(onset)) {
          const durNum = parts.length >= 2 ? parseFloat(parts[1]) : NaN;
          const duration = !isNaN(durNum) ? durNum : 0;
          const eventText =
            parts.length >= 3
              ? parts[2]
              : parts.length === 2 && isNaN(durNum)
                ? parts[1]
                : key;
          annotations.push({
            onset,
            duration,
            text: eventText || 'Event',
          });
        }
      }
    }
  }

  annotations.sort((a, b) => a.onset - b.onset);
  return annotations;
}

export interface PersystExportAnnotation {
  onset: number;
  duration?: number | null;
  label: string;
  channel?: string;
  note?: string;
}

export interface PersystLayExportOptions {
  recordingFileName?: string;
  originalLayText?: string;
  mainsFrequencyHz?: number;
}

/**
 * Exports viewer annotations as a Persyst-compatible `.lay` file with Windows CRLF (`\r\n`)
 * line endings.
 *
 * When `originalLayText` is provided (from a loaded Persyst `.lay/.dat` or Neuralynx companion `.lay`),
 * ALL original sections (`[FileInfo]`, `[Patient]`, `[ChannelMap]`, `[SampleTimes]`, etc.) are preserved
 * verbatim and ONLY the `[Comments]` section is updated — preventing Persyst open errors.
 *
 * When generating a fresh `.lay` without a template, `File=` is guaranteed to reference the actual
 * waveform file (e.g. `.ncs`, `.dat`, `.edf`) and never self-reference a `.lay` file.
 */
export function exportPersystLay(
  annotations: PersystExportAnnotation[],
  recordingFileOrOptions?: string | PersystLayExportOptions,
  mainsFrequencyHzArg: number = 50
): string {
  const opts: PersystLayExportOptions =
    typeof recordingFileOrOptions === 'string'
      ? { recordingFileName: recordingFileOrOptions, mainsFrequencyHz: mainsFrequencyHzArg }
      : recordingFileOrOptions || {};

  const mainsFrequencyHz = opts.mainsFrequencyHz ?? mainsFrequencyHzArg;
  const sorted = [...annotations].sort((a, b) => a.onset - b.onset);

  const commentLines: string[] = [];
  for (const ann of sorted) {
    const onset = Number.isFinite(ann.onset) ? Math.max(0, ann.onset) : 0;
    const dur =
      ann.duration !== undefined && ann.duration !== null && Number.isFinite(ann.duration)
        ? Math.max(0, ann.duration)
        : 0;

    let text = (ann.label || 'Event').replace(/[\r\n\t]+/g, ' ').trim();
    if (ann.note && ann.note.trim()) {
      const cleanNote = ann.note.replace(/[\r\n\t]+/g, ' ').trim();
      if (cleanNote !== text) {
        text = `${text} - ${cleanNote}`;
      }
    }
    if (ann.channel && ann.channel !== 'ALL' && !text.includes(ann.channel)) {
      text = `${text} (${ann.channel})`;
    }

    commentLines.push(`${onset.toFixed(6)},${dur.toFixed(6)},0,65536,${text}`);
  }

  // Case 1: Preserve original .lay template verbatim, replacing ONLY the [Comments] section
  if (opts.originalLayText && opts.originalLayText.trim().length > 0) {
    const rawLines = opts.originalLayText.split(/\r?\n/);
    const preserved: string[] = [];
    let skippingComments = false;
    let inFileInfo = false;

    const cleanFallbackFile = (opts.recordingFileName || '')
      .replace(/\s*\(\+\d+\s+files?\)\s*$/i, '')
      .trim();

    for (const line of rawLines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        const sec = trimmed.slice(1, -1).trim().toLowerCase();
        skippingComments = sec === 'comments';
        inFileInfo = sec === 'fileinfo';
        if (!skippingComments) {
          preserved.push(line);
        }
        continue;
      }

      if (skippingComments) {
        continue;
      }

      // Guard: if original [FileInfo] somehow self-referenced a .lay file, repair it
      if (
        inFileInfo &&
        /^file\s*=/i.test(trimmed) &&
        trimmed.toLowerCase().endsWith('.lay') &&
        cleanFallbackFile &&
        !cleanFallbackFile.toLowerCase().endsWith('.lay')
      ) {
        preserved.push(`File=${cleanFallbackFile}`);
        continue;
      }

      preserved.push(line);
    }

    // Trim trailing empty lines before appending clean [Comments]
    while (preserved.length > 0 && preserved[preserved.length - 1].trim() === '') {
      preserved.pop();
    }

    const out = [...preserved, '', '[Comments]', ...commentLines];
    return out.join('\r\n') + '\r\n';
  }

  // Case 2: Generate fresh [FileInfo] + [Comments]
  // Strip UI multi-file suffix like " (+13 files)" if present
  let cleanFile = (opts.recordingFileName || 'recording.ncs')
    .replace(/\s*\(\+\d+\s+files?\)\s*$/i, '')
    .trim();

  // Never self-reference a .lay file in File=
  if (cleanFile.toLowerCase().endsWith('.lay')) {
    cleanFile = cleanFile.slice(0, -4) + '.dat';
  }

  const lower = cleanFile.toLowerCase();
  let fileType = 'Neuralynx';
  if (lower.endsWith('.edf') || lower.endsWith('.rec')) {
    fileType = 'EDF';
  } else if (lower.endsWith('.dat')) {
    fileType = 'Persyst';
  } else if (lower.endsWith('.adicht')) {
    fileType = 'LabChart';
  }

  const lines: string[] = [
    '[FileInfo]',
    `File=${cleanFile}`,
    `FileType=${fileType}`,
    `MainsFrequency=${mainsFrequencyHz}`,
    '',
    '[Comments]',
    ...commentLines,
  ];

  return lines.join('\r\n') + '\r\n';
}

/**
 * Parses a Persyst .lay header text file and pairs it with the binary .dat file.
 */
export async function parsePersystLay(
  layFile: BlobLike,
  datFile: BlobLike | null,
  layFileName: string
): Promise<PersystParsedInfo> {
  const buf = await layFile.slice(0, layFile.size).arrayBuffer();
  const text = new TextDecoder('utf-8').decode(buf);
  const lines = text.split(/\r?\n/);

  let currentSection = '';
  const sections: Record<string, Record<string, string>> = {};

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;

    if (line.startsWith('[') && line.endsWith(']')) {
      currentSection = line.slice(1, -1).trim();
      if (!sections[currentSection]) {
        sections[currentSection] = {};
      }
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx !== -1 && currentSection) {
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim();
      sections[currentSection][key] = val;
    }
  }

  // FileInfo section
  const fileInfo = sections['FileInfo'] || sections['fileinfo'] || {};
  const samplingRate = parseFloat(fileInfo['SamplingRate'] || fileInfo['samplingrate'] || '256') || 256;
  const numChannelsDeclared = parseInt(
    fileInfo['NumberOfChannels'] || fileInfo['numberofchannels'] || fileInfo['Channels'] || '0',
    10
  );
  const waveformFormat = parseInt(fileInfo['WaveformFormat'] || fileInfo['waveformformat'] || '0', 10);
  const datFileRef = fileInfo['File'] || fileInfo['file'] || undefined;

  let bytesPerSample = 2;
  if (waveformFormat === 1 || waveformFormat === 2) {
    bytesPerSample = 4;
  }

  // Channel labels & calibrations
  const channelMap = sections['ChannelMap'] || sections['channelmap'] || sections['Channels'] || {};
  const calibrationSec = sections['Calibration'] || sections['calibration'] || {};

  const channelKeys = Object.keys(channelMap)
    .filter((k) => /^Channel\d+$/i.test(k))
    .sort((a, b) => {
      const numA = parseInt(a.replace(/\D/g, ''), 10) || 0;
      const numB = parseInt(b.replace(/\D/g, ''), 10) || 0;
      return numA - numB;
    });

  const numChannels = channelKeys.length > 0 ? channelKeys.length : Math.max(1, numChannelsDeclared);
  const channels: PersystChannelMeta[] = [];

  for (let i = 0; i < numChannels; i++) {
    const key = `Channel${i + 1}`;
    const label = channelMap[key] || channelMap[`channel${i + 1}`] || `Ch ${i + 1}`;
    
    // Scale or Calibration
    const calVal = parseFloat(
      calibrationSec[`Calibration${i + 1}`] ||
      calibrationSec[`Scale${i + 1}`] ||
      calibrationSec[`calibration${i + 1}`] ||
      '1.0'
    );
    const scaleUv = !isNaN(calVal) && calVal !== 0 ? calVal : 1.0;

    channels.push({
      index: i,
      label,
      scaleUv,
      samplingRate,
    });
  }

  // Duration from .dat file size if present
  let durationSeconds = 0;
  if (datFile && datFile.size > 0 && numChannels > 0) {
    const frameBytes = numChannels * bytesPerSample;
    const totalFrames = Math.floor(datFile.size / frameBytes);
    durationSeconds = totalFrames / samplingRate;
  }

  // Parse annotations / events from [Events] and [Comments] sections
  const annotations = await parsePersystAnnotations(layFile);

  // Patient / Recording Info
  const patientSec = sections['Patient'] || sections['patient'] || {};
  const testDate = patientSec['TestDate'] || new Date().toLocaleDateString('en-GB').replace(/\//g, '.');
  const testTime = patientSec['TestTime'] || new Date().toLocaleTimeString('en-GB').replace(/:/g, '.');
  const patientId = patientSec['PatientID'] || patientSec['ID'] || 'Persyst Subject';

  const signals: EdfSignalInfo[] = channels.map((ch, idx) => ({
    index: idx,
    label: ch.label,
    transducer: 'Persyst Lay',
    phys_dim: 'µV',
    phys_min: -32768 * ch.scaleUv,
    phys_max: 32767 * ch.scaleUv,
    dig_min: -32768,
    dig_max: 32767,
    prefilter: '',
    samples_per_record: Math.round(samplingRate),
    gain: ch.scaleUv,
    offset: 0,
    byte_offset_in_record: 0,
    sample_rate: samplingRate,
    is_annotation: false,
    occurrence: 0,
  }));

  const header: EdfHeaderInfo = {
    version: '0 (Persyst .lay/.dat)',
    patient: patientId,
    recording: layFileName,
    start_date: testDate,
    start_time: testTime,
    start_iso: null,
    header_bytes: layFile.size,
    reserved: 'PERSYST',
    is_edfplus: false,
    is_discontinuous: false,
    num_records: Math.ceil(durationSeconds),
    num_records_declared: Math.ceil(durationSeconds),
    record_duration: 1.0,
    record_bytes: numChannels * bytesPerSample * Math.round(samplingRate),
    signals,
    data_signals: signals.map((_, i) => i),
    annotation_signals: [],
    duration_seconds: durationSeconds,
    warnings: [],
    original_lay_text: text,
    primary_data_file: datFileRef || layFileName.replace(/\.lay$/i, '.dat'),
  };

  return {
    header,
    samplingRate,
    waveformFormat,
    bytesPerSample,
    numChannels,
    channels,
    durationSeconds,
    annotations,
    datFileName: datFileRef,
  };
}

/**
 * Reads a slice of samples [t0, t1] from an interleaved Persyst .dat file for MULTIPLE channels
 * in a SINGLE chunked disk pass (<= 8 MB per File.slice), avoiding redundant 28x I/O on large exports.
 */
export async function readPersystMultiChannelSlice(
  datFile: BlobLike,
  info: PersystParsedInfo,
  channelIndices: number[],
  t0: number,
  t1: number
): Promise<Map<number, Float32Array>> {
  const uniqueChs = Array.from(new Set(channelIndices));
  const outMap = new Map<number, Float32Array>();

  if (
    t0 >= t1 ||
    datFile.size <= 0 ||
    info.numChannels <= 0 ||
    info.samplingRate <= 0 ||
    uniqueChs.length === 0
  ) {
    for (const ch of uniqueChs) outMap.set(ch, new Float32Array(0));
    return outMap;
  }

  const fs = info.samplingRate;
  const numCh = info.numChannels;
  const bytesPerSample = info.bytesPerSample;
  const frameBytes = numCh * bytesPerSample;

  const totalFramesInFile = Math.floor(datFile.size / frameBytes);
  const startFrame = Math.max(0, Math.floor(t0 * fs));
  const endFrame = Math.min(totalFramesInFile, Math.ceil(t1 * fs));
  const numFrames = endFrame - startFrame;

  if (numFrames <= 0) {
    for (const ch of uniqueChs) outMap.set(ch, new Float32Array(0));
    return outMap;
  }

  for (const ch of uniqueChs) {
    outMap.set(ch, new Float32Array(numFrames));
  }

  // Read in <= 8 MB frame-aligned chunks so Chrome never chokes on giant File.slice() calls
  const MAX_CHUNK_BYTES = 8 * 1024 * 1024;
  const framesPerChunk = Math.max(1, Math.floor(MAX_CHUNK_BYTES / frameBytes));

  for (let frameOffset = 0; frameOffset < numFrames; frameOffset += framesPerChunk) {
    const chunkFrames = Math.min(framesPerChunk, numFrames - frameOffset);
    const byteStart = (startFrame + frameOffset) * frameBytes;
    const byteLen = chunkFrames * frameBytes;

    const buf = await datFile.slice(byteStart, byteStart + byteLen).arrayBuffer();
    const dv = new DataView(buf);

    for (const ch of uniqueChs) {
      const dest = outMap.get(ch)!;
      const chMeta = info.channels[ch];
      const scale = chMeta ? chMeta.scaleUv : 1.0;
      const channelByteOffset = ch * bytesPerSample;

      if (info.waveformFormat === 0) {
        for (let f = 0; f < chunkFrames; f++) {
          dest[frameOffset + f] = dv.getInt16(f * frameBytes + channelByteOffset, true) * scale;
        }
      } else if (info.waveformFormat === 1) {
        for (let f = 0; f < chunkFrames; f++) {
          dest[frameOffset + f] = dv.getInt32(f * frameBytes + channelByteOffset, true) * scale;
        }
      } else if (info.waveformFormat === 2) {
        for (let f = 0; f < chunkFrames; f++) {
          dest[frameOffset + f] = dv.getFloat32(f * frameBytes + channelByteOffset, true) * scale;
        }
      }
    }
  }

  return outMap;
}

/**
 * Reads a slice of samples [t0, t1] from an interleaved Persyst .dat file for a specific channel.
 */
export async function readPersystChannelSlice(
  datFile: BlobLike,
  info: PersystParsedInfo,
  channelIndex: number,
  t0: number,
  t1: number
): Promise<Float32Array> {
  const map = await readPersystMultiChannelSlice(datFile, info, [channelIndex], t0, t1);
  return map.get(channelIndex) ?? new Float32Array(0);
}
