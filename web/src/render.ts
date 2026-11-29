import { Marked, type Tokens } from 'marked';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const safeHref = (href: string) => (/^(https?:|mailto:)/i.test(href) ? href : '#');

/**
 * Markdown -> HTML for display. Raw HTML in notes is escaped (never executed), links are limited to
 * http(s)/mailto, and `att:` images become placeholders filled with decrypted blob URLs.
 */
const marked = new Marked({ gfm: true, breaks: false });
marked.use({
  renderer: {
    html: ({ text }: Tokens.HTML | Tokens.Tag) => esc(text),
    link({ href, title, tokens }: Tokens.Link) {
      const t = title ? ` title="${esc(title)}"` : '';
      return `<a href="${esc(safeHref(href))}"${t} target="_blank" rel="noopener noreferrer">${this.parser.parseInline(tokens)}</a>`;
    },
    image({ href, text }: Tokens.Image) {
      if (href.startsWith('att:')) return `<img data-att="${esc(href.slice(4))}" alt="${esc(text)}">`;
      return /^https?:/i.test(href) ? `<span class="ext-img">[${esc(text || 'ảnh')}]</span>` : '';
    },
  },
});

export const renderMarkdown = (md: string) => marked.parse(md, { async: false }) as string;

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
