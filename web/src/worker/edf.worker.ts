import initWasm, * as wasmExports from '../wasm/pkg/edf_core.js';
import { UniversalEngine } from '../lib/engine/UniversalEngine.js';
import {
  computeFilesFingerprint,
  getOverviewCache,
  putOverviewCache,
} from '../lib/storage/idbCache.js';
import type {
  Annotation,
  ScanProgress,
  WasmModule,
} from '../lib/engine/types.js';
import type {
  WorkerInMessage,
  WorkerOutMessage,
} from '../lib/engine/protocol.js';

let wasmInitialized = false;
let engine: UniversalEngine | null = null;
let currentFile: File | null = null;
let currentCacheKey: string | null = null;
let scanAbortController: AbortController | null = null;
let latestViewRequestId = 0;

async function ensureWasm(): Promise<WasmModule> {
  if (!wasmInitialized) {
    await initWasm();
    wasmInitialized = true;
  }
  return wasmExports as unknown as WasmModule;
}

// ---------------------------------------------------------------------------
// Background Scan Runner
// ---------------------------------------------------------------------------

function startBackgroundScan(file: File, cacheKey: string) {
  if (!engine) return;

  scanAbortController?.abort();
  scanAbortController = new AbortController();
  const signal = scanAbortController.signal;

  engine
    .scan(
      (progress: ScanProgress) => {
        const msg: WorkerOutMessage = { type: 'progress', progress };
        self.postMessage(msg);
      },
      signal,
      (annots: Annotation[]) => {
        const msg: WorkerOutMessage = {
          type: 'annotations',
          items: annots,
          done: false,
        };
        self.postMessage(msg);
      }
    )
    .then(async () => {
      if (!engine || signal.aborted) return;
      const allAnnots = engine.getAnnotations();
      const doneMsg: WorkerOutMessage = {
        type: 'annotations',
        items: allAnnots,
        done: true,
      };
      self.postMessage(doneMsg);

      try {
        const overviewBytes = engine.exportOverview();
        if (overviewBytes.byteLength > 0) {
          await putOverviewCache(cacheKey, overviewBytes);
        }
      } catch {
        // Silently ignore cache store failure
      }
    })
    .catch((err) => {
      if (!signal.aborted) {
        console.warn('Background overview scan failed:', err);
      }
    });
}

// ---------------------------------------------------------------------------
// Worker Message Dispatch
// ---------------------------------------------------------------------------

self.onmessage = async (e: MessageEvent<WorkerInMessage>) => {
  const msg = e.data;
  if (!msg || !msg.type) return;

  switch (msg.type) {
    case 'open': {
      try {
        const wasm = await ensureWasm();
        const files = msg.files && msg.files.length > 0 ? msg.files : (msg.file ? [msg.file] : []);
        if (files.length === 0) {
          throw new Error('No files provided in open request');
        }
        currentFile = files[0];
        engine = new UniversalEngine(files, wasm);
        const header = await engine.open();

        const cacheKey = await computeFilesFingerprint(files);
        currentCacheKey = cacheKey;

        // Check IndexedDB overview cache first (bounded LRU + TTL + content fingerprint)
        const cachedOverview = await getOverviewCache(cacheKey);
        if (cachedOverview && cachedOverview.byteLength > 0) {
          try {
            engine.importOverview(cachedOverview);
          } catch {
            // Bad cached bytes will be regenerated when client triggers 'scan'
          }
        }

        // Note: We do NOT auto-start background scan here before posting open_result.
        // The main thread calls startScan() immediately after initializing its
        // annotation store from IndexedDB, preventing a race where fast/pre-parsed
        // annotations (.adicht, .lay, .ncs+.lay) arrive before IDB load and get wiped.
        const res: WorkerOutMessage = {
          id: msg.id,
          type: 'open_result',
          header,
        };
        self.postMessage(res);
      } catch (err) {
        const res: WorkerOutMessage = {
          id: msg.id,
          type: 'open_result',
          error: String(err),
        };
        self.postMessage(res);
      }
      break;
    }

    case 'view': {
      const reqId = msg.id;
      latestViewRequestId = reqId;

      if (!engine) {
        const res: WorkerOutMessage = {
          id: reqId,
          type: 'view_result',
          error: 'No EDF file opened',
        };
        self.postMessage(res);
        return;
      }

      try {
        const result = await engine.getView(msg.req);

        // Check if superseded by a newer view request (latest-view-wins)
        if (reqId !== latestViewRequestId) {
          const res: WorkerOutMessage = {
            id: reqId,
            type: 'view_result',
            stale: true,
          };
          self.postMessage(res);
          return;
        }

        // Collect Float32Array buffers for zero-copy transferable transfer
        const transferables: ArrayBuffer[] = [];
        for (const ch of result.channels) {
          if (ch.values && ch.values.buffer instanceof ArrayBuffer) {
            transferables.push(ch.values.buffer);
          }
        }

        const res: WorkerOutMessage = {
          id: reqId,
          type: 'view_result',
          result,
        };
        self.postMessage(res, { transfer: transferables });
      } catch (err) {
        if (reqId === latestViewRequestId) {
          const res: WorkerOutMessage = {
            id: reqId,
            type: 'view_result',
            error: String(err),
          };
          self.postMessage(res);
        }
      }
      break;
    }

    case 'spectrogram': {
      const reqId = msg.id;
      if (!engine) {
        const res: WorkerOutMessage = {
          id: reqId,
          type: 'spectrogram_result',
          error: 'No EDF file opened',
        };
        self.postMessage(res);
        return;
      }

      try {
        const result = await engine.getSpectrogram(msg.req);
        const transferables: ArrayBuffer[] = [];
        if (result.power_db instanceof Float32Array && result.power_db.buffer instanceof ArrayBuffer) {
          transferables.push(result.power_db.buffer);
        }
        const res: WorkerOutMessage = {
          id: reqId,
          type: 'spectrogram_result',
          result,
        };
        self.postMessage(res, { transfer: transferables });
      } catch (err) {
        const res: WorkerOutMessage = {
          id: reqId,
          type: 'spectrogram_result',
          error: String(err),
        };
        self.postMessage(res);
      }
      break;
    }

    case 'export_edf': {
      const reqId = msg.id;
      if (!engine) {
        const res: WorkerOutMessage = {
          id: reqId,
          type: 'export_edf_result',
          error: 'No recording opened',
        };
        self.postMessage(res);
        return;
      }

      try {
        const bytes = await engine.exportEdf(msg.req);
        const transferables: ArrayBuffer[] =
          bytes.buffer instanceof ArrayBuffer ? [bytes.buffer] : [];
        const res: WorkerOutMessage = {
          id: reqId,
          type: 'export_edf_result',
          bytes,
        };
        self.postMessage(res, { transfer: transferables });
      } catch (err) {
        const res: WorkerOutMessage = {
          id: reqId,
          type: 'export_edf_result',
          error: String(err),
        };
        self.postMessage(res);
      }
      break;
    }

    case 'prefetch': {
      if (engine) {
        engine.prefetch(msg.t0, msg.t1).catch(() => {});
      }
      break;
    }

    case 'scan': {
      if (engine && currentFile) {
        const hdr = engine.getHeader();
        const hasEdfAnnotations = (hdr?.annotation_signals?.length ?? 0) > 0;
        if (engine.isOverviewReady() && !hasEdfAnnotations) {
          // Overview already restored from IndexedDB and no EDF+ TAL scan needed;
          // still emit any pre-parsed annotations cleanly.
          const allAnnots = engine.getAnnotations();
          const doneMsg: WorkerOutMessage = {
            type: 'annotations',
            items: allAnnots,
            done: true,
          };
          self.postMessage(doneMsg);
        } else {
          const cacheKey =
            currentCacheKey ??
            `${currentFile.name}|${currentFile.size}|${currentFile.lastModified}|v1`;
          startBackgroundScan(currentFile, cacheKey);
        }
      }
      break;
    }

    case 'cancelScan': {
      scanAbortController?.abort();
      scanAbortController = null;
      break;
    }

    case 'close': {
      scanAbortController?.abort();
      scanAbortController = null;
      if (engine) {
        engine.close();
        engine = null;
      }
      currentFile = null;
      currentCacheKey = null;
      const res: WorkerOutMessage = {
        id: msg.id,
        type: 'close_result',
      };
      self.postMessage(res);
      break;
    }

    default:
      break;
  }
};
