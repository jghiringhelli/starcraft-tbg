import type { ReactNode } from 'react';

/**
 * A section that defaults to a minimal icon+label "chip" (with a live one-line
 * summary as its hover tooltip) and expands to its full content on click. Lets
 * the top HUD and side rail stay out of the way — the player only opens what
 * they need to check right now — while the board gets the rest of the screen.
 * Open/closed state is owned by the parent (via `open`/`onToggle`) so a single
 * "collapse/expand all" action can coexist with per-section overrides.
 * (Pattern ported from games/meq's src/play/Collapsible.tsx.)
 */
export default function Collapsible({
  id, icon, label, summary, open, onToggle, children, dir = 'row',
}: {
  id: string;
  icon: string;
  label: string;
  /** Short live status shown in the chip's hover tooltip while collapsed. */
  summary?: string;
  open: boolean;
  onToggle: (id: string) => void;
  children: ReactNode;
  /** 'row' for the horizontal top bar, 'col' for the vertical side rail. */
  dir?: 'row' | 'col';
}) {
  if (!open) {
    return (
      <button
        className={`rail-chip rail-chip--${dir}`}
        title={`${label}${summary ? ` — ${summary}` : ''}\n(click to expand)`}
        onClick={() => onToggle(id)}
      >
        <span className="rail-chip-icon">{icon}</span>
        <span className="rail-chip-label">{label}</span>
        {summary && <span className="rail-chip-summary">{summary}</span>}
      </button>
    );
  }
  return (
    <div className={`rail-open rail-open--${dir}`}>
      <div className="rail-open-head">
        <span className="rail-open-title">{icon} {label}</span>
        <button className="rail-open-collapse" title="Collapse" onClick={() => onToggle(id)}>−</button>
      </div>
      {children}
    </div>
  );
}
