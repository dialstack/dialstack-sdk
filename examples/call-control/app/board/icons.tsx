/** The few glyphs the board draws, as 24×24 paths. */
const paths = {
  pause: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z',
  sparkle: 'M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z',
  transfer: 'M16 3l5 5-5 5v-3.5H9v-3h7V3zM8 11v3.5h7v3H8V21l-5-5 5-5z',
  park: 'M7 3h6.5a5.5 5.5 0 010 11H10.5v7H7V3zm3.5 3.5v4h3a2 2 0 000-4h-3z',
  check: 'M9.5 16.2L5.3 12l-1.8 1.8 6 6 11-11-1.8-1.8z',
  close:
    'M18.3 5.7L16.9 4.3 12 9.2 7.1 4.3 5.7 5.7 10.6 12l-4.9 4.9 1.4 1.4 4.9-4.9 4.9 4.9 1.4-1.4-4.9-4.9z',
  more: 'M6 10a2 2 0 100 4 2 2 0 000-4zm6 0a2 2 0 100 4 2 2 0 000-4zm6 0a2 2 0 100 4 2 2 0 000-4z',
  hangup:
    'M12 9c-1.6 0-3.15.25-4.6.72v3.1c0 .39-.23.74-.56.9-.98.49-1.87 1.12-2.66 1.85a1 1 0 01-1.41-.02L.29 13.08a1 1 0 010-1.41C3.34 8.78 7.46 7 12 7s8.66 1.78 11.71 4.67a1 1 0 010 1.41l-2.48 2.48a1 1 0 01-1.41.02 11.27 11.27 0 00-2.67-1.85 1 1 0 01-.56-.9v-3.1A15 15 0 0012 9z',
} as const;

export type IconName = keyof typeof paths;

export const Icon: React.FC<{ name: IconName }> = ({ name }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={paths[name]} />
  </svg>
);
