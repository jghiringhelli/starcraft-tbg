// Links to the game's public, non-copyrighted reference material — the same
// "reach for the real rules" affordance meq's RefTabs gives players, but
// since StarCraft: The Board Game's rulebook/cards are FFG/Blizzard IP we
// never host them ourselves; we only link out to official/public pages.
const LINKS = [
  { href: 'https://boardgamegeek.com/boardgame/22827/starcraft-board-game', label: 'BGG — StarCraft: The Board Game' },
  { href: 'https://boardgamegeek.com/boardgameexpansion/33609/starcraft-board-game-brood-war', label: 'BGG — Brood War expansion' },
  { href: 'https://www.fantasyflightgames.com/ffg_content/StarCraft/scbw_faq.pdf', label: 'Official FAQ & Errata (FFG PDF)' },
  { href: 'https://boardgamegeek.com/filepage/34287/official-faq-and-errata-pdf', label: 'FAQ & Errata (BGG mirror)' },
];

export default function ReferenceLinks() {
  return (
    <ul className="reference-links">
      {LINKS.map((l) => (
        <li key={l.href}>
          <a href={l.href} target="_blank" rel="noreferrer noopener">{l.label}</a>
        </li>
      ))}
    </ul>
  );
}
