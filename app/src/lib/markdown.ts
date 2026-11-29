import { Marked, type Tokens } from 'marked';
import { NodeHtmlMarkdown, PostProcessResult, type TranslatorConfigObject } from 'node-html-markdown';

export const ATT = 'att:';

/** Converts between stored Markdown and the HTML understood by the TipTap editor. */

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function mdToHtml(md: string, resolveImage: (id: string) => string | undefined, escapeHtml = false): string {
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use({
    renderer: {
      html({ text }: Tokens.HTML | Tokens.Tag) {
        return escapeHtml ? text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') : text;
      },
      list(token: Tokens.List) {
        const isTask = token.items.some((i) => i.task);
        const body = token.items.map((item) => this.listitem(item)).join('');
        if (isTask) return `<ul data-type="taskList">${body}</ul>`;
        const tag = token.ordered ? 'ol' : 'ul';
        const start = token.ordered && token.start !== 1 && token.start !== '' ? ` start="${token.start}"` : '';
        return `<${tag}${start}>${body}</${tag}>`;
      },
      listitem(item: Tokens.ListItem) {
        const tokens = item.tokens.filter((t) => t.type !== 'checkbox');
        const inner = this.parser.parse(tokens.map((t) => (t.type === 'text' ? { ...t, type: 'paragraph', tokens: (t as Tokens.Text).tokens ?? [] } : t)) as never);
        if (item.task) return `<li data-type="taskItem" data-checked="${item.checked ? 'true' : 'false'}">${inner}</li>`;
        return `<li>${inner}</li>`;
      },
      code({ text, lang }: Tokens.Code) {
        const cls = lang ? ` class="language-${escapeAttr(lang)}"` : '';
        return `<pre><code${cls}>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code></pre>`;
      },
      image({ href, text }: Tokens.Image) {
        const src = href.startsWith(ATT) ? resolveImage(href.slice(ATT.length)) : href;
        return src ? `<img src="${escapeAttr(src)}" alt="${escapeAttr(text)}">` : '';
      },
    },
  });
  return (marked.parse(md, { async: false }) as string).replace(/(<\/(?:li|ul|ol|p|blockquote|h[1-6]|pre)>|<(?:ul|ol|li|blockquote)[^>]*>)\n+/g, '$1');
}

export function htmlToMd(html: string, imageIdForSrc: (src: string) => string | undefined): string {
  const translators: TranslatorConfigObject = {
    li: ({ node, options: { bulletMarker, indent }, indentLevel, listKind, listItemNumber }) => {
      const level = +(indentLevel || 0);
      const checked = node.getAttribute('data-checked');
      const marker = listKind === 'OL' && listItemNumber !== undefined ? `${listItemNumber}. ` : `${bulletMarker} `;
      return {
        prefix: indent.repeat(level) + marker + (checked == null ? '' : checked === 'true' ? '[x] ' : '[ ] '),
        surroundingNewlines: 1,
        postprocess: ({ content }) =>
          !content.trim() && checked == null
            ? PostProcessResult.RemoveNode
            : content
                .trim()
                .replace(/([^\r\n])(?:\r?\n)+(?!\s*[-*+]|\s*\d+\.|\s*\|)/g, `$1  \n${indent.repeat(level)}`)
                .replace(/(\S+?)[^\S\r\n]+$/gm, '$1  '),
      };
    },
    label: { ignore: true },
    p: ({ parent }) => {
      const inItem = parent?.tagName === 'LI' || (parent?.tagName === 'DIV' && parent.parentNode && (parent.parentNode as { tagName?: string }).tagName === 'LI');
      return inItem ? { surroundingNewlines: false, postfix: '\n' } : { surroundingNewlines: 2 };
    },
    img: ({ node }) => {
      const src = node.getAttribute('src') ?? '';
      const id = imageIdForSrc(src);
      const alt = (node.getAttribute('alt') ?? '').replace(/[\[\]]/g, '');
      return { content: id ? `![${alt}](${ATT}${id})` : src.startsWith('data:') ? '' : `![${alt}](${src})`, recurse: false, noEscape: true };
    },
  };
  return new NodeHtmlMarkdown({ bulletMarker: '-', codeFence: '```', emDelimiter: '*', keepDataImages: true, maxConsecutiveNewlines: 2 }, translators)
    .translate(html.replace(/<\/(ul|ol)>\s*<(ul|ol)\b/g, '</$1><p>@@LISTSEP@@</p><$2'))
    .replace(/\n*@@LISTSEP@@\n*/g, '\n\n')
    .trim();
}

export const imageIds = (md: string) => [...md.matchAll(/!\[[^\]]*\]\(att:([A-Za-z0-9_-]+)\)/g)].map((m) => m[1]);

/** Title = first non-empty line, preview = the following text, both stripped of markdown. */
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
