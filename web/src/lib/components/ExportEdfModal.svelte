<script lang="ts">
  import type { EdfHeaderInfo, ExportEdfChannelSpec } from '../engine/types.js';
  import type { Montage } from '../montage/types.js';
  import type { ViewerAnnotation } from '../annotations/types.js';

  interface Props {
    isOpen: boolean;
    header: EdfHeaderInfo | null;
    fileName: string;
    montage: Montage;
    tStart: number;
    tEnd: number;
    duration: number;
    annotations: ViewerAnnotation[];
    isExporting: boolean;
    errorMessage?: string | null;
    onExport: (params: {
      t0: number;
      t1: number;
      channels: ExportEdfChannelSpec[];
      includeAnnotations: boolean;
      outputFileName: string;
    }) => void;
    onClose: () => void;
  }

  let {
    isOpen,
    header,
    fileName,
    montage,
    tStart,
    tEnd,
    duration,
    annotations,
    isExporting,
    errorMessage = null,
    onExport,
    onClose,
  }: Props = $props();

  let startSec = $state(0);
  let endSec = $state(10);
  let channelMode = $state<'visible' | 'all'>('visible');
  let applyActiveFilters = $state(false);
  let includeAnnotations = $state(true);
  let localError = $state<string | null>(null);

  // Initialize range whenever modal opens
  $effect(() => {
    if (isOpen) {
      startSec = Math.max(0, Number(tStart.toFixed(2)));
      endSec = Math.min(duration, Math.max(startSec + 1, Number(tEnd.toFixed(2))));
      localError = null;
    }
  });

  const selectedChannels = $derived.by((): ExportEdfChannelSpec[] => {
    if (!header) return [];
    if (channelMode === 'visible') {
      const vis = montage.channels.filter((c) => c.visible);
      if (vis.length > 0) {
        return vis.map((c) => ({
          label: c.label,
          unit: c.unit,
          a: c.signalIndexA,
          b: c.signalIndexB,
          filter: applyActiveFilters ? c.filter : undefined,
        }));
      }
    }
    return header.data_signals.map((sigIdx) => {
      const sig = header.signals[sigIdx];
      return {
        label: sig.label,
        unit: sig.phys_dim || 'uV',
        a: sigIdx,
      };
    });
  });

  const clipDuration = $derived(Math.max(0, endSec - startSec));

  const annotationsInRange = $derived(
    annotations.filter((a) => a.onset >= startSec && a.onset <= endSec)
  );

  const estimatedBytes = $derived.by(() => {
    if (!header || selectedChannels.length === 0 || clipDuration <= 0) return 0;
    const numRecords = Math.ceil(clipDuration);
    const totalSamplesPerSec = selectedChannels.reduce((acc, ch) => {
      const sig = header.signals[ch.a];
      return acc + (sig ? Math.round(sig.sample_rate) : 1000);
    }, 0);
    const annotBytesPerRec = includeAnnotations ? 160 : 0;
    const headerBytes = 256 + (selectedChannels.length + (includeAnnotations ? 1 : 0)) * 256;
    return headerBytes + numRecords * (totalSamplesPerSec * 2 + annotBytesPerRec);
  });

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatClock(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(h)}:${pad(m)}:${pad(rem)}`;
  }

  function handlePresetCurrentView() {
    startSec = Math.max(0, Number(tStart.toFixed(2)));
    endSec = Math.min(duration, Number(tEnd.toFixed(2)));
  }

  function handlePresetAroundView(padSec: number) {
    const mid = (tStart + tEnd) / 2;
    startSec = Math.max(0, Number((mid - padSec).toFixed(2)));
    endSec = Math.min(duration, Number((mid + padSec).toFixed(2)));
  }

  function handlePresetFull() {
    startSec = 0;
    endSec = Number(duration.toFixed(2));
  }

  function handleSubmit() {
    localError = null;
    const t0 = Math.max(0, Math.min(duration, Number(startSec)));
    const t1 = Math.max(0, Math.min(duration, Number(endSec)));
    if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) {
      localError = 'End time must be strictly greater than start time.';
      return;
    }
    if (selectedChannels.length === 0) {
      localError = 'At least one channel must be selected.';
      return;
    }
    if (estimatedBytes > 300 * 1024 * 1024) {
      if (
        !confirm(
          `The exported EDF+ file will be ~${formatBytes(estimatedBytes)}, which may be slow in the browser. Continue?`
        )
      ) {
        return;
      }
    }

    const cleanBase = (fileName || 'recording')
      .replace(/\s*\(\+\d+\s+files?\)\s*$/i, '')
      .replace(/\.[^/.]+$/, '')
      .trim();
    const outName = `${cleanBase || 'recording'}_${Math.floor(t0)}s-${Math.ceil(t1)}s.edf`;

    onExport({
      t0,
      t1,
      channels: selectedChannels,
      includeAnnotations,
      outputFileName: outName,
    });
  }
</script>

{#if isOpen && header}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="modal-backdrop" onclick={() => !isExporting && onClose()}>
    <div class="modal-card" onclick={(e) => e.stopPropagation()}>
      <div class="modal-header">
        <h3>✂ Export Clip as EDF+</h3>
        <button
          class="close-btn"
          onclick={onClose}
          disabled={isExporting}
          aria-label="Close"
        >
          ✕
        </button>
      </div>

      <div class="modal-body">
        <p class="intro-text">
          Export any time range from <strong>.edf</strong>, <strong>.adicht</strong>,
          <strong>.ncs</strong>, or <strong>.lay/.dat</strong> as a standard <strong>EDF+C</strong>
          file with embedded comments/annotations (timestamps shifted to clip start).
        </p>

        <!-- Quick Range Presets -->
        <div class="preset-row">
          <button class="preset-btn" onclick={handlePresetCurrentView} disabled={isExporting}>
            Current View ({formatClock(tStart)}–{formatClock(tEnd)})
          </button>
          <button class="preset-btn" onclick={() => handlePresetAroundView(30)} disabled={isExporting}>
            ±30 s around view
          </button>
          <button class="preset-btn" onclick={() => handlePresetAroundView(150)} disabled={isExporting}>
            ±2.5 min
          </button>
          <button class="preset-btn" onclick={handlePresetFull} disabled={isExporting}>
            Full ({formatClock(duration)})
          </button>
        </div>

        <!-- Time Range Inputs -->
        <div class="field-grid">
          <label class="field-label">
            <span>Start Time (s) <span class="clock-hint">({formatClock(startSec)})</span></span>
            <input
              type="number"
              class="num-input"
              min="0"
              max={duration}
              step="0.5"
              bind:value={startSec}
              disabled={isExporting}
            />
          </label>
          <label class="field-label">
            <span>End Time (s) <span class="clock-hint">({formatClock(endSec)})</span></span>
            <input
              type="number"
              class="num-input"
              min="0"
              max={duration}
              step="0.5"
              bind:value={endSec}
              disabled={isExporting}
            />
          </label>
        </div>

        <!-- Channel Selection -->
        <div class="option-group">
          <div class="group-title">Channels to Export</div>
          <label class="radio-row">
            <input
              type="radio"
              name="chMode"
              value="visible"
              bind:group={channelMode}
              disabled={isExporting}
            />
            <span>
              Visible montage channels ({montage.channels.filter((c) => c.visible).length} ch,
              including bipolar derivations)
            </span>
          </label>
          <label class="radio-row">
            <input
              type="radio"
              name="chMode"
              value="all"
              bind:group={channelMode}
              disabled={isExporting}
            />
            <span>All raw recording channels ({header.data_signals.length} ch)</span>
          </label>
        </div>

        <!-- Checkboxes -->
        <div class="option-group">
          <label class="check-row">
            <input
              type="checkbox"
              bind:checked={includeAnnotations}
              disabled={isExporting}
            />
            <span>
              Embed comments &amp; annotations in EDF+ TAL channel
              (<strong>{annotationsInRange.length}</strong> in selected range)
            </span>
          </label>
          {#if channelMode === 'visible'}
            <label class="check-row">
              <input
                type="checkbox"
                bind:checked={applyActiveFilters}
                disabled={isExporting}
              />
              <span>Bake active digital filters into exported waveforms (default: raw unfiltered)</span>
            </label>
          {/if}
        </div>

        <!-- Summary Box -->
        <div class="summary-box">
          <span>Duration: <strong>{clipDuration.toFixed(1)} s</strong></span>
          <span>·</span>
          <span>Channels: <strong>{selectedChannels.length}</strong></span>
          <span>·</span>
          <span>Est. size: <strong>{formatBytes(estimatedBytes)}</strong></span>
        </div>

        {#if localError || errorMessage}
          <div class="error-box">{localError || errorMessage}</div>
        {/if}
      </div>

      <div class="modal-footer">
        <button class="btn secondary" onclick={onClose} disabled={isExporting}>Cancel</button>
        <button class="btn primary" onclick={handleSubmit} disabled={isExporting}>
          {#if isExporting}
            ⏳ Encoding EDF+…
          {:else}
            ⬇ Export EDF+ File
          {/if}
        </button>
      </div>
    </div>
  </div>
{/if}

<style>
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.6);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
  }

  .modal-card {
    background: var(--bg-secondary);
    border: 1px solid var(--border-color);
    border-radius: 8px;
    width: 480px;
    max-width: 92vw;
    box-shadow: 0 10px 25px rgba(0, 0, 0, 0.4);
    overflow: hidden;
  }

  .modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-color);
  }

  .modal-header h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    color: var(--text-primary);
  }

  .close-btn {
    background: transparent;
    border: none;
    color: var(--text-muted);
    font-size: 16px;
    cursor: pointer;
    padding: 4px;
    line-height: 1;
    border-radius: 4px;
  }

  .close-btn:hover:not(:disabled) {
    color: var(--text-primary);
    background: var(--bg-hover);
  }

  .modal-body {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .intro-text {
    margin: 0;
    font-size: 12px;
    color: var(--text-secondary);
    line-height: 1.45;
  }

  .preset-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .preset-btn {
    padding: 4px 8px;
    font-size: 11px;
    background: var(--bg-tertiary);
    border: 1px solid var(--border-color);
    border-radius: 5px;
    color: var(--text-primary);
    cursor: pointer;
  }

  .preset-btn:hover:not(:disabled) {
    border-color: var(--accent-color);
    background: var(--bg-hover);
  }

  .field-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }

  .field-label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--text-secondary);
  }

  .clock-hint {
    font-family: monospace;
    font-size: 11px;
    color: var(--text-muted);
  }

  .num-input {
    background: var(--bg-tertiary);
    border: 1px solid var(--border-color);
    border-radius: 6px;
    padding: 6px 8px;
    font-size: 13px;
    color: var(--text-primary);
    font-family: monospace;
  }

  .num-input:focus {
    outline: none;
    border-color: var(--accent-color);
  }

  .option-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    background: var(--bg-tertiary);
    border: 1px solid var(--border-color);
    border-radius: 6px;
  }

  .group-title {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.4px;
  }

  .radio-row,
  .check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--text-primary);
    cursor: pointer;
  }

  .summary-box {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 8px 10px;
    background: rgba(59, 130, 246, 0.1);
    border: 1px solid rgba(59, 130, 246, 0.3);
    border-radius: 6px;
    font-size: 12px;
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }

  .error-box {
    padding: 8px 10px;
    background: rgba(239, 68, 68, 0.15);
    border: 1px solid rgba(239, 68, 68, 0.4);
    border-radius: 6px;
    color: #f87171;
    font-size: 12px;
  }

  .modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 16px;
    border-top: 1px solid var(--border-color);
    background: var(--bg-tertiary);
  }

  .btn {
    padding: 6px 14px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    border: 1px solid transparent;
  }

  .btn.secondary {
    background: var(--bg-secondary);
    border-color: var(--border-color);
    color: var(--text-primary);
  }

  .btn.primary {
    background: var(--accent-color, #2563eb);
    color: #ffffff;
  }

  .btn:disabled {
    opacity: 0.6;
    cursor: not-allowed;
  }
</style>
