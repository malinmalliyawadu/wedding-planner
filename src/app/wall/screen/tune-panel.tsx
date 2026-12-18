"use client";

import { useState, type ReactNode, type RefObject } from "react";
import { Slider } from "@/components/slider";
import { DEFAULT_TUNING, type DemoMix, type Tuning } from "./handover-tuning";

/**
 * The handover on sliders, over the screen, for `/wall/screen?tune`:
 * a demo mix to watch it on, the numbers to move, a live reading of the
 * crossfader and the presence, and the values to copy out once they look
 * right. A tool for setting the screen up, never something the room sees.
 */
export function TunePanel({
  tuning,
  onTuning,
  demo,
  onDemo,
  running,
  onRun,
  readoutRef,
}: {
  tuning: Tuning;
  onTuning: (next: Tuning) => void;
  demo: DemoMix;
  onDemo: (next: DemoMix) => void;
  running: boolean;
  onRun: () => void;
  readoutRef: RefObject<HTMLParagraphElement | null>;
}) {
  const [open, setOpen] = useState(true);
  const [copied, setCopied] = useState(false);
  const set = (patch: Partial<Tuning>) => onTuning({ ...tuning, ...patch });

  if (!open) {
    return (
      <button type="button" className="dj-tune-open" onClick={() => setOpen(true)} onDoubleClick={stop}>
        Tune
      </button>
    );
  }

  const copy = async () => {
    await navigator.clipboard.writeText(JSON.stringify(tuning, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <aside className="dj-tune" aria-label="Handover tuning" onDoubleClick={stop}>
      <header className="dj-tune-head">
        <h2>Handover</h2>
        <button type="button" className="dj-tune-link" onClick={() => setOpen(false)}>
          Hide
        </button>
      </header>

      <div className="dj-tune-run">
        <button type="button" className="dj-tune-primary" disabled={running} onClick={onRun}>
          {running ? "Mixing…" : "Run a mix"}
        </button>
        <label className="dj-tune-check">
          <input
            type="checkbox"
            checked={demo.fader}
            disabled={running}
            onChange={(e) => onDemo({ ...demo, fader: e.target.checked })}
          />
          Crossfader moves
        </label>
      </div>
      <p ref={readoutRef} className="dj-tune-readout figures" aria-live="off" />
      <p className="dj-tune-note">Bands are crossfader positions either side of the handover at 0.50.</p>

      <Row label="Mix length" value={`${demo.mixS} s`}>
        <Slider tone="brass" size="sm" label="Mix length" min={4} max={40} value={demo.mixS} onChange={(mixS) => onDemo({ ...demo, mixS })} />
      </Row>
      <Row label="Fade band" value={band(tuning.full)}>
        <Slider
          tone="brass"
          size="sm"
          label="Fade band"
          min={1}
          max={45}
          value={Math.round(tuning.full * 100)}
          onChange={(v) => set({ full: v / 100, gone: Math.min(tuning.gone, v / 100 - 0.01) })}
        />
      </Row>
      <Row label="Empty band" value={band(tuning.gone)}>
        <Slider
          tone="brass"
          size="sm"
          label="Empty band"
          min={0}
          max={44}
          value={Math.round(tuning.gone * 100)}
          onChange={(v) => set({ gone: v / 100, full: Math.max(tuning.full, v / 100 + 0.01) })}
        />
      </Row>
      <Row label="Fade smoothing" value={`${tuning.followTauMs} ms · ${settle(tuning.followTauMs)}`}>
        <Slider tone="brass" size="sm" label="Fade smoothing" min={30} max={1000} value={tuning.followTauMs} onChange={(followTauMs) => set({ followTauMs })} />
      </Row>
      <Row label="Fade-out, no crossfader" value={`${tuning.leaveTauMs} ms · ${settle(tuning.leaveTauMs * 1.3)}`}>
        <Slider tone="brass" size="sm" label="Fade-out with no crossfader" min={20} max={600} value={tuning.leaveTauMs} onChange={(leaveTauMs) => set({ leaveTauMs })} />
      </Row>
      <Row label="Rest on the album" value={`${(tuning.albumRestMs / 1000).toFixed(1)} s`}>
        <Slider tone="brass" size="sm" label="Rest on the album" min={0} max={50} value={Math.round(tuning.albumRestMs / 100)} onChange={(v) => set({ albumRestMs: v * 100 })} />
      </Row>
      <Row label="Leaving grows to" value={`${Math.round(tuning.leaveScale * 100)}%`}>
        <Slider tone="brass" size="sm" label="Leaving grows to" min={100} max={120} value={Math.round(tuning.leaveScale * 100)} onChange={(v) => set({ leaveScale: v / 100 })} />
      </Row>
      <Row label="Arriving grows from" value={`${Math.round(tuning.arriveScale * 100)}%`}>
        <Slider tone="brass" size="sm" label="Arriving grows from" min={80} max={100} value={Math.round(tuning.arriveScale * 100)} onChange={(v) => set({ arriveScale: v / 100 })} />
      </Row>

      <footer className="dj-tune-foot">
        <button type="button" className="dj-tune-link" onClick={() => onTuning(DEFAULT_TUNING)}>
          Reset
        </button>
        <button type="button" className="dj-tune-link" onClick={() => void copy()}>
          {copied ? "Copied" : "Copy values"}
        </button>
      </footer>
    </aside>
  );
}

function Row({ label, value, children }: { label: string; value: string; children: ReactNode }) {
  return (
    <div className="dj-tune-row">
      <div className="dj-tune-row-head">
        <span>{label}</span>
        <span className="figures">{value}</span>
      </div>
      {children}
    </div>
  );
}

/** A distance from halfway, as the two crossfader positions it spans. */
function band(distance: number): string {
  return `${(0.5 - distance).toFixed(2)}–${(0.5 + distance).toFixed(2)}`;
}

/** About how long an exponential approach takes to look finished: three time constants. */
function settle(tauMs: number): string {
  return `~${((tauMs * 3) / 1000).toFixed(1)} s`;
}

/** A double-click on the panel is not the screen's "full screen". */
function stop(event: { stopPropagation: () => void }) {
  event.stopPropagation();
}
