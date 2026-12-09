import { describe, it, expect } from 'vitest';
import {
  classifyVideoFile,
  computeAnchorOffset,
  computeAutoPageTStart,
  eegToVideoTime,
  formatVideoClock,
  videoToEegTime,
} from './videoSync.js';

describe('Video-EEG Synchronization Utilities', () => {
  it('maps EEG time to video time with positive/negative offsets and out-of-range detection', () => {
    // Video started 10s before EEG -> offset = +10
    expect(eegToVideoTime(5, 10, 100)).toEqual({
      rawVideoTime: 15,
      clampedVideoTime: 15,
      outOfRange: null,
    });

    // Video started 20s AFTER EEG -> offset = -20; EEG t=5s is before video start
    expect(eegToVideoTime(5, -20, 100)).toEqual({
      rawVideoTime: -15,
      clampedVideoTime: 0,
      outOfRange: 'before',
    });

    // EEG t=95s with offset +10 -> raw 105s > duration 100s
    expect(eegToVideoTime(95, 10, 100)).toEqual({
      rawVideoTime: 105,
      clampedVideoTime: 100,
      outOfRange: 'after',
    });
  });

  it('maps video time back to clamped EEG timeline and computes anchor offsets accurately', () => {
    const offset = computeAnchorOffset(42.35, 100.1);
    expect(offset).toBeCloseTo(-57.75, 3);

    const mappedVideo = eegToVideoTime(100.1, offset, 300);
    expect(mappedVideo.clampedVideoTime).toBeCloseTo(42.35, 3);

    const mappedEeg = videoToEegTime(42.35, offset, 600);
    expect(mappedEeg).toBeCloseTo(100.1, 3);
  });

  it('auto-pages EEG viewport cleanly when playhead approaches right edge or jumps behind left edge', () => {
    // Playhead at 5s inside [0, 10s] -> no paging needed
    expect(computeAutoPageTStart(5.0, 0, 10, 100)).toBeNull();

    // Playhead at 9.5s (> 92% of [0, 10s]) -> pages forward so playhead is at 10% (8.5s)
    expect(computeAutoPageTStart(9.5, 0, 10, 100)).toBeCloseTo(8.5, 3);

    // Playhead jumped backward to 2s while viewing [20, 30s] -> pages back to 1.0s
    expect(computeAutoPageTStart(2.0, 20, 10, 100)).toBeCloseTo(1.0, 3);
  });

  it('classifies browser-playable vs convertible video extensions', () => {
    expect(classifyVideoFile('seizure_cam.mp4')).toBe('supported');
    expect(classifyVideoFile('rat35.WEBM')).toBe('supported');
    expect(classifyVideoFile('clip.mov')).toBe('supported');
    expect(classifyVideoFile('cheetah_video.mpg')).toBe('needs_conversion');
    expect(classifyVideoFile('capture.AVI')).toBe('needs_conversion');
    expect(classifyVideoFile('trace.edf')).toBe('not_video');
  });

  it('formats video clock strings with milliseconds', () => {
    expect(formatVideoClock(3661.25)).toBe('01:01:01.250');
    expect(formatVideoClock(-5.5)).toBe('-00:00:05.500');
  });
});
