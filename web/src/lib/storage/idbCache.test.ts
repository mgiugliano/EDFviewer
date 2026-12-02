import { describe, it, expect } from 'vitest';
import { computeFilesFingerprint, selectKeysToEvict } from './idbCache.js';

describe('Bounded Smart IndexedDB Cache (idbCache)', () => {
  it('produces different content fingerprints for same-name files with different content', async () => {
    const bufA = new Uint8Array(200_000);
    const bufB = new Uint8Array(200_000);
    bufA.fill(0x11);
    bufB.fill(0x11);
    // Change a single byte near the end of bufB (same name, same size!)
    bufB[bufB.length - 10] = 0x22;

    const fileA = new File([bufA], 'recording.edf', { lastModified: 1700000000000 });
    const fileB = new File([bufB], 'recording.edf', { lastModified: 1700000000000 });

    const fpA = await computeFilesFingerprint(fileA);
    const fpB = await computeFilesFingerprint(fileB);

    expect(fpA).not.toBe(fpB);
    expect(fpA.startsWith('v3|recording.edf|1|')).toBe(true);
  });

  it('produces identical fingerprints for identical multi-file batches regardless of file order', async () => {
    const f1 = new File([new Uint8Array([1, 2, 3, 4])], 'CA3D.ncs');
    const f2 = new File([new Uint8Array([5, 6, 7, 8])], 'CA3D_0001.ncs');

    const fpOrder1 = await computeFilesFingerprint([f1, f2]);
    const fpOrder2 = await computeFilesFingerprint([f2, f1]);

    expect(fpOrder1).toBe(fpOrder2);
  });

  it('produces different fingerprints for multi-file batches with different companion files', async () => {
    const f1 = new File([new Uint8Array([1, 2, 3, 4])], 'CA3D.ncs');
    const f2 = new File([new Uint8Array([5, 6, 7, 8])], 'CA3D_0001.ncs');

    const fpSingle = await computeFilesFingerprint([f1]);
    const fpPair = await computeFilesFingerprint([f1, f2]);

    expect(fpSingle).not.toBe(fpPair);
  });

  it('evicts expired TTL entries and enforces LRU maxEntries + maxBytes caps', () => {
    const now = 1_000_000_000;
    const ttlMs = 7 * 24 * 60 * 60 * 1000; // 7 days

    const entries = [
      { key: 'expired', size: 100, lastAccessed: now - ttlMs - 1000 },
      { key: 'newest', size: 20_000_000, lastAccessed: now - 100 },
      { key: 'second', size: 20_000_000, lastAccessed: now - 200 },
      { key: 'third_over_bytes', size: 20_000_000, lastAccessed: now - 300 },
      { key: 'fourth_oldest', size: 5_000_000, lastAccessed: now - 400 },
    ];

    const victims = selectKeysToEvict(entries, {
      now,
      maxEntries: 3,
      maxBytes: 50_000_000,
      ttlMs,
    });

    // 'expired' exceeds TTL; 'newest' (20M) + 'second' (20M) = 40M kept;
    // 'third_over_bytes' (+20M = 60M > 50M) evicted; 'fourth_oldest' (+5M = 45M <= 50M, count 3 <= 3) kept!
    expect(victims).toContain('expired');
    expect(victims).toContain('third_over_bytes');
    expect(victims).not.toContain('newest');
    expect(victims).not.toContain('second');
  });
});
