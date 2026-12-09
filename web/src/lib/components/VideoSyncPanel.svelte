<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    computeAnchorOffset,
    eegToVideoTime,
    formatVideoClock,
    videoToEegTime,
  } from '../video/videoSync.js';

  interface Props {
    videoUrl: string;
    videoFileName: string;
    eegPlayheadSec: number;
    eegDurationSec: number;
    offsetSec: number;
    isFloating: boolean;
    onOffsetChange: (newOffsetSec: number) => void;
    onVideoTimeUpdate: (newEegTimeSec: number, isPlaying: boolean) => void;
    onPlayStateChange: (playing: boolean) => void;
    onToggleFloating: () => void;
    onClose: () => void;
  }

  let {
    videoUrl,
    videoFileName,
    eegPlayheadSec,
    eegDurationSec,
    offsetSec,
    isFloating,
    onOffsetChange,
    onVideoTimeUpdate,
    onPlayStateChange,
    onToggleFloating,
    onClose,
  }: Props = $props();

  let videoEl: HTMLVideoElement | null = $state(null);
  let videoDuration = $state(0);
  let currentVideoTime = $state(0);
  let isVideoPlaying = $state(false);
  let isMuted = $state(true);
  let playbackRate = $state(1.0);
  let loadError = $state<string | null>(null);
  let outOfRange = $state<'before' | 'after' | null>(null);

  // Floating PiP drag position
  let floatX = $state(24);
  let floatY = $state(68);
  let isDraggingPanel = $state(false);
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  let rafId = 0;
  let isApplyingExternalSeek = false;
  let lastReportedEegTime = -1;

  const SPEED_OPTIONS = [0.25, 0.5, 1.0, 1.5, 2.0, 4.0];

  // Sync video element whenever external eegPlayheadSec or offsetSec changes (when not driven by playback RAF)
  $effect(() => {
    const targetEeg = eegPlayheadSec;
    const off = offsetSec;
    const dur = videoDuration;
    if (!videoEl || loadError) return;

    const mapped = eegToVideoTime(targetEeg, off, dur);
    outOfRange = mapped.outOfRange;

    // Avoid feedback loop if video playback itself just reported this exact EEG time
    if (isVideoPlaying && Math.abs(targetEeg - lastReportedEegTime) < 0.08) {
      return;
    }

    if (Math.abs(videoEl.currentTime - mapped.clampedVideoTime) > 0.04) {
      isApplyingExternalSeek = true;
      videoEl.currentTime = mapped.clampedVideoTime;
      currentVideoTime = mapped.clampedVideoTime;
      setTimeout(() => {
        isApplyingExternalSeek = false;
      }, 40);
    }
  });

  // Apply playbackRate & muted state cleanly
  $effect(() => {
    if (videoEl) {
      videoEl.playbackRate = playbackRate;
      videoEl.muted = isMuted;
    }
  });

  function startSyncLoop() {
    stopSyncLoop();
    const tick = () => {
      if (!videoEl || videoEl.paused || videoEl.ended) {
        rafId = 0;
        return;
      }
      currentVideoTime = videoEl.currentTime;
      const eegT = videoToEegTime(currentVideoTime, offsetSec, eegDurationSec);
      lastReportedEegTime = eegT;
      outOfRange = null;
      onVideoTimeUpdate(eegT, true);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function stopSyncLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  onDestroy(() => {
    stopSyncLoop();
  });

  export function togglePlay() {
    if (!videoEl || loadError) return;
    if (videoEl.paused) {
      videoEl.play().catch((err) => {
        console.warn('Video play blocked:', err);
      });
    } else {
      videoEl.pause();
    }
  }

  export function pause() {
    if (videoEl && !videoEl.paused) {
      videoEl.pause();
    }
  }

  function stepFrames(deltaFrames: number) {
    if (!videoEl || loadError) return;
    if (!videoEl.paused) videoEl.pause();
    // Standard 30 fps frame step (~0.0333s)
    const next = Math.max(0, Math.min(videoDuration || Infinity, videoEl.currentTime + deltaFrames / 30));
    videoEl.currentTime = next;
    currentVideoTime = next;
    const eegT = videoToEegTime(next, offsetSec, eegDurationSec);
    lastReportedEegTime = eegT;
    onVideoTimeUpdate(eegT, false);
  }

  function handleLoadedMetadata() {
    if (!videoEl) return;
    loadError = null;
    videoDuration = Number.isFinite(videoEl.duration) ? videoEl.duration : 0;
    videoEl.muted = isMuted;
    videoEl.playbackRate = playbackRate;
    const mapped = eegToVideoTime(eegPlayheadSec, offsetSec, videoDuration);
    outOfRange = mapped.outOfRange;
    videoEl.currentTime = mapped.clampedVideoTime;
    currentVideoTime = mapped.clampedVideoTime;
  }

  function handleVideoError() {
    loadError =
      'Your browser could not decode this video format/codec. Please convert .mpg/.avi files to MP4 (H.264) or WebM using HandBrake.';
    isVideoPlaying = false;
    stopSyncLoop();
  }

  function handlePlay() {
    isVideoPlaying = true;
    onPlayStateChange(true);
    startSyncLoop();
  }

  function handlePauseOrEnded() {
    isVideoPlaying = false;
    onPlayStateChange(false);
    stopSyncLoop();
    if (videoEl) {
      currentVideoTime = videoEl.currentTime;
    }
  }

  function handleNativeSeeked() {
    if (!videoEl || isApplyingExternalSeek) return;
    currentVideoTime = videoEl.currentTime;
    const eegT = videoToEegTime(currentVideoTime, offsetSec, eegDurationSec);
    lastReportedEegTime = eegT;
    outOfRange = null;
    onVideoTimeUpdate(eegT, !videoEl.paused);
  }

  function handleAnchorHere() {
    if (!videoEl) return;
    const newOff = computeAnchorOffset(videoEl.currentTime, eegPlayheadSec);
    onOffsetChange(newOff);
    outOfRange = null;
  }

  function handleHeaderPointerDown(e: PointerEvent) {
    if (!isFloating) return;
    if ((e.target as HTMLElement).closest('button')) return;
    isDraggingPanel = true;
    dragOffsetX = e.clientX - floatX;
    dragOffsetY = e.clientY - floatY;
    window.addEventListener('pointermove', handlePanelPointerMove);
    window.addEventListener('pointerup', handlePanelPointerUp);
  }

  function handlePanelPointerMove(e: PointerEvent) {
    if (!isDraggingPanel) return;
    floatX = Math.max(8, Math.min(window.innerWidth - 360, e.clientX - dragOffsetX));
    floatY = Math.max(48, Math.min(window.innerHeight - 240, e.clientY - dragOffsetY));
  }

  function handlePanelPointerUp() {
    isDraggingPanel = false;
    window.removeEventListener('pointermove', handlePanelPointerMove);
    window.removeEventListener('pointerup', handlePanelPointerUp);
  }
</script>

<section
  class="video-sync-panel {isFloating ? 'floating' : 'docked'}"
  style={isFloating ? `left: ${floatX}px; top: ${floatY}px;` : ''}
  aria-label="Synchronized Video Player"
>
  <!-- Panel Header (draggable when floating) -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="video-header {isFloating ? 'draggable' : ''}"
    onpointerdown={handleHeaderPointerDown}
  >
    <div class="header-title-group">
      <span class="video-icon">🎬</span>
      <span class="video-name" title={videoFileName}>{videoFileName}</span>
    </div>
    <div class="header-actions">
      <button
        class="hdr-btn"
        onclick={onToggleFloating}
        title={isFloating ? 'Dock video panel beside traces' : 'Pop out as floating window (PiP)'}
      >
        {isFloating ? '⬓ Dock' : '❐ Float'}
      </button>
      <button
        class="hdr-btn close"
        onclick={onClose}
        title="Close Video Player"
        aria-label="Close Video Player"
      >
        ✕
      </button>
    </div>
  </div>

  <!-- Video Display Stage -->
  <div class="video-stage">
    {#if loadError}
      <div class="video-error-box">
        <div class="error-icon">⚠️</div>
        <p>{loadError}</p>
        <a
          href="https://handbrake.fr/downloads.php"
          target="_blank"
          rel="noopener noreferrer"
          class="handbrake-link"
        >
          Download HandBrake (Free Converter) ↗
        </a>
      </div>
    {:else}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        bind:this={videoEl}
        src={videoUrl}
        class="video-element"
        playsinline
        preload="metadata"
        onloadedmetadata={handleLoadedMetadata}
        onerror={handleVideoError}
        onplay={handlePlay}
        onpause={handlePauseOrEnded}
        onended={handlePauseOrEnded}
        onseeked={handleNativeSeeked}
      ></video>

      {#if outOfRange}
        <div class="out-of-range-badge">
          {outOfRange === 'before'
            ? '⏮ EEG time is before video start (adjust Offset)'
            : '⏭ EEG time is past video end'}
        </div>
      {/if}
    {/if}
  </div>

  <!-- Transport & Speed Controls -->
  <div class="video-controls">
    <div class="transport-row">
      <button
        class="ctrl-btn primary"
        onclick={togglePlay}
        disabled={Boolean(loadError)}
        title="Play / Pause Video & EEG (Space)"
      >
        {isVideoPlaying ? '⏸ Pause' : '▶ Play'}
      </button>
      <button
        class="ctrl-btn"
        onclick={() => stepFrames(-1)}
        disabled={Boolean(loadError)}
        title="Step backward 1 frame"
      >
        ⏮ -1f
      </button>
      <button
        class="ctrl-btn"
        onclick={() => stepFrames(1)}
        disabled={Boolean(loadError)}
        title="Step forward 1 frame"
      >
        +1f ⏭
      </button>

      <select
        class="speed-select"
        bind:value={playbackRate}
        title="Video playback speed"
      >
        {#each SPEED_OPTIONS as spd}
          <option value={spd}>{spd}×</option>
        {/each}
      </select>

      <button
        class="ctrl-btn icon-only"
        onclick={() => (isMuted = !isMuted)}
        title={isMuted ? 'Unmute audio' : 'Mute audio'}
      >
        {isMuted ? '🔇' : '🔊'}
      </button>
    </div>

    <!-- Synchronized Clocks -->
    <div class="clocks-row">
      <span class="clock-pill" title="Current EEG playhead timestamp">
        EEG: <strong>{formatVideoClock(eegPlayheadSec)}</strong>
      </span>
      <span class="clock-pill" title="Current Video timestamp">
        VID: <strong>{formatVideoClock(currentVideoTime)}</strong>
      </span>
    </div>

    <!-- Clock Sync Offset Bar -->
    <div class="sync-row">
      <label class="offset-label" title="videoTime = eegTime + offsetSec">
        <span>Offset (s):</span>
        <input
          type="number"
          class="offset-input"
          step="0.1"
          value={offsetSec}
          onchange={(e) => {
            const v = parseFloat((e.target as HTMLInputElement).value);
            if (Number.isFinite(v)) onOffsetChange(v);
          }}
        />
      </label>
      <button
        class="ctrl-btn anchor-btn"
        onclick={handleAnchorHere}
        disabled={Boolean(loadError)}
        title="Set Offset so this exact video frame matches the current EEG playhead"
      >
        ⚓ Anchor Here
      </button>
      {#if offsetSec !== 0}
        <button
          class="ctrl-btn"
          onclick={() => onOffsetChange(0)}
          title="Reset sync offset to 0 s"
        >
          0s
        </button>
      {/if}
    </div>
  </div>
</section>

<style>
  .video-sync-panel {
    display: flex;
    flex-direction: column;
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    overflow: hidden;
    user-select: none;
  }

  .video-sync-panel.docked {
    width: 360px;
    min-width: 280px;
    max-width: 44vw;
    height: 100%;
    border-top: none;
    border-bottom: none;
    border-right: none;
    flex-shrink: 0;
    z-index: 15;
  }

  .video-sync-panel.floating {
    position: fixed;
    width: 400px;
    max-width: 90vw;
    border-radius: 8px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    z-index: 600;
  }

  .video-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    background: var(--bg-tertiary);
    border-bottom: 1px solid var(--border-color);
    gap: 8px;
    flex-shrink: 0;
  }

  .video-header.draggable {
    cursor: grab;
  }

  .video-header.draggable:active {
    cursor: grabbing;
  }

  .header-title-group {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .video-icon {
    font-size: 13px;
    flex-shrink: 0;
  }

  .video-name {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .hdr-btn {
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    color: var(--text-secondary);
    border-radius: 4px;
    padding: 2px 6px;
    font-size: 11px;
    cursor: pointer;
  }

  .hdr-btn:hover {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .hdr-btn.close:hover {
    color: #f87171;
    border-color: rgba(248, 113, 113, 0.4);
  }

  .video-stage {
    position: relative;
    background: #000;
    display: flex;
    align-items: center;
    justify-content: center;
    flex: 1;
    min-height: 180px;
    overflow: hidden;
  }

  .video-element {
    width: 100%;
    height: 100%;
    max-height: 55vh;
    object-fit: contain;
    display: block;
  }

  .out-of-range-badge {
    position: absolute;
    bottom: 8px;
    left: 8px;
    right: 8px;
    padding: 4px 8px;
    border-radius: 5px;
    background: rgba(245, 158, 11, 0.9);
    color: #111827;
    font-size: 11px;
    font-weight: 600;
    text-align: center;
  }

  .video-error-box {
    padding: 16px;
    text-align: center;
    color: #fca5a5;
    font-size: 12px;
    line-height: 1.45;
  }

  .error-icon {
    font-size: 24px;
    margin-bottom: 6px;
  }

  .handbrake-link {
    display: inline-block;
    margin-top: 8px;
    padding: 5px 10px;
    border-radius: 5px;
    background: rgba(59, 130, 246, 0.2);
    border: 1px solid rgba(59, 130, 246, 0.45);
    color: #93c5fd;
    text-decoration: none;
    font-weight: 600;
  }

  .handbrake-link:hover {
    background: rgba(59, 130, 246, 0.35);
  }

  .video-controls {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    background: var(--bg-secondary);
    border-top: 1px solid var(--border-color);
    flex-shrink: 0;
  }

  .transport-row,
  .clocks-row,
  .sync-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .ctrl-btn {
    padding: 4px 8px;
    border-radius: 5px;
    border: 1px solid var(--border-color);
    background: var(--bg-tertiary);
    color: var(--text-primary);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .ctrl-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    border-color: var(--accent-color);
  }

  .ctrl-btn.primary {
    background: var(--accent-color, #2563eb);
    border-color: var(--accent-color, #2563eb);
    color: #fff;
  }

  .ctrl-btn.icon-only {
    margin-left: auto;
  }

  .ctrl-btn.anchor-btn {
    background: rgba(16, 185, 129, 0.15);
    border-color: rgba(16, 185, 129, 0.45);
    color: #34d399;
  }

  .ctrl-btn.anchor-btn:hover:not(:disabled) {
    background: rgba(16, 185, 129, 0.28);
  }

  .ctrl-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  .speed-select {
    background: var(--bg-tertiary);
    border: 1px solid var(--border-color);
    border-radius: 5px;
    color: var(--text-primary);
    font-size: 11px;
    padding: 3px 5px;
  }

  .clocks-row {
    justify-content: space-between;
  }

  .clock-pill {
    font-size: 11px;
    color: var(--text-secondary);
    font-family: monospace;
    background: var(--bg-tertiary);
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid var(--border-color);
  }

  .clock-pill strong {
    color: var(--text-primary);
  }

  .offset-label {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    color: var(--text-secondary);
  }

  .offset-input {
    width: 72px;
    background: var(--bg-tertiary);
    border: 1px solid var(--border-color);
    border-radius: 4px;
    padding: 3px 5px;
    font-size: 11px;
    font-family: monospace;
    color: var(--text-primary);
  }
</style>
