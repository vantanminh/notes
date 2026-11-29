import type { Theme } from '@/lib/theme';

export const editorCss = (t: Theme) => `
  * { background-color: ${t.bg}; color: ${t.text}; }
  body, .ProseMirror {
    font-family: -apple-system, system-ui, sans-serif;
    font-size: 17px;
    line-height: 1.5;
    -webkit-text-size-adjust: 100%;
  }
  .ProseMirror { padding: 4px 20px 120px; caret-color: ${t.accent}; }
  .ProseMirror > p:first-child { font-size: 26px; font-weight: 700; line-height: 1.25; letter-spacing: -0.3px; }
  h1 { font-size: 26px; line-height: 1.25; margin: 18px 0 6px; }
  h2 { font-size: 21px; line-height: 1.3; margin: 16px 0 4px; }
  h3 { font-size: 18px; margin: 14px 0 4px; }
  p { margin: 0 0 6px; }
  a { color: ${t.accent}; }
  ul, ol { padding-left: 24px; margin: 4px 0 8px; }
  blockquote { border-left: 3px solid ${t.accent}; margin: 8px 0; padding-left: 14px; color: ${t.muted}; }
  blockquote * { color: ${t.muted}; }
  code { background-color: ${t.surface}; border-radius: 5px; padding: 1px 5px; font-size: 15px; font-family: ui-monospace, Menlo, monospace; }
  pre { background-color: ${t.surface}; border-radius: 10px; padding: 12px 14px; overflow-x: auto; }
  pre * { background-color: ${t.surface}; }
  img { border-radius: 10px; display: block; margin: 8px 0; }
  ul[data-type="taskList"] { padding-left: 2px; }
  ul[data-type="taskList"] li { display: flex; align-items: flex-start; gap: 10px; }
  ul[data-type="taskList"] li > label { margin-top: 3px; }
  ul[data-type="taskList"] li > label input { width: 20px; height: 20px; accent-color: ${t.accent}; }
  ul[data-type="taskList"] li[data-checked="true"] > div * { color: ${t.muted}; text-decoration: line-through; }
  .ProseMirror p.is-editor-empty:first-child::before { color: ${t.muted}; font-weight: 700; }
`;
