const paths = {
  lock: 'M7 10V7a5 5 0 0 1 10 0v3h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h1zm2 0h6V7a3 3 0 0 0-6 0v3z',
  pin: 'M14 3l7 7-2 2-1-1-4 4 .5 4.5L13 21l-4-4-5 5-1-1 5-5-4-4 1.5-1.5L10 11l4-4-1-1 1-3z',
  file: 'M6 2h8l6 6v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zm7 1.5V9h5.5L13 3.5z',
  back: 'M15.5 4 7.5 12l8 8 1.5-1.5L10.5 12 17 5.5z',
  logout: 'M10 3h9a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1h-9v-2h8V5h-8V3zM8 7l1.4 1.4L7.8 10H15v2H7.8l1.6 1.6L8 15l-4-4 4-4z',
  edit: 'M16.9 3.3l3.8 3.8-10 10-4.8 1 1-4.8 10-10zM3 20h18v2H3z',
  search: 'M10 3a7 7 0 0 1 5.6 11.2l5.1 5.1-1.4 1.4-5.1-5.1A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
};

/** Outline icons, drawn with a 2px stroke on a 24px grid. */
const strokes = {
  bold: 'M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z',
  italic: 'M19 4h-9M14 20H5M15 4 9 20',
  strike: 'M16 6.5C15.3 5 13.8 4 12 4c-2.5 0-4.5 1.4-4.5 3.6 0 1.3.7 2.2 1.8 2.9M4 12h16M15.6 14.5c.6.6.9 1.3.9 2.1 0 2.2-2 3.4-4.5 3.4-2.1 0-3.8-1-4.5-2.6',
  heading: 'M6 4v16M18 4v16M6 12h12',
  checklist: 'M3.5 6.5 5.5 8.5 9 5M3.5 15.5l2 2L9 14M13 7h8M13 16h8',
  bullets: 'M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01',
  numbers: 'M10 6h11M10 12h11M10 18h11M4 5l1-1v5M3.5 14.5c.3-.6.8-.9 1.4-.9.8 0 1.4.5 1.4 1.2 0 1.2-2.8 2.1-2.8 3.7h2.9',
  quote: 'M4 5v14M9 7h11M9 12h11M9 17h7',
  code: 'm16 18 6-6-6-6M8 6l-6 6 6 6',
  image: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM21 15l-5-5L6 19M8.5 9.5h.01',
  clip: 'm21 11.5-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9',
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'm15 14 5-5-5-5M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5',
  padlock: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8 11V7a4 4 0 0 1 8 0v4',
  unlock: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM8 11V7a4 4 0 0 1 7.7-1.5',
  pushpin: 'M12 16v5M8 4h8M9 4v6l-3 3v3h12v-3l-3-3V4',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  close: 'M18 6 6 18M6 6l12 12',
  folderPlus: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6M9 13h6',
  notes: 'M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 9h6M9 13h6M9 17h4',
  tray: 'M3 13l2.5-7.5A1 1 0 0 1 6.4 5h11.2a1 1 0 0 1 .9.5L21 13v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 13h5l1.5 2.5h5L16 13h5',
  sidebar: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM9 4v16M5.5 8h1.5M5.5 11h1.5',
  compose: 'M12 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M17.5 3.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z',
};

export type IconName = keyof typeof paths | keyof typeof strokes;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  if (name in strokes)
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={name === 'more' ? 3 : 2}
        stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d={strokes[name as keyof typeof strokes]} />
      </svg>
    );
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={paths[name as keyof typeof paths]} />
    </svg>
  );
}
