import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
  parseNcsHeader,
  parseNcsSegment,
  stitchNcsChannels,
  buildNcsHeaderInfo,
  readNcsChannelSlice,
} from './NcsReader.js';
import {
  parsePersystLay,
  parsePersystAnnotations,
  exportPersystLay,
  readPersystChannelSlice,
} from './PersystLayReader.js';
import { isAdichtFile, parseAdicht, readAdichtChannelSlice } from './AdichtReader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../../../');
const REAL_ADICHT_PATH = path.resolve(REPO_ROOT, 'test_data/other_formats/20201007a_CUT.adicht');

describe('Neuralynx / Persyst *.ncs Reader', () => {
  function createSyntheticNcsFile(
    channelName: string,
    samplingRate: number,
    adBitVolts: number,
    numRecords: number,
    options?: { fileName?: string; startTimestampUs?: bigint; constantValue?: number }
  ): File {
    const fileName = options?.fileName ?? `${channelName}.ncs`;
    const startTs = options?.startTimestampUs ?? 0n;
    const headerLines = [
      '######## Neuralynx Data File Header',
      `## File Name: ${fileName}`,
      '-TimeCreated 2023/12/05 12:20:03',
      `-SamplingFrequency ${samplingRate}`,
      `-ADBitVolts ${adBitVolts.toFixed(15)}`,
      `-AcqEntName ${channelName}`,
      '-RecordSize 1044',
      '###################################',
    ];
    let headerStr = headerLines.join('\r\n') + '\r\n';
    while (headerStr.length < 16384) {
      headerStr += ' ';
    }

    const totalBytes = 16384 + numRecords * 1044;
    const buffer = new ArrayBuffer(totalBytes);
    const u8 = new Uint8Array(buffer);

    for (let i = 0; i < 16384; i++) {
      u8[i] = headerStr.charCodeAt(i);
    }

    const dv = new DataView(buffer);
    const recDurationUs = BigInt(Math.round((512 / samplingRate) * 1e6));
    for (let r = 0; r < numRecords; r++) {
      const recBase = 16384 + r * 1044;
      const timestampUs = startTs + BigInt(r) * recDurationUs;
      dv.setBigUint64(recBase, timestampUs, true);
      dv.setUint32(recBase + 8, 1, true);
      dv.setUint32(recBase + 12, samplingRate, true);
      dv.setUint32(recBase + 16, 512, true);

      for (let s = 0; s < 512; s++) {
        const val =
          options?.constantValue !== undefined
            ? options.constantValue
            : Math.round(1000 * Math.sin((2 * Math.PI * (r * 512 + s)) / 50));
        dv.setInt16(recBase + 20 + s * 2, val, true);
      }
    }

    return new File([buffer], fileName);
  }

  it('parses NCS header, sampling rate, ADBitVolts and calculates calibrated duration', async () => {
    const file = createSyntheticNcsFile('CA3_R', 4000, 3.05e-8, 10);
    const meta = await parseNcsHeader(file, file.name, 0);

    expect(meta.label).toBe('CA3_R');
    expect(meta.samplingRate).toBe(4000);
    expect(meta.recordCount).toBe(10);
    expect(meta.durationSeconds).toBe((10 * 512) / 4000);
    expect(meta.scaleUv).toBeCloseTo(3.05e-8 * 1e6, 4);

    const hdrInfo = buildNcsHeaderInfo([meta], 'Test NCS');
    expect(hdrInfo.signals.length).toBe(1);
    expect(hdrInfo.signals[0].label).toBe('CA3_R');
    expect(hdrInfo.signals[0].sample_rate).toBe(4000);
  });

  it('slices calibrated physical samples in µV from NCS records', async () => {
    const file = createSyntheticNcsFile('FCR', 2000, 1e-6, 5); // 1e-6 V = 1.0 µV per count
    const meta = await parseNcsHeader(file, file.name, 0);

    // Read 0.1s to 0.5s
    const samples = await readNcsChannelSlice(meta, 0.1, 0.5);
    expect(samples.length).toBe(Math.ceil(0.5 * 2000) - Math.floor(0.1 * 2000));
    expect(samples[0]).toBeDefined();
    expect(typeof samples[0]).toBe('number');
  });

  it('stitches sequential 4-hour split NCS segments chronologically into continuous channels', async () => {
    const fs = 2000;
    const recsPerSeg = 4; // 4 * 512 = 2048 samples = 1.024 s per segment
    const segDurUs = BigInt(Math.round(((recsPerSeg * 512) / fs) * 1e6));
    const t0Us = 1_700_000_000_000_000n;

    // 2 channels, each split into 3 segments (loaded intentionally out of order)
    const files = [
      createSyntheticNcsFile('35.1 CA3D', fs, 1e-6, recsPerSeg, {
        fileName: '35.1 CA3D_0002.ncs',
        startTimestampUs: t0Us + segDurUs * 2n,
        constantValue: 300,
      }),
      createSyntheticNcsFile('35.1 CA3D', fs, 1e-6, recsPerSeg, {
        fileName: '35.1 CA3D.ncs',
        startTimestampUs: t0Us,
        constantValue: 100,
      }),
      createSyntheticNcsFile('35.1 CA3D', fs, 1e-6, recsPerSeg, {
        fileName: '35.1 CA3D_0001.ncs',
        startTimestampUs: t0Us + segDurUs,
        constantValue: 200,
      }),
      createSyntheticNcsFile('35.7 CA3D', fs, 1e-6, recsPerSeg, {
        fileName: '35.7 CA3D.ncs',
        startTimestampUs: t0Us,
        constantValue: -50,
      }),
    ];

    const segs = await Promise.all(files.map((f) => parseNcsSegment(f, f.name)));
    const stitched = stitchNcsChannels(segs);

    // 3 segments of 35.1 CA3D stitched into 1 continuous channel + 1 separate channel for 35.7 CA3D
    expect(stitched.length).toBe(2);
    const ch351 = stitched.find((c) => c.label === '35.1 CA3D')!;
    const ch357 = stitched.find((c) => c.label === '35.7 CA3D')!;
    expect(ch351).toBeDefined();
    expect(ch357).toBeDefined();
    expect(ch351.segments.length).toBe(3);
    expect(ch351.durationSeconds).toBeCloseTo(3 * 1.024, 3);

    // Read across all 3 segments continuously [0.5s, 2.5s]
    const slice = await readNcsChannelSlice(ch351, 0.5, 2.5);
    expect(slice.length).toBe(4000);
    expect(slice[0]).toBeCloseTo(100, 1);       // inside seg 0 (t=0.5s)
    expect(slice[1500]).toBeCloseTo(200, 1);    // inside seg 1 (t=1.25s)
    expect(slice[3500]).toBeCloseTo(300, 1);    // inside seg 2 (t=2.25s)
  });
});

describe('Persyst .lay + .dat Reader', () => {
  it('parses INI layout configuration, channel map, calibrations, and events', async () => {
    const layText = `
[FileInfo]
File=test_persyst.dat
SamplingRate=256
NumberOfChannels=3
WaveformFormat=0

[Patient]
TestDate=15/11/2026
TestTime=12:00:00
PatientID=P001

[ChannelMap]
Channel1=Fp1
Channel2=Fp2
Channel3=Cz

[Calibration]
Calibration1=0.5
Calibration2=0.5
Calibration3=1.0

[Events]
Event1=1.5, 0.25, Spike, Fp1
Event2=5.0, 1.2, Ripple, Cz
`;
    const layFile = new File([layText], 'test_persyst.lay');

    // Create 3-channel interleaved 16-bit binary dat file (1000 frames)
    const numFrames = 1000;
    const numCh = 3;
    const datBuf = new ArrayBuffer(numFrames * numCh * 2);
    const datDv = new DataView(datBuf);

    for (let f = 0; f < numFrames; f++) {
      for (let c = 0; c < numCh; c++) {
        datDv.setInt16((f * numCh + c) * 2, (c + 1) * 100, true);
      }
    }
    const datFile = new File([datBuf], 'test_persyst.dat');

    const info = await parsePersystLay(layFile, datFile, layFile.name);
    expect(info.samplingRate).toBe(256);
    expect(info.numChannels).toBe(3);
    expect(info.channels[0].label).toBe('Fp1');
    expect(info.channels[1].label).toBe('Fp2');
    expect(info.channels[2].label).toBe('Cz');
    expect(info.channels[0].scaleUv).toBe(0.5);
    expect(info.annotations.length).toBe(2);
    expect(info.annotations[0].text).toBe('Spike');

    // Read channel 0 slice
    const ch0Samples = await readPersystChannelSlice(datFile, info, 0, 0, 1.0);
    expect(ch0Samples.length).toBe(256);
    expect(ch0Samples[0]).toBeCloseTo(100 * 0.5, 3); // raw 100 * scale 0.5 = 50 µV

    // Read channel 2 slice
    const ch2Samples = await readPersystChannelSlice(datFile, info, 2, 0, 1.0);
    expect(ch2Samples[0]).toBeCloseTo(300 * 1.0, 3); // raw 300 * scale 1.0 = 300 µV
  });
});

describe('ADInstruments LabChart .adicht Reader', () => {
  it('parses Persyst [Comments] format accompanying Neuralynx files', async () => {
    const layText = `[FileInfo]
File=35.1 CA3D.ncs
FileType=Neuralynx
MainsFrequency=50

[Comments]
1229.038611,0.000000,0,65536,Spike train start (35.1)
2851.402236,0.000000,0,65536,Tonic Clonic Seizure start (onset in DGV) st.4 (35.7)
`;
    const annots = await parsePersystAnnotations(new File([layText], '35.1 CA3D.lay'));
    expect(annots.length).toBe(2);
    expect(annots[0].onset).toBeCloseTo(1229.038611, 4);
    expect(annots[0].text).toBe('Spike train start (35.1)');
    expect(annots[1].onset).toBeCloseTo(2851.402236, 4);
  });

  it('exports annotations to Persyst .lay format and round-trips cleanly', async () => {
    const layStr = exportPersystLay(
      [
        { onset: 2851.402236, duration: 0, label: 'Tonic Clonic Seizure start (35.7)' },
        {
          onset: 1229.038611,
          duration: 5.5,
          label: 'Spike train',
          channel: '35.1 CA3D',
          note: 'burst\nline2',
        },
      ],
      '35.1 CA3D.ncs (+13 files)'
    );

    expect(layStr).toContain('[FileInfo]\r\nFile=35.1 CA3D.ncs\r\nFileType=Neuralynx\r\nMainsFrequency=50\r\n');
    expect(layStr).toContain('[Comments]\r\n');

    // Round-trip through parsePersystAnnotations
    const reparsed = await parsePersystAnnotations(new File([layStr], '35.1 CA3D.lay'));
    expect(reparsed.length).toBe(2);
    expect(reparsed[0].onset).toBeCloseTo(1229.038611, 5);
    expect(reparsed[0].duration).toBeCloseTo(5.5, 5);
    expect(reparsed[0].text).toBe('Spike train - burst line2 (35.1 CA3D)');
    expect(reparsed[1].onset).toBeCloseTo(2851.402236, 5);
    expect(reparsed[1].duration).toBeNull();
    expect(reparsed[1].text).toBe('Tonic Clonic Seizure start (35.7)');
  });

  it('preserves full Persyst .lay metadata sections when originalLayText is provided and replaces only [Comments]', async () => {
    const originalLay = [
      '[FileInfo]',
      'File=rat35_session.dat',
      'FileType=Persyst',
      'SamplingRate=2000',
      'HeaderLength=0',
      'Calibration=0.5',
      'WaveformCount=2',
      'DataType=0',
      '',
      '[Patient]',
      'ID=Rat35',
      'TestDate=12/05/2026',
      'TestTime=12:19:41',
      '',
      '[ChannelMap]',
      'CA3D-R=1',
      'DGV-L=2',
      '',
      '[Comments]',
      '10.000000,0.000000,0,65536,Old comment',
      '',
      '[SampleTimes]',
      '0=0.0',
    ].join('\r\n');

    const exported = exportPersystLay(
      [
        { onset: 42.5, duration: 1.5, label: 'Ripple', channel: 'CA3D-R' },
        { onset: 100.0, duration: 0, label: 'Seizure start' },
      ],
      {
        recordingFileName: 'rat35_session.dat',
        originalLayText: originalLay,
      }
    );

    // Must preserve EVERY original Persyst header section verbatim!
    expect(exported).toContain('File=rat35_session.dat\r\n');
    expect(exported).toContain('SamplingRate=2000\r\n');
    expect(exported).toContain('WaveformCount=2\r\n');
    expect(exported).toContain('[Patient]\r\nID=Rat35\r\n');
    expect(exported).toContain('[ChannelMap]\r\nCA3D-R=1\r\nDGV-L=2\r\n');
    expect(exported).toContain('[SampleTimes]\r\n0=0.0\r\n');
    // Old comment replaced with new comments
    expect(exported).not.toContain('Old comment');
    expect(exported).toContain('42.500000,1.500000,0,65536,Ripple (CA3D-R)\r\n');
    expect(exported).toContain('100.000000,0.000000,0,65536,Seizure start\r\n');

    // Must never self-reference a .lay file even when called without originalLayText
    const fallback = exportPersystLay([{ onset: 1, label: 'Test' }], '35.1 CA3D.lay (+13 files)');
    expect(fallback).not.toContain('File=35.1 CA3D.lay');
    expect(fallback).toContain('File=35.1 CA3D.dat');
  });

  it.skipIf(!fs.existsSync(REAL_ADICHT_PATH))(
    'parses real LabChart 20201007a_CUT.adicht with all 6 channels, waveforms, and 388 comments',
    async () => {
      const blob = await fs.openAsBlob(REAL_ADICHT_PATH);
      expect(await isAdichtFile(blob)).toBe(true);

      const info = await parseAdicht(blob, '20201007a_CUT.adicht');
      expect(info.version).toBe(29);
      expect(info.clusterSize).toBe(16384);
      expect(info.channels.length).toBe(6);
      expect(info.channels.map((c) => c.label)).toEqual([
        'FCR',
        'CA3D-R',
        'CA3V-R',
        'FCL',
        'DGD-L',
        'DGV-L',
      ]);
      expect(info.channels[0].samplingRate).toBe(4000);
      expect(info.channels[0].displayUnit).toBe('µV');
      expect(info.durationSeconds).toBeCloseTo(3598.5, 1);

      // Verify embedded LabChart annotations (global vs channel-specific)
      expect(info.annotations.length).toBe(388);
      expect(info.annotations[0].text).toBe('Proictal_STOP');
      expect(info.annotations[0].channel).toBeUndefined();
      expect(info.annotations[0].onset).toBeCloseTo(59.5, 2);
      const seizureStart = info.annotations.find((a) => a.text === 'Tonic-clonic seizure start');
      expect(seizureStart).toBeDefined();
      expect(seizureStart!.channel).toBe('CA3D-R');
      expect(seizureStart!.onset).toBeCloseTo(100.22, 2);

      // Decode across block 0 (2000 samples = 0.5s) into block 1 (t=0..1.5s)
      const ch0 = await readAdichtChannelSlice(blob, info, 0, 0, 1.5);
      expect(ch0.length).toBe(6000);
      // Sample 0 is raw -668 * 0.3125 µV = -208.75 µV
      expect(ch0[0]).toBeCloseTo(-668 * 0.3125, 2);
      // Ensure smooth physiological signal (no artificial ±32768 spikes)
      let maxAbs = 0;
      for (let i = 0; i < ch0.length; i++) {
        const a = Math.abs(ch0[i]);
        if (a > maxAbs) maxAbs = a;
      }
      expect(maxAbs).toBeGreaterThan(10);
      expect(maxAbs).toBeLessThan(5000);
    }
  );
});
