import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll } from 'vitest';

import { initSync } from '../../wasm/pkg/edf_core.js';
import * as wasmExports from '../../wasm/pkg/edf_core.js';
import { encodeEdfPlus } from './edfWriter.js';
import { EdfEngine } from './EdfEngine.js';
import { UniversalEngine } from './UniversalEngine.js';
import type { WasmModule } from './types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../../');
const REAL_ADICHT_PATH = path.resolve(REPO_ROOT, 'test_data/other_formats/20201007a_CUT.adicht');

let wasm: WasmModule;

beforeAll(() => {
  const wasmPath = path.resolve(__dirname, '../../wasm/pkg/edf_core_bg.wasm');
  const wasmBytes = fs.readFileSync(wasmPath);
  initSync({ module: wasmBytes });
  wasm = wasmExports as unknown as WasmModule;
});

describe('EDF+C Binary Writer & Round-Trip Export', () => {
  it('encodes multi-channel waveforms + TAL annotations and round-trips through Rust WASM EdfEngine', async () => {
    const fsHz = 1000;
    const durSec = 3;
    const n = fsHz * durSec;
    const ch0 = new Float32Array(n);
    const ch1 = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      ch0[i] = 250 * Math.sin((2 * Math.PI * 10 * i) / fsHz);
      ch1[i] = -120 * Math.cos((2 * Math.PI * 25 * i) / fsHz);
    }

    const edfBytes = encodeEdfPlus(
      [
        { label: 'CA3D-R', unit: 'µV', sampleRate: fsHz, samples: ch0 },
        { label: 'DGV-L', unit: 'µV', sampleRate: fsHz, samples: ch1 },
      ],
      {
        patient: 'Rat35',
        startDate: new Date('2026-12-09T12:30:00Z'),
        annotations: [
          { onset: 0.45, duration: null, text: 'Spike onset' },
          { onset: 1.75, duration: 0.5, text: 'Seizure burst' },
        ],
        includeAnnotations: true,
      }
    );

    // Open exported bytes with our strict Rust WASM EDF+ parser!
    const edfFile = new File([edfBytes.slice().buffer], 'clip.edf');
    const engine = new EdfEngine(edfFile, wasm);
    const hdr = await engine.open();

    expect(hdr.is_edfplus).toBe(true);
    expect(hdr.data_signals.length).toBe(2);
    expect(hdr.annotation_signals.length).toBe(1);
    expect(hdr.signals[0].label).toBe('CA3D-R');
    expect(hdr.signals[1].label).toBe('DGV-L');
    expect(hdr.signals[0].sample_rate).toBe(1000);
    expect(hdr.duration_seconds).toBe(3);

    // Verify waveforms round-trip accurately within 16-bit quantization tolerance (< 0.05 µV)
    const decoded0 = await engine.getRawSamples({ a: 0 }, 0, 3);
    expect(decoded0.length).toBe(3000);
    expect(decoded0[25]).toBeCloseTo(ch0[25], 1);
    expect(decoded0[500]).toBeCloseTo(ch0[500], 1);

    // Verify embedded TAL annotations round-trip accurately
    const scanRes = await engine.scan();
    expect(scanRes.annotations.length).toBe(2);
    expect(scanRes.annotations[0].onset).toBeCloseTo(0.45, 3);
    expect(scanRes.annotations[0].text).toBe('Spike onset');
    expect(scanRes.annotations[1].onset).toBeCloseTo(1.75, 3);
    expect(scanRes.annotations[1].duration).toBeCloseTo(0.5, 3);
    expect(scanRes.annotations[1].text).toBe('Seizure burst');
  });

  it.skipIf(!fs.existsSync(REAL_ADICHT_PATH))(
    'exports a 10-second clip from real LabChart .adicht into a valid EDF+ file with shifted comments',
    async () => {
      const blob = await fs.openAsBlob(REAL_ADICHT_PATH);
      const file = Object.assign(blob, { name: '20201007a_CUT.adicht' }) as unknown as File;
      const uEngine = new UniversalEngine(file, wasm);
      await uEngine.open();
      const allAnnots = uEngine.getAnnotations();

      // Export 55s .. 65s (contains 'Proictal_STOP' at 59.5s -> should shift to 4.5s!)
      const exported = await uEngine.exportEdf({
        t0: 55,
        t1: 65,
        channels: [
          { label: 'FCR', a: 0 },
          { label: 'CA3D-R', a: 1 },
        ],
        annotations: allAnnots,
        includeAnnotations: true,
      });

      const edfFile = new File([exported.slice().buffer], '20201007a_55s-65s.edf');
      const verifyEngine = new EdfEngine(edfFile, wasm);
      const hdr = await verifyEngine.open();
      expect(hdr.data_signals.length).toBe(2);
      expect(hdr.duration_seconds).toBe(10);
      expect(hdr.signals[0].label).toBe('FCR');
      expect(hdr.signals[1].label).toBe('CA3D-R');

      const scanRes = await verifyEngine.scan();
      const proictal = scanRes.annotations.find((a) => a.text === 'Proictal_STOP');
      expect(proictal).toBeDefined();
      expect(proictal!.onset).toBeCloseTo(4.5, 2);

      uEngine.dispose();
    }
  );
});
