// Top-of-screen "☰" game menu: lets the player step away from an in-progress game without
// losing it (solo games autosave to localStorage — see persistence.ts — so "Main menu" just
// hides the play screen; the autosaved game is still there to resume from the launcher's
// "Resume saved game" button), or deliberately discard it via "Delete game" (with a confirm,
// since that's destructive and can't be undone).
import { useEffect, useRef, useState } from 'react';

interface Props {
  onBackToMenu: () => void;
  onDeleteGame: () => void;
  /** Online games aren't saved locally (see persistence.ts doc comment) — label copy differs. */
  isOnline: boolean;
}

export default function GameMenu({ onBackToMenu, onDeleteGame, isOnline }: Props) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  return (
    <div className="game-menu" ref={rootRef}>
      <button className="ghost game-menu__trigger" onClick={() => setOpen((o) => !o)} title="Game menu">☰ Menu</button>
      {open && (
        <div className="game-menu__panel panel">
          <button className="ghost" onClick={() => { setOpen(false); }}>▶ Continue playing</button>
          <button
            className="ghost"
            onClick={() => { setOpen(false); onBackToMenu(); }}
          >
            🏠 {isOnline ? 'Leave to main menu' : 'Main menu (keep game saved)'}
          </button>
          <button
            className="ghost game-menu__danger"
            onClick={() => {
              setOpen(false);
              if (window.confirm('Delete this game? This cannot be undone.')) onDeleteGame();
            }}
          >
            🗑️ Delete game
          </button>
        </div>
      )}
    </div>
  );
}
