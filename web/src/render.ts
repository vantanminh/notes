export function summarize(md: string) {
  const lines = md
    .split('\n')
    .map((l) =>
      l
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/^\s*(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+\.\s+)/, '')
        .replace(/[*_~`]/g, '')
        .trim(),
    )
    .filter(Boolean);
  return { title: lines[0] ?? '', preview: lines.slice(1, 3).join(' ') };
}
