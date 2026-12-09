import type { Annotation, BlobLike, EdfHeaderInfo, EdfSignalInfo } from '../types.js';

export interface AdichtBlockRef {
  /** Cumulative start sample index across the whole recording for this channel */
  startSample: number;
  /** Number of samples in this sub-block */
  numSamples: number;
  /** Byte offset of the sub-block header inside the Blocks_0 stream */
  blocksOffset: number;
  /** Scaling factor to apply to raw decoded values to get physical display units */
  scale: number;
  /** Offset to add after scaling */
  offset: number;
}

export interface AdichtChannelMeta {
  index: number;
  channelId: number;
  label: string;
  samplingRate: number;
  unit: string;
  displayUnit: string;
  scaleToDisplay: number;
  offsetToDisplay: number;
  numSamples: number;
  blocks: AdichtBlockRef[];
}

export interface AdichtParsedInfo {
  header: EdfHeaderInfo;
  version: number;
  clusterSize: number;
  channels: AdichtChannelMeta[];
  durationSeconds: number;
  annotations: Annotation[];
  /** Ordered list of cluster indices composing the Blocks_0 stream for O(1) random access */
  blocks0Clusters: number[];
  blocks0Size: number;
  /** LRU cache of decoded sub-blocks keyed by `${channelIndex}:${blockIdx}` */
  blockCache: Map<string, Float32Array>;
}

const ADI_MAGIC_UTF16 = 'ADInstruments Compound File';
const MAX_BLOCK_CACHE_ENTRIES = 96;

interface DirEntry {
  name: string;
  firstCluster: number;
  size: number;
  lastCluster: number;
  type: number; // 1 = storage (dir), 2 = stream
}

/**
 * Checks if a file starts with the ADInstruments Compound File signature.
 */
export async function isAdichtFile(file: BlobLike): Promise<boolean> {
  if (file.size < 512) return false;
  const buf = await file.slice(0, 128).arrayBuffer();
  const text = new TextDecoder('utf-16le').decode(buf);
  return text.startsWith(ADI_MAGIC_UTF16);
}

/**
 * Reads a contiguous byte range from the file at cluster `c`.
 */
async function readCluster(
  file: BlobLike,
  clusterSize: number,
  clusterIndex: number
): Promise<Uint8Array> {
  const byteOffset = 512 + (clusterIndex - 2) * clusterSize;
  if (byteOffset < 0 || byteOffset >= file.size) {
    return new Uint8Array(0);
  }
  const end = Math.min(file.size, byteOffset + clusterSize);
  const buf = await file.slice(byteOffset, end).arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Loads the doubly-linked cluster map (next cluster index per cluster).
 */
async function loadClusterMap(
  file: BlobLike,
  clusterSize: number,
  cmapFirstCluster: number,
  cmapTotalEntries: number
): Promise<Int32Array> {
  const entriesPerPage = clusterSize >> 3; // 8 bytes per entry (int32 next, int32 prev)
  const numPages = Math.max(1, Math.ceil(cmapTotalEntries / entriesPerPage));
  const nextMap = new Int32Array(numPages * entriesPerPage);

  for (let p = 0; p < numPages; p++) {
    const pageBytes = await readCluster(file, clusterSize, cmapFirstCluster + p);
    if (pageBytes.byteLength < 8) break;
    const dv = new DataView(pageBytes.buffer, pageBytes.byteOffset, pageBytes.byteLength);
    const count = Math.min(entriesPerPage, pageBytes.byteLength >> 3);
    const base = p * entriesPerPage;
    for (let i = 0; i < count; i++) {
      nextMap[base + i] = dv.getInt32(i * 8, true);
    }
  }
  return nextMap;
}

/**
 * Follows the cluster chain starting at `firstCluster` and returns the ordered cluster IDs.
 */
function buildClusterChain(
  nextMap: Int32Array,
  firstCluster: number,
  streamSize: number,
  clusterSize: number
): number[] {
  const expectedClusters = Math.max(1, Math.ceil(streamSize / clusterSize));
  const chain: number[] = [];
  let c = firstCluster;
  const maxSteps = Math.min(nextMap.length, expectedClusters + 16);
  while (c >= 2 && c < nextMap.length && chain.length < maxSteps) {
    chain.push(c);
    if (chain.length * clusterSize >= streamSize) break;
    const nxt = nextMap[c];
    if (nxt <= 0 || nxt === c) break;
    c = nxt;
  }
  return chain;
}

/**
 * Reads an entire stream into a Uint8Array.
 */
async function readFullStream(
  file: BlobLike,
  clusterSize: number,
  nextMap: Int32Array,
  firstCluster: number,
  size: number
): Promise<Uint8Array> {
  if (size <= 0 || firstCluster < 2) return new Uint8Array(0);
  const chain = buildClusterChain(nextMap, firstCluster, size, clusterSize);
  const out = new Uint8Array(size);
  let written = 0;
  for (const c of chain) {
    const chunk = await readCluster(file, clusterSize, c);
    const toCopy = Math.min(chunk.length, size - written);
    out.set(chunk.subarray(0, toCopy), written);
    written += toCopy;
    if (written >= size) break;
  }
  return out;
}

/**
 * Random-access byte range read from a stream given its precomputed cluster chain.
 */
async function readStreamRange(
  file: BlobLike,
  clusterSize: number,
  chain: number[],
  streamOffset: number,
  length: number
): Promise<Uint8Array> {
  if (length <= 0 || streamOffset < 0 || chain.length === 0) {
    return new Uint8Array(0);
  }
  const out = new Uint8Array(length);
  let remaining = length;
  let dstOff = 0;
  let curPos = streamOffset;

  while (remaining > 0) {
    const chainIdx = Math.floor(curPos / clusterSize);
    if (chainIdx < 0 || chainIdx >= chain.length) break;
    const inClusterOff = curPos - chainIdx * clusterSize;
    const take = Math.min(remaining, clusterSize - inClusterOff);
    const fileOff = 512 + (chain[chainIdx] - 2) * clusterSize + inClusterOff;
    if (fileOff < 0 || fileOff >= file.size) break;
    const buf = await file.slice(fileOff, Math.min(file.size, fileOff + take)).arrayBuffer();
    const u8 = new Uint8Array(buf);
    out.set(u8, dstOff);
    dstOff += u8.length;
    curPos += u8.length;
    remaining -= u8.length;
    if (u8.length < take) break;
  }

  return dstOff === length ? out : out.subarray(0, dstOff);
}

/**
 * Parses a directory stream into DirEntry items.
 */
function parseDirectoryBytes(buf: Uint8Array): DirEntry[] {
  if (buf.byteLength < 8) return [];
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const count = dv.getInt32(0, true);
  const negCount = dv.getInt32(4, true);
  if (count <= 0 || count !== -negCount) return [];

  const decoder = new TextDecoder('utf-16le');
  const entries: DirEntry[] = [];
  for (let i = 0; i < count; i++) {
    const off = 8 + i * 160;
    if (off + 160 > buf.byteLength) break;
    const rawName = decoder.decode(buf.subarray(off, off + 64));
    const nul = rawName.indexOf('\0');
    const name = nul >= 0 ? rawName.slice(0, nul) : rawName;
    const firstCluster = Number(dv.getBigUint64(off + 0x48, true));
    const size = Number(dv.getBigUint64(off + 0x50, true));
    const lastCluster = Number(dv.getBigUint64(off + 0x58, true));
    const type = dv.getUint32(off + 0x8c, true);
    entries.push({ name, firstCluster, size, lastCluster, type });
  }
  return entries;
}

/**
 * Unit conversion helper: converts V / mV / µV to µV for consistent electrophysiology display.
 */
function getUnitConversion(unit: string): { displayUnit: string; mult: number } {
  const u = unit.trim();
  if (u === 'V' || u === 'v') return { displayUnit: 'µV', mult: 1e6 };
  if (u === 'mV' || u === 'mv') return { displayUnit: 'µV', mult: 1e3 };
  if (u === 'µV' || u === 'uV' || u === 'μV') return { displayUnit: 'µV', mult: 1 };
  return { displayUnit: u || 'µV', mult: 1 };
}

/**
 * Reads a tagged UTF-16LE string: tag (u32 0x80000001), len (i32), -len (i32), UTF-16LE chars.
 */
function readTaggedString(
  buf: Uint8Array,
  dv: DataView,
  pos: number,
  decoder: TextDecoder
): { value: string; nextPos: number } {
  if (pos + 12 > buf.byteLength) {
    throw new Error(`Unexpected EOF reading tagged string at 0x${pos.toString(16)}`);
  }
  const tag = dv.getUint32(pos, true);
  if (tag !== 0x80000001) {
    throw new Error(`Expected tagged string marker 0x80000001 at 0x${pos.toString(16)}, got 0x${tag.toString(16)}`);
  }
  const slen = dv.getInt32(pos + 4, true);
  const negSlen = dv.getInt32(pos + 8, true);
  if (slen < 0 || slen !== -negSlen || pos + 12 + slen * 2 > buf.byteLength) {
    throw new Error(`Invalid tagged string length ${slen}/${negSlen} at 0x${pos.toString(16)}`);
  }
  const raw = decoder.decode(buf.subarray(pos + 12, pos + 12 + slen * 2));
  const nul = raw.indexOf('\0');
  const value = nul >= 0 ? raw.slice(0, nul) : raw;
  return { value, nextPos: pos + 12 + slen * 2 };
}

interface UnitsRecord {
  lsb: number;
  unit: string;
  slope: number;
  offset: number;
  convFlag: number;
}

interface ParsedMapResult {
  channels: AdichtChannelMeta[];
  annotations: Annotation[];
  durationSeconds: number;
  startUnixSec: number | null;
  tzOffsetSec: number;
}

/**
 * Parses the "ADInstruments Chart Data" (Map) stream to extract records, channels,
 * O(1) block offset tables, scaling/units, channel titles, and all LabChart comments.
 */
function parseMapStream(mapBytes: Uint8Array): ParsedMapResult {
  const dv = new DataView(mapBytes.buffer, mapBytes.byteOffset, mapBytes.byteLength);
  const decoder = new TextDecoder('utf-16le');

  // Verify Map magic: aa aa 14 55 (v26) or aa aa 15 55 (v29)
  const magic = dv.getUint32(0, true);
  const isV26 = magic === 0x5514aaaa;
  const isV29 = magic === 0x5515aaaa;
  if (!isV26 && !isV29) {
    throw new Error(`Unsupported ADInstruments Map stream magic: 0x${magic.toString(16)}`);
  }

  // Offset 0x10: u16 ascii string length + "ADInstruments Chart Data\0"
  const titleLen = dv.getUint16(0x10, true);
  let pos = 0x12 + titleLen; // 0x2b for standard 25-byte title

  // Header fields after title string:
  // u16, u16, u16, u32, u32, u8 (15 bytes -> lands at 0x3a where record version starts)
  // Let's advance to the first record start (0x3a in v29, or scan for record header)
  pos += 15;

  const unitsTable = new Map<number, UnitsRecord>();
  const channelMap = new Map<number, AdichtChannelMeta>();
  const rawComments: Array<{
    onsetSec: number;
    channelIdx: number;
    text: string;
  }> = [];

  let cumulativeTimeSec = 0;
  let firstStartUnixSec: number | null = null;
  let firstTzOffsetSec = 0;

  // Iterate over records until end marker (-1 / 0xffffffff)
  while (pos + 4 <= mapBytes.byteLength) {
    const recVer = dv.getInt32(pos, true);
    if (recVer === -1 || recVer < 1 || recVer > 10) {
      if (recVer === -1) pos += 4;
      break;
    }

    // Record header layout (verified on v29):
    // +0x00: i32 recVer (3 for v29, 2 for v26)
    // +0x04: u32 recIdx (1-based)
    // +0x08: u32 (0)
    // +0x0c: u32 tickRateHz (e.g. 4000)
    // +0x10: u32 (0)
    // +0x14: f64 startUnixSec (UTC seconds since 1970-01-01)
    // +0x1c: f64 tzOffsetSec (e.g. -7200)
    const tickRate = dv.getUint32(pos + 0x0c, true) || 1000;
    const startUnixSec = dv.getFloat64(pos + 0x14, true);
    const tzOffsetSec = dv.getFloat64(pos + 0x1c, true);
    if (firstStartUnixSec === null && startUnixSec > 1e8 && startUnixSec < 4e9) {
      firstStartUnixSec = startUnixSec;
      firstTzOffsetSec = tzOffsetSec;
    }

    // Locate the block list (nBlocks, -nBlocks) within the record header.
    // In v29 (recVer=3), block list starts at pos + 0x52 (0x3a + 0x52 = 0x8c).
    let blockListPos = pos + (recVer >= 3 ? 0x52 : 0x4a);
    let nBlocks = dv.getInt32(blockListPos, true);
    let negNBlocks = dv.getInt32(blockListPos + 4, true);

    if (nBlocks <= 0 || nBlocks !== -negNBlocks) {
      // Fallback scan within next 128 bytes for (nBlocks, -nBlocks) followed by block tag (3, 2, or 1)
      let found = -1;
      for (let scan = pos + 0x30; scan < Math.min(mapBytes.byteLength - 16, pos + 0x100); scan++) {
        const cand = dv.getInt32(scan, true);
        const negCand = dv.getInt32(scan + 4, true);
        if (cand > 0 && cand < 1000000 && cand === -negCand) {
          const btype = dv.getUint32(scan + 8, true);
          const bticks = dv.getUint32(scan + 12, true);
          if (btype >= 1 && btype <= 5 && bticks > 0 && bticks <= 1000000) {
            found = scan;
            break;
          }
        }
      }
      if (found < 0) {
        throw new Error(`Could not locate ADICHT block list near 0x${pos.toString(16)}`);
      }
      blockListPos = found;
      nBlocks = dv.getInt32(blockListPos, true);
    }

    pos = blockListPos + 8;

    // Parse blocks and embedded comments
    let recordTicks = 0;
    for (let b = 0; b < nBlocks; b++) {
      if (pos + 16 > mapBytes.byteLength) break;
      const bTicks = dv.getUint32(pos + 4, true);
      const nComments = dv.getUint16(pos + 14, true);
      pos += 16;

      for (let c = 0; c < nComments; c++) {
        // Comment record:
        // +0: i32 (2), +4: i32 (0), +8: i32 commentId, +12: i16 channel (-1 = all), +14: u16 tickInBlock
        // +16: tagged string (tag 0x80000001 + len + -len + UTF-16LE)
        if (pos + 28 > mapBytes.byteLength) break;
        const chIdx = dv.getInt16(pos + 12, true);
        const tickInBlock = dv.getUint16(pos + 14, true);
        const strRes = readTaggedString(mapBytes, dv, pos + 16, decoder);
        pos = strRes.nextPos;

        const onsetSec = cumulativeTimeSec + (recordTicks + tickInBlock) / tickRate;
        const text = strRes.value.trim();
        if (text.length > 0) {
          rawComments.push({ onsetSec, channelIdx: chIdx, text });
        }
      }

      recordTicks += bTicks;
    }

    // Parse channel entries for this record: (nChannels, -nChannels)
    if (pos + 8 > mapBytes.byteLength) break;
    const nChannels = dv.getInt32(pos, true);
    const negNChannels = dv.getInt32(pos + 4, true);
    if (nChannels < 0 || nChannels !== -negNChannels) {
      throw new Error(`Invalid channel count ${nChannels}/${negNChannels} at 0x${pos.toString(16)}`);
    }
    pos += 8;

    for (let ci = 0; ci < nChannels; ci++) {
      // Channel entry header (61 bytes in v29):
      // +0..4: 5-byte object header (01 00 00 1b 80)
      // +5: u32 entryVer (3 for v29, 2 for v26)
      // +9: u32 channelId (0-based)
      // +53: u32 channelSamplingRateHz
      const entryVer = dv.getUint32(pos + 5, true);
      const channelId = dv.getUint32(pos + 9, true);
      const chFs = dv.getUint32(pos + 53, true) || tickRate;

      const uPos = pos + 61;
      const uTag = dv.getUint32(uPos, true);
      let units: UnitsRecord;
      let p2: number;

      if ((uTag & 0x80000000) !== 0) {
        const objId = uTag & 0x7fffffff;
        const lsb = dv.getFloat64(uPos + 12, true);
        const unitStrRes = readTaggedString(mapBytes, dv, uPos + 46, decoder);
        const afterUnit = unitStrRes.nextPos;
        const slope = dv.getFloat64(afterUnit, true);
        const offset = dv.getFloat64(afterUnit + 8, true);
        const convFlag = dv.getUint32(afterUnit + 16, true);

        p2 = afterUnit + 32;
        for (let s = 0; s < 5; s++) {
          const sr = readTaggedString(mapBytes, dv, p2, decoder);
          p2 = sr.nextPos;
        }
        p2 += 1; // trailing 0x00 byte of Units object
        units = { lsb, unit: unitStrRes.value, slope, offset, convFlag };
        unitsTable.set(objId, units);
      } else {
        units = unitsTable.get(uTag) ?? {
          lsb: 1.0,
          unit: 'V',
          slope: 1.0,
          offset: 0.0,
          convFlag: 0,
        };
        p2 = uPos + 4;
      }

      // Optional properties dictionary (ChannelDataSource + XML)
      const hasDict = dv.getUint32(p2, true);
      p2 += 4;
      if (hasDict !== 0) {
        const kvTag = dv.getUint32(p2, true);
        p2 += 4;
        if ((kvTag & 0x80000000) !== 0) {
          const kvCnt = dv.getUint32(p2, true);
          p2 += 4;
          for (let k = 0; k < kvCnt; k++) {
            const kr = readTaggedString(mapBytes, dv, p2, decoder);
            p2 = kr.nextPos;
          }
        }
      }

      // Skip totalSamples (u64) + 12 bytes metadata = 20 bytes
      // (Verify if (nb, -nb) is at p2 + 20, or scan slightly if entryVer differs)
      let nbPos = p2 + 20;
      let nb = dv.getInt32(nbPos, true);
      let negNb = dv.getInt32(nbPos + 4, true);
      if (nb < 0 || nb !== -negNb) {
        for (let scan = p2; scan < Math.min(mapBytes.byteLength - 8, p2 + 48); scan++) {
          const cNb = dv.getInt32(scan, true);
          const cNeg = dv.getInt32(scan + 4, true);
          if (cNb === nBlocks && cNeg === -nBlocks) {
            nbPos = scan;
            nb = cNb;
            break;
          }
        }
      }

      const conv = getUnitConversion(units.unit);
      // Physical value formula:
      // If convFlag === 1: slope * (lsb * raw) + offset
      // Else: lsb * raw
      const useConv = units.convFlag === 1 && Number.isFinite(units.slope) && units.slope !== 0;
      const physScale = (useConv ? units.slope * units.lsb : units.lsb) * conv.mult;
      const physOffset = (useConv ? units.offset : 0) * conv.mult;

      let chMeta = channelMap.get(channelId);
      if (!chMeta) {
        chMeta = {
          index: channelMap.size,
          channelId,
          label: `Channel ${channelId + 1}`,
          samplingRate: chFs,
          unit: units.unit || 'V',
          displayUnit: conv.displayUnit,
          scaleToDisplay: physScale,
          offsetToDisplay: physOffset,
          numSamples: 0,
          blocks: [],
        };
        channelMap.set(channelId, chMeta);
      }

      // Read nb block index entries (36 bytes each in v29, or 32 bytes in v26)
      const entrySize = entryVer >= 3 ? 36 : 36;
      let blkPos = nbPos + 8;
      for (let b = 0; b < nb; b++) {
        if (blkPos + entrySize > mapBytes.byteLength) break;
        const blkSamples = dv.getUint32(blkPos + 12, true);
        const blocksOffset = Number(dv.getBigUint64(blkPos + 28, true));
        chMeta.blocks.push({
          startSample: chMeta.numSamples,
          numSamples: blkSamples,
          blocksOffset,
          scale: physScale,
          offset: physOffset,
        });
        chMeta.numSamples += blkSamples;
        blkPos += entrySize;
      }

      pos = blkPos;
    }

    cumulativeTimeSec += recordTicks / tickRate;
  }

  // Parse channel titles list: (nTitles, -nTitles) followed by nTitles tagged strings
  const channelTitles: string[] = [];
  if (pos + 8 <= mapBytes.byteLength) {
    const nTitles = dv.getInt32(pos, true);
    const negNTitles = dv.getInt32(pos + 4, true);
    if (nTitles > 0 && nTitles === -negNTitles && nTitles <= 256) {
      pos += 8;
      for (let t = 0; t < nTitles; t++) {
        const tr = readTaggedString(mapBytes, dv, pos, decoder);
        channelTitles.push(tr.value.trim());
        pos = tr.nextPos;
      }
    }
  }

  // Apply channel titles to recorded channels
  const channels = Array.from(channelMap.values()).sort((a, b) => a.channelId - b.channelId);
  channels.forEach((ch, idx) => {
    ch.index = idx;
    const title = channelTitles[ch.channelId];
    if (title) {
      ch.label = title;
    }
  });

  // Build formatted Annotation[] sorted chronologically, preserving channel-specific assignment
  const annotations: Annotation[] = rawComments
    .map((c) => {
      const channel =
        c.channelIdx >= 0
          ? channelTitles[c.channelIdx] || `Ch ${c.channelIdx + 1}`
          : undefined;
      return {
        onset: c.onsetSec,
        duration: null,
        text: c.text,
        channel,
      };
    })
    .sort((a, b) => a.onset - b.onset);

  const maxChDuration = channels.reduce(
    (acc, ch) => Math.max(acc, ch.samplingRate > 0 ? ch.numSamples / ch.samplingRate : 0),
    0
  );

  return {
    channels,
    annotations,
    durationSeconds: Math.max(cumulativeTimeSec, maxChDuration),
    startUnixSec: firstStartUnixSec,
    tzOffsetSec: firstTzOffsetSec,
  };
}

/**
 * Decodes ADInstruments modified PackBits stream.
 * Header byte k in 0..127: copy next (k + 1) literal bytes.
 * Header byte k in 128..255: repeat next byte (257 - k) times (note: k = 128 -> 129 repeats).
 */
export function decodeAdiPackBits(payload: Uint8Array, expectedSize?: number): Uint8Array {
  const out = new Uint8Array(expectedSize ?? payload.length * 4);
  let outPos = 0;
  let i = 0;
  const len = payload.length;

  const ensureCapacity = (needed: number) => {
    if (needed <= out.length) return out;
    return null;
  };

  // Fast path when expectedSize is known and sufficient
  if (expectedSize && expectedSize > 0) {
    while (i < len && outPos < expectedSize) {
      const k = payload[i++];
      if (k <= 127) {
        const cnt = Math.min(k + 1, len - i, expectedSize - outPos);
        out.set(payload.subarray(i, i + cnt), outPos);
        i += k + 1;
        outPos += cnt;
      } else {
        const cnt = Math.min(257 - k, expectedSize - outPos);
        const val = i < len ? payload[i++] : 0;
        out.fill(val, outPos, outPos + cnt);
        outPos += cnt;
      }
    }
    return outPos === expectedSize ? out : out.subarray(0, outPos);
  }

  // Dynamic fallback
  const chunks: number[] = [];
  while (i < len) {
    const k = payload[i++];
    if (k <= 127) {
      const cnt = k + 1;
      for (let j = 0; j < cnt && i < len; j++) chunks.push(payload[i++]);
    } else {
      const cnt = 257 - k;
      const val = i < len ? payload[i++] : 0;
      for (let j = 0; j < cnt; j++) chunks.push(val);
    }
  }
  void ensureCapacity;
  return new Uint8Array(chunks);
}

/**
 * Reconstructs delta-encoded int16 samples from 17 bit planes.
 */
function decodeInt16BitPlanes(decompressed: Uint8Array, numSamples: number): Int16Array {
  const planeBytes = 4 * Math.ceil(numSamples / 32);
  const numPlanes = Math.min(17, Math.floor(decompressed.length / planeBytes));
  const syms = new Uint32Array(numSamples);

  for (let p = 0; p < numPlanes; p++) {
    const base = p * planeBytes;
    const bitVal = 1 << p;
    for (let i = 0; i < numSamples; i++) {
      if ((decompressed[base + (i >> 3)] & (1 << (i & 7))) !== 0) {
        syms[i] |= bitVal;
      }
    }
  }

  const samples = new Int16Array(numSamples);
  let acc = 0;
  for (let i = 0; i < numSamples; i++) {
    const m = syms[i];
    const absD = m >>> 1;
    const d = (m & 1) !== 0 ? -absD : absD;
    acc += d;
    samples[i] = acc;
  }
  return samples;
}

/**
 * Reconstructs delta-encoded float32 samples from 32 bit planes.
 * IEEE-754 bit patterns of d[i] = x[i] - x[i-1] with word-reversed sample order within 32-bit words.
 */
function decodeFloat32BitPlanes(decompressed: Uint8Array, numSamples: number): Float32Array {
  const planeBytes = 4 * Math.ceil(numSamples / 32);
  const numPlanes = Math.min(32, Math.floor(decompressed.length / planeBytes));
  const rawU32 = new Uint32Array(numSamples);

  for (let p = 0; p < numPlanes; p++) {
    const base = p * planeBytes;
    const bitVal = (1 << p) >>> 0;
    for (let i = 0; i < numSamples; i++) {
      // Bit within 32-bit word is reversed for float32 planes (31 - (i & 31))
      const wordIdx = i >>> 5;
      const bitInWord = 31 - (i & 31);
      const byteOff = base + (wordIdx << 2) + (bitInWord >>> 3);
      if ((decompressed[byteOff] & (1 << (bitInWord & 7))) !== 0) {
        rawU32[i] = (rawU32[i] | bitVal) >>> 0;
      }
    }
  }

  const f32View = new Float32Array(rawU32.buffer);
  const out = new Float32Array(numSamples);
  let acc = 0;
  for (let i = 0; i < numSamples; i++) {
    acc += f32View[i];
    out[i] = acc;
  }
  return out;
}

/**
 * Parses an ADInstruments .adicht compound file: container header, cluster map,
 * directory tree, Map stream (channels, scaling, O(1) block offsets, comments),
 * and Blocks_0 cluster chain.
 */
export async function parseAdicht(
  file: BlobLike,
  fileName: string
): Promise<AdichtParsedInfo> {
  if (file.size < 512) {
    throw new Error(`File "${fileName}" is too small (${file.size} bytes) for an ADInstruments file.`);
  }

  const headerBuf = await file.slice(0, 512).arrayBuffer();
  const magicText = new TextDecoder('utf-16le').decode(headerBuf.slice(0, 64));
  if (!magicText.startsWith(ADI_MAGIC_UTF16)) {
    throw new Error(`"${fileName}" does not have a valid ADInstruments Compound File signature.`);
  }

  const dv = new DataView(headerBuf);
  const version = dv.getInt32(0x80, true);
  const clusterSizeLog2 = dv.getInt32(0x98, true);
  const clusterSize = 1 << (clusterSizeLog2 >= 8 && clusterSizeLog2 <= 18 ? clusterSizeLog2 : 12);
  const cmapTotalEntries = dv.getUint32(0x9c, true);
  const cmapFirstCluster = Number(dv.getBigUint64(0xac, true));

  // Root directory entry is embedded at 0x0b8 (160 bytes)
  const rootFirstCluster = Number(dv.getBigUint64(0x0b8 + 0x48, true));
  const rootSize = Number(dv.getBigUint64(0x0b8 + 0x50, true));

  if (cmapFirstCluster < 2 || rootFirstCluster < 2 || rootSize < 8) {
    throw new Error(
      `"${fileName}" is missing a valid ADInstruments compound file directory or cluster map.`
    );
  }

  // 1. Load cluster map
  const nextMap = await loadClusterMap(file, clusterSize, cmapFirstCluster, cmapTotalEntries);

  // 2. Read root directory and locate "Map" and "Blocks_0"
  const rootBytes = await readFullStream(file, clusterSize, nextMap, rootFirstCluster, rootSize);
  const rootEntries = parseDirectoryBytes(rootBytes);

  const mapEntry = rootEntries.find((e) => e.name === 'Map' && e.type === 2);
  const blocksEntry = rootEntries.find((e) => e.name === 'Blocks_0' && e.type === 2);

  if (!mapEntry || !blocksEntry) {
    throw new Error(
      `"${fileName}" does not contain required ADInstruments Map / Blocks_0 streams.`
    );
  }

  // 3. Read & parse the Map stream (metadata, channels, block offsets, comments)
  const mapBytes = await readFullStream(
    file,
    clusterSize,
    nextMap,
    mapEntry.firstCluster,
    mapEntry.size
  );
  const parsedMap = parseMapStream(mapBytes);

  // 4. Precompute Blocks_0 cluster chain for O(1) random-access sub-block reads
  const blocks0Clusters = buildClusterChain(
    nextMap,
    blocksEntry.firstCluster,
    blocksEntry.size,
    clusterSize
  );

  // Build start date/time strings from Unix timestamp if present
  let startDate = new Date().toLocaleDateString('en-GB').replace(/\//g, '.');
  let startTime = new Date().toLocaleTimeString('en-GB').replace(/:/g, '.');
  let startIso: string | null = null;
  if (parsedMap.startUnixSec !== null) {
    const dt = new Date(parsedMap.startUnixSec * 1000);
    if (!isNaN(dt.getTime())) {
      startIso = dt.toISOString();
      const pad = (n: number) => String(n).padStart(2, '0');
      startDate = `${pad(dt.getUTCDate())}.${pad(dt.getUTCMonth() + 1)}.${String(dt.getUTCFullYear()).slice(-2)}`;
      startTime = `${pad(dt.getUTCHours())}.${pad(dt.getUTCMinutes())}.${pad(dt.getUTCSeconds())}`;
    }
  }

  const signals: EdfSignalInfo[] = parsedMap.channels.map((ch, idx) => ({
    index: idx,
    label: ch.label,
    transducer: 'ADInstruments LabChart',
    phys_dim: ch.displayUnit,
    phys_min: -32768 * ch.scaleToDisplay + ch.offsetToDisplay,
    phys_max: 32767 * ch.scaleToDisplay + ch.offsetToDisplay,
    dig_min: -32768,
    dig_max: 32767,
    prefilter: '',
    samples_per_record: Math.round(ch.samplingRate),
    gain: ch.scaleToDisplay,
    offset: ch.offsetToDisplay,
    byte_offset_in_record: 0,
    sample_rate: ch.samplingRate,
    is_annotation: false,
    occurrence: 0,
  }));

  const header: EdfHeaderInfo = {
    version: `ADInstruments LabChart (v${version})`,
    patient: 'LabChart Recording',
    recording: fileName,
    start_date: startDate,
    start_time: startTime,
    start_iso: startIso,
    header_bytes: 512,
    reserved: 'ADICHT',
    is_edfplus: parsedMap.annotations.length > 0,
    is_discontinuous: false,
    num_records: Math.ceil(parsedMap.durationSeconds),
    num_records_declared: Math.ceil(parsedMap.durationSeconds),
    record_duration: 1.0,
    record_bytes: 0,
    signals,
    data_signals: signals.map((_, i) => i),
    annotation_signals: [],
    duration_seconds: parsedMap.durationSeconds,
    warnings: [],
  };

  return {
    header,
    version,
    clusterSize,
    channels: parsedMap.channels,
    durationSeconds: parsedMap.durationSeconds,
    annotations: parsedMap.annotations,
    blocks0Clusters,
    blocks0Size: blocksEntry.size,
    blockCache: new Map<string, Float32Array>(),
  };
}

/**
 * Reads and decodes a single sub-block from Blocks_0 into calibrated Float32Array samples.
 */
async function readAndDecodeSubBlock(
  file: BlobLike,
  info: AdichtParsedInfo,
  channelIndex: number,
  blockIdx: number,
  blk: AdichtBlockRef
): Promise<Float32Array> {
  const cacheKey = `${channelIndex}:${blockIdx}`;
  const cached = info.blockCache.get(cacheKey);
  if (cached) {
    // Refresh LRU order
    info.blockCache.delete(cacheKey);
    info.blockCache.set(cacheKey, cached);
    return cached;
  }

  // Read 20-byte sub-block header:
  // +0: u32 n (payload + 12 bytes; total sub-block occupies n + 4 bytes)
  // +4: u32 0
  // +8: i32 -n (checksum)
  // +12: u32 flags (bit 0x100 = PackBits packed; low byte: 4 = int16, 1/2/8 = float32)
  // +16: u32 rawSize (only present when packed, else start of raw payload)
  const hdrBytes = await readStreamRange(
    file,
    info.clusterSize,
    info.blocks0Clusters,
    blk.blocksOffset,
    20
  );
  if (hdrBytes.byteLength < 16) {
    return new Float32Array(blk.numSamples);
  }

  const hdv = new DataView(hdrBytes.buffer, hdrBytes.byteOffset, hdrBytes.byteLength);
  const n = hdv.getUint32(0, true);
  const negN = hdv.getInt32(8, true);
  const flags = hdv.getUint32(12, true);

  if (n < 12 || n !== -negN) {
    return new Float32Array(blk.numSamples);
  }

  const isPacked = (flags & 0x100) !== 0;
  const dtypeCode = flags & 0xff; // 4 = int16, 2 or 8 = float32
  const payloadOffset = blk.blocksOffset + (isPacked ? 20 : 16);
  const payloadLen = n + 4 - (isPacked ? 20 : 16);

  const payload = await readStreamRange(
    file,
    info.clusterSize,
    info.blocks0Clusters,
    payloadOffset,
    payloadLen
  );

  const out = new Float32Array(blk.numSamples);
  const scale = blk.scale;
  const offset = blk.offset;

  if (isPacked) {
    const rawSize = hdv.getUint32(16, true);
    const isFloat32 = dtypeCode === 2 || dtypeCode === 8 || rawSize === blk.numSamples * 4;
    const nSamples = isFloat32 ? rawSize >>> 2 : rawSize >>> 1;
    const planeBytes = 4 * Math.ceil(nSamples / 32);
    const numPlanes = isFloat32 ? 32 : 17;
    const decompressed = decodeAdiPackBits(payload, planeBytes * numPlanes);

    if (isFloat32) {
      const fSamples = decodeFloat32BitPlanes(decompressed, nSamples);
      const cnt = Math.min(out.length, fSamples.length);
      for (let i = 0; i < cnt; i++) {
        out[i] = fSamples[i] * scale + offset;
      }
    } else {
      const iSamples = decodeInt16BitPlanes(decompressed, nSamples);
      const cnt = Math.min(out.length, iSamples.length);
      for (let i = 0; i < cnt; i++) {
        out[i] = iSamples[i] * scale + offset;
      }
    }
  } else {
    // Unpacked little-endian array
    const pdv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const isFloat32 = dtypeCode === 2 || dtypeCode === 8 || payloadLen >= blk.numSamples * 4;
    if (isFloat32) {
      const cnt = Math.min(out.length, payload.byteLength >>> 2);
      for (let i = 0; i < cnt; i++) {
        out[i] = pdv.getFloat32(i * 4, true) * scale + offset;
      }
    } else {
      const cnt = Math.min(out.length, payload.byteLength >>> 1);
      for (let i = 0; i < cnt; i++) {
        out[i] = pdv.getInt16(i * 2, true) * scale + offset;
      }
    }
  }

  // Insert into LRU cache
  info.blockCache.set(cacheKey, out);
  if (info.blockCache.size > MAX_BLOCK_CACHE_ENTRIES) {
    const oldestKey = info.blockCache.keys().next().value;
    if (oldestKey !== undefined) info.blockCache.delete(oldestKey);
  }

  return out;
}

/**
 * Binary search to find the first block whose endSample > startSample.
 */
function findFirstBlockIndex(blocks: AdichtBlockRef[], targetSample: number): number {
  let lo = 0;
  let hi = blocks.length - 1;
  let ans = blocks.length;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (blocks[mid].startSample + blocks[mid].numSamples > targetSample) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

/**
 * Reads a calibrated slice of samples [t0, t1] from an ADInstruments .adicht file for a specific channel.
 */
export async function readAdichtChannelSlice(
  file: BlobLike,
  info: AdichtParsedInfo,
  channelIndex: number,
  t0: number,
  t1: number
): Promise<Float32Array> {
  if (t0 >= t1 || info.durationSeconds <= 0) {
    return new Float32Array(0);
  }

  const ch = info.channels[channelIndex];
  if (!ch || ch.numSamples <= 0 || ch.blocks.length === 0) {
    return new Float32Array(0);
  }

  const fs = ch.samplingRate;
  const startSample = Math.max(0, Math.floor(t0 * fs));
  const endSample = Math.min(ch.numSamples, Math.ceil(t1 * fs));
  const numRequested = endSample - startSample;

  if (numRequested <= 0) return new Float32Array(0);

  const result = new Float32Array(numRequested);
  let blkIdx = findFirstBlockIndex(ch.blocks, startSample);

  while (blkIdx < ch.blocks.length) {
    const blk = ch.blocks[blkIdx];
    if (blk.startSample >= endSample) break;

    const blkEnd = blk.startSample + blk.numSamples;
    const takeStart = Math.max(startSample, blk.startSample);
    const takeEnd = Math.min(endSample, blkEnd);

    if (takeStart < takeEnd) {
      const decoded = await readAndDecodeSubBlock(file, info, channelIndex, blkIdx, blk);
      const srcOff = takeStart - blk.startSample;
      const dstOff = takeStart - startSample;
      const count = takeEnd - takeStart;
      result.set(decoded.subarray(srcOff, srcOff + count), dstOff);
    }

    blkIdx++;
  }

  return result;
}
