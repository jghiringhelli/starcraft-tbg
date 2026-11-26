// Accessibility toggle: allows players to switch between standard and colorblind-friendly color schemes.
// Currently just renders a toggle button; actual scheme switching is done via CSS custom properties
// and a 'data-colorblind' attribute on the root element.
import { useEffect, useState } from 'react';

const STORAGE_KEY = 'sc-tbg-colorblind-mode';

export function useColorBlindMode() {
  const [enabled, setEnabled] = useState(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : false;
  });

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(enabled));
    document.documentElement.setAttribute('data-colorblind', enabled ? 'true' : 'false');
  }, [enabled]);

  return [enabled, setEnabled] as const;
}

interface Props {
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
}

export default function ColorBlindToggle({ enabled, onToggle }: Props) {
  return (
    <label className="accessibility-toggle" title="Enable colorblind-friendly palette">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(e) => onToggle(e.target.checked)}
        aria-label="Colorblind-friendly palette"
      />
      <span className="accessibility-toggle__label">🎨 Colorblind mode</span>
    </label>
  );
}
