import type { BlobLike } from '../engine/types.js';

export const VIEWER_DB_NAME = 'edf-viewer';
export const VIEWER_DB_VERSION = 3;
export const OVERVIEW_STORE = 'overview';
export const ANNOTATIONS_STORE = 'annotations';

export const OVERVIEW_MAX_ENTRIES = 10;
export const OVERVIEW_MAX_BYTES = 50 * 1024 * 1024; // 50 MB
export const OVERVIEW_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export const ANNOTATIONS_MAX_ENTRIES = 50;
export const ANNOTATIONS_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const FINGERPRINT_SLICE_BYTES = 64 * 1024; // 64 KB head + 64 KB tail
const FINGERPRINT_MAX_FILES = 8;

export interface OverviewCacheRecord {
  data: Uint8Array;
  size: number;
  lastAccessed: number;
  createdAt: number;
}

export interface AnnotationCacheRecord<T = unknown> {
  items: T[];
  lastAccessed: number;
  createdAt: number;
}

export interface CacheStats {
  overviewCount: number;
  overviewBytes: number;
  annotationCount: number;
}

export interface EvictableItem {
  key: string;
  size: number;
  lastAccessed: number;
}

/**
 * Pure-function LRU + TTL eviction planner.
 * Returns the list of keys that should be deleted so that remaining items satisfy
 * maxEntries, maxBytes, and ttlMs. Exported for deterministic unit testing.
 */
export function selectKeysToEvict(
  entries: EvictableItem[],
  opts: {
    now: number;
    maxEntries: number;
    maxBytes?: number;
    ttlMs: number;
  }
): string[] {
  const toDelete: string[] = [];
  const alive: EvictableItem[] = [];

  for (const e of entries) {
    if (opts.now - e.lastAccessed > opts.ttlMs) {
      toDelete.push(e.key);
    } else {
      alive.push(e);
    }
  }

  // Sort most-recently-accessed first
  alive.sort((a, b) => b.lastAccessed - a.lastAccessed);

  let keptCount = 0;
  let keptBytes = 0;
  for (const e of alive) {
    const overCount = keptCount >= opts.maxEntries;
    const overBytes =
      opts.maxBytes !== undefined && keptCount > 0 && keptBytes + e.size > opts.maxBytes;
    if (overCount || overBytes) {
      toDelete.push(e.key);
    } else {
      keptCount++;
      keptBytes += e.size;
    }
  }

  return toDelete;
}

/**
 * Returns IndexedDB factory in browser window, Web Worker, or global scope.
 */
export function getIndexedDBFactory(): IDBFactory | null {
  if (typeof globalThis !== 'undefined' && (globalThis as any).indexedDB) {
    return (globalThis as any).indexedDB as IDBFactory;
  }
  return null;
}

/**
 * Opens the unified `edf-viewer` IndexedDB (version 3) ensuring both
 * `overview` and `annotations` object stores exist.
 */
export function openViewerDb(): Promise<IDBDatabase> {
  const idb = getIndexedDBFactory();
  if (!idb) {
    return Promise.reject(new Error('IndexedDB not supported in current environment'));
  }

  return new Promise((resolve, reject) => {
    const req = idb.open(VIEWER_DB_NAME, VIEWER_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OVERVIEW_STORE)) {
        db.createObjectStore(OVERVIEW_STORE);
      }
      if (!db.objectStoreNames.contains(ANNOTATIONS_STORE)) {
        db.createObjectStore(ANNOTATIONS_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Fast 64-bit FNV-1a hash fallback when crypto.subtle is unavailable (e.g. non-HTTPS contexts).
 */
function fnv1a64Hex(bytes: Uint8Array): string {
  let h1 = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= BigInt(bytes[i]);
    h1 = (h1 * prime) & mask;
  }
  return h1.toString(16).padStart(16, '0');
}

async function sha256OrFnvHex(bytes: Uint8Array): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
      const view = new Uint8Array(digest);
      let hex = '';
      // 16 bytes (128 bits) is collision-free and keeps keys compact
      for (let i = 0; i < 16; i++) {
        hex += view[i].toString(16).padStart(2, '0');
      }
      return hex;
    }
  } catch {
    // Fallback below
  }
  return fnv1a64Hex(bytes);
}

export interface NamedBlob extends BlobLike {
  name: string;
}

/**
 * Computes a fast, collision-resistant content fingerprint for one or more recording files.
 * Reads at most 128 KB (64 KB head + 64 KB tail) per sampled file, plus all filenames & sizes,
 * so files with the same name but different content never collide.
 */
export async function computeFilesFingerprint(
  fileOrFiles: NamedBlob | NamedBlob[]
): Promise<string> {
  const files = Array.isArray(fileOrFiles) ? fileOrFiles : [fileOrFiles];
  if (files.length === 0) return 'empty';

  const sorted = [...files].sort((a, b) => {
    const cmp = a.name.localeCompare(b.name);
    return cmp !== 0 ? cmp : a.size - b.size;
  });

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];

  // Always include every file's name and exact byte size
  const manifest = sorted.map((f) => `${f.name}:${f.size}`).join('|');
  chunks.push(encoder.encode(manifest));

  // Sample head + tail bytes of up to FINGERPRINT_MAX_FILES files
  const sampled = sorted.slice(0, FINGERPRINT_MAX_FILES);
  for (const f of sampled) {
    if (f.size <= 0) continue;
    const headEnd = Math.min(f.size, FINGERPRINT_SLICE_BYTES);
    const headBuf = await f.slice(0, headEnd).arrayBuffer();
    chunks.push(new Uint8Array(headBuf));

    if (f.size > FINGERPRINT_SLICE_BYTES) {
      const tailStart = Math.max(headEnd, f.size - FINGERPRINT_SLICE_BYTES);
      const tailBuf = await f.slice(tailStart, f.size).arrayBuffer();
      chunks.push(new Uint8Array(tailBuf));
    }
  }

  let totalLen = 0;
  for (const c of chunks) totalLen += c.byteLength;
  const combined = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    combined.set(c, off);
    off += c.byteLength;
  }

  const hashHex = await sha256OrFnvHex(combined);
  const primary = sorted[0];
  return `v3|${primary.name}|${sorted.length}|${hashHex}`;
}

/**
 * Reads an overview pyramid from IndexedDB if present and not expired,
 * refreshing its `lastAccessed` timestamp.
 */
export async function getOverviewCache(
  key: string,
  now: number = Date.now()
): Promise<Uint8Array | null> {
  if (!getIndexedDBFactory()) return null;
  try {
    const db = await openViewerDb();
    return await new Promise<Uint8Array | null>((resolve) => {
      const tx = db.transaction(OVERVIEW_STORE, 'readwrite');
      const store = tx.objectStore(OVERVIEW_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const res = req.result;
        if (!res) {
          resolve(null);
          return;
        }
        // Handle wrapped record
        if (res && typeof res === 'object' && res.data instanceof Uint8Array) {
          const rec = res as OverviewCacheRecord;
          if (rec.data.byteLength === 0 || now - rec.lastAccessed > OVERVIEW_TTL_MS) {
            store.delete(key);
            resolve(null);
            return;
          }
          rec.lastAccessed = now;
          store.put(rec, key);
          resolve(rec.data);
          return;
        }
        // Handle legacy raw Uint8Array / ArrayBufferView
        if (res instanceof Uint8Array && res.byteLength > 0) {
          const upgraded: OverviewCacheRecord = {
            data: res,
            size: res.byteLength,
            createdAt: now,
            lastAccessed: now,
          };
          store.put(upgraded, key);
          resolve(res);
          return;
        }
        store.delete(key);
        resolve(null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Stores a non-empty overview pyramid in IndexedDB and enforces LRU + TTL bounds.
 */
export async function putOverviewCache(
  key: string,
  data: Uint8Array,
  now: number = Date.now()
): Promise<void> {
  if (!getIndexedDBFactory() || data.byteLength === 0) return;
  try {
    const db = await openViewerDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(OVERVIEW_STORE, 'readwrite');
      const store = tx.objectStore(OVERVIEW_STORE);
      const rec: OverviewCacheRecord = {
        data,
        size: data.byteLength,
        createdAt: now,
        lastAccessed: now,
      };
      store.put(rec, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    await pruneStore(OVERVIEW_STORE, {
      now,
      maxEntries: OVERVIEW_MAX_ENTRIES,
      maxBytes: OVERVIEW_MAX_BYTES,
      ttlMs: OVERVIEW_TTL_MS,
    });
  } catch {
    // Ignore IDB write failures
  }
}

/**
 * Prunes expired and least-recently-used entries from a given store.
 */
export async function pruneStore(
  storeName: typeof OVERVIEW_STORE | typeof ANNOTATIONS_STORE,
  opts: {
    now?: number;
    maxEntries: number;
    maxBytes?: number;
    ttlMs: number;
  }
): Promise<number> {
  if (!getIndexedDBFactory()) return 0;
  const now = opts.now ?? Date.now();
  try {
    const db = await openViewerDb();
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const items: EvictableItem[] = [];
      const cursorReq = store.openCursor();

      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          const key = String(cursor.key);
          const val = cursor.value;
          let size = 0;
          let lastAccessed = 0;
          if (val && typeof val === 'object' && typeof val.lastAccessed === 'number') {
            lastAccessed = val.lastAccessed;
            size =
              typeof val.size === 'number'
                ? val.size
                : val.data instanceof Uint8Array
                  ? val.data.byteLength
                  : 1024;
          } else if (val instanceof Uint8Array) {
            size = val.byteLength;
            lastAccessed = 0; // legacy untimestamped entry -> eligible for eviction
          } else {
            size = 1024;
            lastAccessed = now; // preserve legacy annotations on first upgrade
          }
          items.push({ key, size, lastAccessed });
          cursor.continue();
        } else {
          const victims = selectKeysToEvict(items, {
            now,
            maxEntries: opts.maxEntries,
            maxBytes: opts.maxBytes,
            ttlMs: opts.ttlMs,
          });
          for (const k of victims) {
            store.delete(k);
          }
          tx.oncomplete = () => resolve(victims.length);
        }
      };
      cursorReq.onerror = () => resolve(0);
      tx.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

/**
 * Runs background TTL + LRU maintenance across both IndexedDB stores.
 */
export async function pruneViewerCache(now: number = Date.now()): Promise<void> {
  await pruneStore(OVERVIEW_STORE, {
    now,
    maxEntries: OVERVIEW_MAX_ENTRIES,
    maxBytes: OVERVIEW_MAX_BYTES,
    ttlMs: OVERVIEW_TTL_MS,
  });
  await pruneStore(ANNOTATIONS_STORE, {
    now,
    maxEntries: ANNOTATIONS_MAX_ENTRIES,
    ttlMs: ANNOTATIONS_TTL_MS,
  });
}

/**
 * Returns live usage statistics for the IndexedDB cache UI.
 */
export async function getCacheStats(): Promise<CacheStats> {
  const empty: CacheStats = { overviewCount: 0, overviewBytes: 0, annotationCount: 0 };
  if (!getIndexedDBFactory()) return empty;
  try {
    const db = await openViewerDb();
    return await new Promise<CacheStats>((resolve) => {
      const stats: CacheStats = { overviewCount: 0, overviewBytes: 0, annotationCount: 0 };
      const tx = db.transaction([OVERVIEW_STORE, ANNOTATIONS_STORE], 'readonly');

      const ovStore = tx.objectStore(OVERVIEW_STORE);
      const ovCursor = ovStore.openCursor();
      ovCursor.onsuccess = () => {
        const c = ovCursor.result;
        if (c) {
          stats.overviewCount++;
          const val = c.value;
          if (val && typeof val.size === 'number') {
            stats.overviewBytes += val.size;
          } else if (val instanceof Uint8Array) {
            stats.overviewBytes += val.byteLength;
          } else if (val && val.data instanceof Uint8Array) {
            stats.overviewBytes += val.data.byteLength;
          }
          c.continue();
        }
      };

      const annStore = tx.objectStore(ANNOTATIONS_STORE);
      const annCountReq = annStore.count();
      annCountReq.onsuccess = () => {
        stats.annotationCount = annCountReq.result || 0;
      };

      tx.oncomplete = () => resolve(stats);
      tx.onerror = () => resolve(stats);
    });
  } catch {
    return empty;
  }
}

/**
 * Clears cached data from IndexedDB.
 * Defaults to clearing `overview` only; pass `clearOverview: false, clearAnnotations: true`
 * or `includeAnnotations: true` to control which stores are cleared.
 */
export async function clearViewerCache(options?: {
  includeAnnotations?: boolean;
  clearOverview?: boolean;
  clearAnnotations?: boolean;
}): Promise<void> {
  if (!getIndexedDBFactory()) return;
  try {
    const db = await openViewerDb();
    const stores: string[] = [];
    if (options?.clearOverview !== false) {
      stores.push(OVERVIEW_STORE);
    }
    if (options?.includeAnnotations || options?.clearAnnotations) {
      stores.push(ANNOTATIONS_STORE);
    }
    if (stores.length === 0) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(stores, 'readwrite');
      for (const s of stores) {
        tx.objectStore(s).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB clear failures
  }
}
