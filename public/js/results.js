/** Quotes a CSV cell. Leading symbols are defused so a nickname can not run as a spreadsheet formula. */
const cell = (value) => {
  let text = String(value);
  if (typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

export function resultsCsv(ranking) {
  const questionCount = ranking[0]?.points.length ?? 0;
  const header = ['Rank', 'Nickname', 'Score', 'Right answers', 'Time on right answers (seconds)',
    ...Array.from({ length: questionCount }, (_, i) => `Question ${i + 1} points`)];
  const rows = ranking.map((p) => [p.rank, p.name, p.score, p.correctCount, (p.correctMs / 1000).toFixed(3), ...p.points]);
  return [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n');
}

export function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
