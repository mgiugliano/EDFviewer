import type { ViewerAnnotation } from './types.js';
import {
  ANNOTATIONS_MAX_ENTRIES,
  ANNOTATIONS_STORE,
  ANNOTATIONS_TTL_MS,
  computeFilesFingerprint,
  getIndexedDBFactory,
  openViewerDb,
  pruneStore,
  type AnnotationCacheRecord,
  type NamedBlob,
} from '../storage/idbCache.js';

// Fallback in-memory cache for SSR / Node tests where IndexedDB is absent
const memoryFallback = new Map<string, ViewerAnnotation[]>();

/**
 * Generates the legacy metadata storage key: `${fileName}|${fileSize}|${fileMtime}`
 * (kept for backward compatibility and unit tests).
 */
export function makeAnnotationStorageKey(file: {
  name: string;
  size?: number;
  lastModified?: number;
}): string {
  const size = file.size ?? 0;
  const mtime = file.lastModified ?? 0;
  return `${file.name}|${size}|${mtime}`;
}

/**
 * Generates a collision-resistant content-fingerprint storage key for one or more files.
 */
export async function makeContentAnnotationKey(
  fileOrFiles: NamedBlob | NamedBlob[]
): Promise<string> {
  return computeFilesFingerprint(fileOrFiles);
}

/**
 * Saves annotations for a specific file key to IndexedDB (with LRU + TTL metadata).
 */
export async function saveAnnotationsToIdb(
  key: string,
  annotations: ViewerAnnotation[]
): Promise<void> {
  if (!getIndexedDBFactory()) {
    memoryFallback.set(key, JSON.parse(JSON.stringify(annotations)));
    return;
  }

  try {
    const db = await openViewerDb();
    const now = Date.now();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ANNOTATIONS_STORE, 'readwrite');
      const store = tx.objectStore(ANNOTATIONS_STORE);
      // Clone plain objects without Svelte proxies
      const plain = JSON.parse(JSON.stringify(annotations)) as ViewerAnnotation[];
      const record: AnnotationCacheRecord<ViewerAnnotation> = {
        items: plain,
        createdAt: now,
        lastAccessed: now,
      };
      const req = store.put(record, key);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
    // Prune expired / excess annotation entries in the background
    pruneStore(ANNOTATIONS_STORE, {
      now,
      maxEntries: ANNOTATIONS_MAX_ENTRIES,
      ttlMs: ANNOTATIONS_TTL_MS,
    }).catch(() => {});
  } catch (err) {
    console.warn('Failed to save to IndexedDB, using memory fallback:', err);
    memoryFallback.set(key, JSON.parse(JSON.stringify(annotations)));
  }
}

/**
 * Loads annotations for a specific file key from IndexedDB, refreshing lastAccessed
 * and transparently upgrading legacy raw-array records.
 */
export async function loadAnnotationsFromIdb(
  key: string
): Promise<ViewerAnnotation[] | null> {
  if (!getIndexedDBFactory()) {
    const cached = memoryFallback.get(key);
    return cached ? JSON.parse(JSON.stringify(cached)) : null;
  }

  try {
    const db = await openViewerDb();
    const now = Date.now();
    return await new Promise<ViewerAnnotation[] | null>((resolve, reject) => {
      const tx = db.transaction(ANNOTATIONS_STORE, 'readwrite');
      const store = tx.objectStore(ANNOTATIONS_STORE);
      const req = store.get(key);

      req.onsuccess = () => {
        const res = req.result;
        if (res && typeof res === 'object' && Array.isArray(res.items)) {
          const rec = res as AnnotationCacheRecord<ViewerAnnotation>;
          if (now - rec.lastAccessed > ANNOTATIONS_TTL_MS) {
            store.delete(key);
            resolve(null);
            return;
          }
          rec.lastAccessed = now;
          store.put(rec, key);
          resolve(rec.items);
          return;
        }
        if (Array.isArray(res)) {
          // Legacy raw array format
          const upgraded: AnnotationCacheRecord<ViewerAnnotation> = {
            items: res as ViewerAnnotation[],
            createdAt: now,
            lastAccessed: now,
          };
          store.put(upgraded, key);
          resolve(res as ViewerAnnotation[]);
          return;
        }
        const cached = memoryFallback.get(key);
        resolve(cached ? JSON.parse(JSON.stringify(cached)) : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Failed to load from IndexedDB, using memory fallback:', err);
    const cached = memoryFallback.get(key);
    return cached ? JSON.parse(JSON.stringify(cached)) : null;
  }
}

/**
 * Clears saved annotations for a specific key from IndexedDB.
 */
export async function clearAnnotationsFromIdb(key: string): Promise<void> {
  memoryFallback.delete(key);
  if (!getIndexedDBFactory()) return;

  try {
    const db = await openViewerDb();
    return await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ANNOTATIONS_STORE, 'readwrite');
      const store = tx.objectStore(ANNOTATIONS_STORE);
      const req = store.delete(key);

      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Failed to clear from IndexedDB:', err);
  }
}

/**
 * Debounce controller for autosaving annotations.
 */
export class AnnotationAutosaver {
  private timer: any = null;
  private pendingKey: string | null = null;
  private pendingAnnotations: ViewerAnnotation[] | null = null;

  constructor(private debounceMs: number = 500) {}

  schedule(key: string, annotations: ViewerAnnotation[]): void {
    this.pendingKey = key;
    this.pendingAnnotations = annotations;

    if (this.timer) {
      clearTimeout(this.timer);
    }

    this.timer = setTimeout(async () => {
      await this.flush();
    }, this.debounceMs);
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.pendingKey && this.pendingAnnotations) {
      const key = this.pendingKey;
      const ann = this.pendingAnnotations;
      this.pendingKey = null;
      this.pendingAnnotations = null;
      await saveAnnotationsToIdb(key, ann);
    }
  }

  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.pendingKey = null;
    this.pendingAnnotations = null;
  }
}
