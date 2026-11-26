// Community bug reports: downloads the exact game state (attach it to the issue — with the seed and
// mode it reproduces the situation) and opens a prefilled GitHub issue.
import type { GameState } from '../engine/types';

export const ISSUES_URL = 'https://github.com/jghiringhelli/starcraft-tbg/issues/new';

export default function BugReportButton({ game, role }: { game: GameState; role: string }) {
  const report = () => {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = `sctbg-${game.mode}-r${game.round}-${game.phase}-${stamp}.json`;
    const payload = { app: 'starcraft-tbg', role, userAgent: navigator.userAgent, state: game };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = file; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    const body = [
      '**What happened?**', '', '', '**What should have happened (rule + page if you know it)?**', '', '',
      `**Mode:** ${game.mode} · **Round:** ${game.round} · **Phase:** ${game.phase} · **Online role:** ${role}`, '',
      `Please attach the downloaded \`${file}\` (drag it into this box).`,
    ].join('\n');
    window.open(`${ISSUES_URL}?labels=bug&title=${encodeURIComponent(`[${game.mode}] `)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
  };
  return (
    <button type="button" className="ghost bug-report-btn" title="Download this game's state and open a prefilled bug report" onClick={report}>
      🐞 Report a bug
    </button>
  );
}
