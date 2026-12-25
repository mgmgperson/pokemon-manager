interface BadgeLook {
  color: string;
  label: string;
  name: string;
}

/** How far a championship badge says its trainer got, by the end of its code; best first. */
const PLACEMENTS: Record<string, BadgeLook> = {
  winner: { color: '#fbbf24', label: '🏆', name: 'Winner' },
  finalist: { color: '#e5e7eb', label: '2nd', name: 'Finalist' },
  top4: { color: '#f97316', label: 'SF', name: 'Semifinalist' },
  top8: { color: '#c084fc', label: 'QF', name: 'Quarterfinalist' },
  top16: { color: '#38bdf8', label: 'R16', name: 'Top 16' },
  top32: { color: '#4ade80', label: 'R32', name: 'Top 32' },
};
const GYM: BadgeLook = { color: '#fbbf24', label: '🏅', name: 'Gym badge' };
const OTHER: BadgeLook = { color: '#6b7280', label: '⭐', name: 'Badge' };

export function badgeLook({ code, category }: { code: string; category: string }): BadgeLook {
  if (category === 'gym') return GYM;
  return PLACEMENTS[code.slice(code.lastIndexOf('_') + 1)] ?? OTHER;
}
