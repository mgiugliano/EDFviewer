/**
 * Pure synchronization & validation helpers for Local Video-EEG Playback.
 *
 * Sign convention:
 *   videoTime = eegTime + offsetSec
 *   eegTime   = videoTime - offsetSec
 *
 * Example: if the video started 10 seconds BEFORE the EEG recording,
 * then EEG t = 0 s corresponds to video t = 10 s, so offsetSec = +10.
 */

export const BROWSER_VIDEO_EXTENSIONS = ['.mp4', '.webm', '.mov', '.m4v', '.ogv'] as const;
export const CONVERTIBLE_VIDEO_EXTENSIONS = ['.mpg', '.mpeg', '.avi', '.mkv', '.wmv', '.flv'] as const;

export interface VideoTimeMapping {
  /** Unclamped target video time in seconds */
  rawVideoTime: number;
  /** Clamped target video time within [0, videoDuration] */
  clampedVideoTime: number;
  /** Whether the EEG time falls outside the video's playable bounds */
  outOfRange: 'before' | 'after' | null;
}

/**
 * Maps an EEG timeline timestamp (seconds) to the corresponding video timestamp.
 */
export function eegToVideoTime(
  eegTimeSec: number,
  offsetSec: number,
  videoDurationSec: number
): VideoTimeMapping {
  const rawVideoTime = eegTimeSec + offsetSec;
  const maxDur = Number.isFinite(videoDurationSec) && videoDurationSec > 0 ? videoDurationSec : 0;

  if (rawVideoTime < 0) {
    return { rawVideoTime, clampedVideoTime: 0, outOfRange: 'before' };
  }
  if (maxDur > 0 && rawVideoTime > maxDur) {
    return { rawVideoTime, clampedVideoTime: maxDur, outOfRange: 'after' };
  }
  return { rawVideoTime, clampedVideoTime: rawVideoTime, outOfRange: null };
}

/**
 * Maps a video timestamp (seconds) back to the EEG timeline.
 */
export function videoToEegTime(
  videoTimeSec: number,
  offsetSec: number,
  eegDurationSec: number
): number {
  const raw = videoTimeSec - offsetSec;
  if (!Number.isFinite(raw)) return 0;
  if (eegDurationSec > 0) {
    return Math.max(0, Math.min(eegDurationSec, raw));
  }
  return Math.max(0, raw);
}

/**
 * Computes the new `offsetSec` that anchors `currentVideoTimeSec` to `currentEegTimeSec`.
 */
export function computeAnchorOffset(
  currentVideoTimeSec: number,
  currentEegTimeSec: number
): number {
  const offset = currentVideoTimeSec - currentEegTimeSec;
  return Math.round(offset * 1000) / 1000;
}

/**
 * Computes whether the EEG viewport should auto-page when the playhead advances.
 * Returns the new `tStart` if paging is needed, or `null` if the playhead is still comfortably visible.
 */
export function computeAutoPageTStart(
  playheadSec: number,
  currentTStart: number,
  pageDurationSec: number,
  totalDurationSec: number
): number | null {
  const page = Math.max(0.1, pageDurationSec);
  const maxStart = Math.max(0, totalDurationSec - page);
  const currentTEnd = currentTStart + page;

  // If playhead moved past 92% of the current page or behind the left edge, page cleanly
  if (playheadSec > currentTStart + page * 0.92 || playheadSec < currentTStart) {
    // Place playhead near 10% from the left edge of the new page for comfortable forward context
    const desired = Math.max(0, Math.min(maxStart, playheadSec - page * 0.1));
    if (Math.abs(desired - currentTStart) > 0.01) {
      return desired;
    }
  }
  void currentTEnd;
  return null;
}

/**
 * Classifies a filename as natively browser-playable, convertible (e.g. .mpg/.avi via HandBrake), or not a video.
 */
export function classifyVideoFile(
  fileName: string
): 'supported' | 'needs_conversion' | 'not_video' {
  const lower = fileName.toLowerCase().trim();
  if (BROWSER_VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return 'supported';
  }
  if (CONVERTIBLE_VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return 'needs_conversion';
  }
  return 'not_video';
}

/**
 * Formats seconds as `HH:MM:SS.mmm` (or `-HH:MM:SS.mmm` for negative values).
 */
export function formatVideoClock(sec: number): string {
  if (!Number.isFinite(sec)) return '00:00:00.000';
  const sign = sec < 0 ? '-' : '';
  const abs = Math.abs(sec);
  const whole = Math.floor(abs);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const ms = Math.floor((abs - whole) * 1000);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const pad3 = (n: number) => String(n).padStart(3, '0');
  return `${sign}${pad2(h)}:${pad2(m)}:${pad2(s)}.${pad3(ms)}`;
}
