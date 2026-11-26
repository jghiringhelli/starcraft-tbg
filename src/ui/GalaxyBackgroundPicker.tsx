// Right-rail control for the galaxy map's background (see galaxyBackground.ts doc comment) —
// lets the player switch between the bundled default starfield and their own custom image (e.g.
// a ComfyUI generation) at any time during setup or play.
import { useRef } from 'react';
import { getGalaxyBackground, setGalaxyBackground, useGalaxyBackground } from './galaxyBackground';

export default function GalaxyBackgroundPicker() {
  const current = useGalaxyBackground();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const onPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setGalaxyBackground(URL.createObjectURL(file));
  };

  return (
    <div className="galaxy-background-picker">
      <p className="hint">Galaxy map background — your own image (e.g. a ComfyUI render) stays in this browser tab only.</p>
      <div className="galaxy-background-picker__row">
        <button className={!current ? 'primary' : 'ghost'} onClick={() => setGalaxyBackground(null)}>✨ Starfield (default)</button>
        <button className={current ? 'primary' : 'ghost'} onClick={() => fileRef.current?.click()}>🖼️ Custom image…</button>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onPick} />
      </div>
      {current && <img className="galaxy-background-picker__preview" src={getGalaxyBackground() ?? undefined} alt="Custom galaxy background preview" />}
    </div>
  );
}
