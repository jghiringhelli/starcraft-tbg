// Human-readable names for engine ids in decision prompts and labels: "pridewater:1" becomes
// "Pridewater · area 2 (2 minerals)" and a bare planet id becomes the planet's printed name.
import type { FactionId, GameState } from '../engine/types';
import { orderTokensLeft } from '../engine/game';

export type Fmt = (text: string | undefined) => string;

export function makeFmt(game: Pick<GameState, 'planets'> | undefined): Fmt {
  if (!game) return (t) => t ?? '';
  const planets = Object.values(game.planets);
  const byLength = planets.map((p) => p.id).sort((a, b) => b.length - a.length);
  const bare = byLength.length
    ? new RegExp(`(?<![\\w:-])(${byLength.map((id) => id.replace(/[-]/g, '\\-')).join('|')})(?![\\w:-])`, 'g')
    : null;
  const area = /(?<![\w-])([a-z][a-z0-9-]*):(\d+)(?!\w)/g;
  return (text) => {
    if (!text) return '';
    let out = text.replace(area, (m, pid: string, slot: string) => {
      const p = game.planets[pid];
      const a = p?.areas[`${pid}:${slot}`];
      if (!p || !a) return m;
      const what = a.yields === 'none' ? '' : a.yields === 'conquest' ? ` (${a.amount} conquest)` : ` (${a.amount} ${a.yields})`;
      return `${p.name} · area ${Number(slot) + 1}${what}`;
    });
    if (bare) out = out.replace(bare, (m) => game.planets[m]?.name ?? m);
    // Labels that already named the planet before the area ("Torus torus:1") read it twice now.
    for (const p of planets) out = out.split(`${p.name} ${p.name} · `).join(`${p.name} · `).split(`${p.name}: ${p.name} · `).join(`${p.name} · `);
    return out;
  };
}

// Order tokens left per kind (2 standard + 1 special each; Defend in Brood War): "M 2+1★ · B 1+1★ · R 2+0★".
export function orderTokensSummary(game: GameState, seat: FactionId): string {
  const kinds: [string, 'mobilize' | 'build' | 'research'][] = [['M', 'mobilize'], ['B', 'build'], ['R', 'research']];
  const parts = kinds.map(([k, kind]) => `${k} ${orderTokensLeft(game, seat, kind, false)}+${orderTokensLeft(game, seat, kind, true)}★`);
  if (game.mode === 'base+bw') parts.push(`D ${game.factions[seat]!.orders.defendUsed ? 0 : 1}`);
  return parts.join(' · ');
}
