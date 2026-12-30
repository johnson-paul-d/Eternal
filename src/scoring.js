/** Points for one answer. responseMs and limitMs are both in milliseconds. */
export function pointsFor({ correct, responseMs, limitMs, double }) {
  if (!correct) return 0;
  const points = Math.round(1000 * (1 - (responseMs / limitMs) / 2));
  return double ? points * 2 : points;
}

/** Highest score first; ties go to the lowest total response time on right answers. */
export function compareStandings(a, b) {
  return b.score - a.score || a.correctMs - b.correctMs || a.order - b.order;
}

/**
 * Sorts players and gives each a rank. Players level on both score and time share a rank
 * and are listed in the order they joined.
 */
export function rankPlayers(players) {
  const sorted = [...players].sort(compareStandings);
  const ranks = new Map();
  sorted.forEach((player, index) => {
    const above = sorted[index - 1];
    const level = above && above.score === player.score && above.correctMs === player.correctMs;
    ranks.set(player.id, level ? ranks.get(above.id) : index + 1);
  });
  return { sorted, ranks };
}
