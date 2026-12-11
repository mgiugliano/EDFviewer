import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, beforeAll } from 'vitest';

import { initSync } from '../../wasm/pkg/edf_core.js';
import * as wasmExports from '../../wasm/pkg/edf_core.js';
import { encodeEdfPlus, formatEdfPlusPatient } from './edfWriter.js';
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

  it('exports a 28-channel clip from Persyst .lay/.dat in a single chunked pass and round-trips cleanly', async () => {
    const numCh = 28;
    const fsHz = 250;
    const durSec = 4;
    const totalFrames = fsHz * durSec;

    // Build Persyst .lay + interleaved int16 .dat (scale = 0.5 uV/count)
    const chLines = Array.from({ length: numCh }, (_, i) => `Channel${i + 1}=CH${i + 1}`).join('\r\n');
    const calLines = Array.from({ length: numCh }, (_, i) => `Calibration${i + 1}=0.5`).join('\r\n');
    const layText = [
      '[FileInfo]',
      'File=nl_28ch.dat',
      'FileType=Persyst',
      `SamplingRate=${fsHz}`,
      `NumberOfChannels=${numCh}`,
      'WaveformFormat=0',
      '',
      '[ChannelMap]',
      chLines,
      '',
      '[Calibration]',
      calLines,
      '',
      '[Comments]',
      '2.250000,0.500000,0,65536,Burst event',
    ].join('\r\n');

    const datBuf = new ArrayBuffer(totalFrames * numCh * 2);
    const dv = new DataView(datBuf);
    for (let f = 0; f < totalFrames; f++) {
      for (let c = 0; c < numCh; c++) {
        // Distinct DC + sine per channel so we verify zero channel mix-up
        const valCounts = Math.round((c + 1) * 20 + 100 * Math.sin((2 * Math.PI * 5 * f) / fsHz));
        dv.setInt16((f * numCh + c) * 2, valCounts, true);
      }
    }

    const layFile = new File([layText], 'nl_28ch.lay');
    const datFile = new File([datBuf], 'nl_28ch.dat');

    const uEngine = new UniversalEngine([layFile, datFile], wasm);
    const hdr = await uEngine.open();
    expect(hdr.signals.length).toBe(28);
    expect(hdr.primary_data_file).toBe('nl_28ch.dat');
    expect(hdr.original_lay_text).toContain('[ChannelMap]');

    // Export [1.0s, 3.0s] across all 28 channels
    const exported = await uEngine.exportEdf({
      t0: 1.0,
      t1: 3.0,
      channels: hdr.signals.map((s, idx) => ({ label: s.label, a: idx })),
      annotations: uEngine.getAnnotations(),
      includeAnnotations: true,
    });

    // Verify round-trip via Rust WASM EdfEngine
    const edfFile = new File([exported.slice().buffer], 'nl_28ch_clip.edf');
    const verifyEngine = new EdfEngine(edfFile, wasm);
    const vHdr = await verifyEngine.open();
    expect(vHdr.data_signals.length).toBe(28);
    expect(vHdr.duration_seconds).toBe(2);

    // Check channel 0 and channel 27 amplitudes via single-pass getMultiChannelRawSamples
    const multi = await verifyEngine.getMultiChannelRawSamples([{ a: 0 }, { a: 27 }], 0, 2);
    expect(multi[0].length).toBe(500);
    // At f=0 (t=1.0s): sin(2*pi*5*1) = 0 -> val = (c+1)*20 counts * 0.5 uV = (c+1)*10 uV
    expect(multi[0][0]).toBeCloseTo(10, 1);
    expect(multi[1][0]).toBeCloseTo(280, 1);

    // Annotation at 2.25s shifted by -1.0s -> 1.25s
    const scanRes = await verifyEngine.scan();
    expect(scanRes.annotations.length).toBe(1);
    expect(scanRes.annotations[0].onset).toBeCloseTo(1.25, 2);
    expect(scanRes.annotations[0].text).toBe('Burst event');

    uEngine.dispose();
  });

  it('surfaces a clear actionable error when browser throws NotFoundError during EDF+ export', async () => {
    const layText = [
      '[FileInfo]',
      'File=vanished.dat',
      'FileType=Persyst',
      'SamplingRate=250',
      'Calibration=1',
      'WaveformCount=1',
      'DataType=0',
      '[ChannelMap]',
      'CH1=1',
    ].join('\r\n');
    const layFile = new File([layText], 'vanished.lay');
    // Mock a .dat file whose .slice().arrayBuffer() throws Chromium's exact NotFoundError
    const vanishedDat = {
      name: 'vanished.dat',
      size: 250 * 4 * 2,
      slice: () => ({
        arrayBuffer: async () => {
          throw new DOMException(
            'A requested file or directory could not be found at the time an operation was processed.',
            'NotFoundError'
          );
        },
      }),
    } as unknown as File;

    const uEngine = new UniversalEngine([layFile, vanishedDat], wasm);
    await uEngine.open();

    await expect(
      uEngine.exportEdf({
        t0: 0,
        t1: 2,
        channels: [{ label: 'CH1', a: 0 }],
        annotations: [],
      })
    ).rejects.toThrow(/Could not read "vanished\.dat".*Open File/i);

    uEngine.dispose();
  });

  it('produces strict EDF+C compliant 4-subfield patient & 5-subfield recording headers for Persyst/LabChart/EDFbrowser', () => {
    expect(formatEdfPlusPatient('LabChart Recording')).toBe('X X X LabChart_Recording');
    expect(formatEdfPlusPatient('Persyst / Neuralynx Recording')).toBe('X X X Persyst_Neuralynx_Recording');
    expect(formatEdfPlusPatient('Rat35')).toBe('X X X Rat35');
    expect(formatEdfPlusPatient('')).toBe('X X X X');
    expect(formatEdfPlusPatient('P001 F 14-MAY-1990 Doe_Jane')).toBe('P001 F 14-MAY-1990 Doe_Jane');

    const edfBytes = encodeEdfPlus(
      [{ label: 'CA3D-R', unit: 'µV', sampleRate: 250, samples: new Float32Array(500) }],
      {
        patient: 'Persyst / Neuralynx Recording',
        startDate: new Date('2026-12-09T12:00:00Z'),
        annotations: [{ onset: 0.5, duration: null, text: 'Seizure start' }],
        includeAnnotations: true,
      }
    );

    const ascii = new TextDecoder('ascii');
    const patientField = ascii.decode(edfBytes.subarray(8, 88)).trim();
    const recordingField = ascii.decode(edfBytes.subarray(88, 168)).trim();
    const reservedField = ascii.decode(edfBytes.subarray(192, 236)).trim();

    expect(patientField).toBe('X X X Persyst_Neuralynx_Recording');
    expect(patientField).toMatch(
      /^[^\s]+ [MFX] (?:X|\d{2}-[A-Z]{3}-\d{4}) [^\s]+$/
    );
    expect(recordingField).toMatch(/^Startdate \d{2}-[A-Z]{3}-\d{4} [^\s]+ [^\s]+ [^\s]+$/);
    expect(reservedField).toBe('EDF+C');
    // Trailing NUL sentinel at end of file (last 2 bytes of final TAL record must be 0x00, 0x00)
    expect(edfBytes[edfBytes.length - 1]).toBe(0);
    expect(edfBytes[edfBytes.length - 2]).toBe(0);
  });
});
