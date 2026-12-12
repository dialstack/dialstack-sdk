/**
 * Call UI glyph path data, shared so every web surface that shows a call renders
 * the same icons. Each value is the `d` attribute of a single 24×24 path (plus an
 * optional transform), independent of the SDK's data-component icon set.
 */

import type { PresenceStatus } from '@dialstack/sdk-webrtc';

export interface CallGlyph {
  path: string;
  transform?: string;
}

export const callGlyphs = {
  phone: {
    path: 'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z',
  },
  // Hang up / decline: the same handset as `phone`, rotated 135° so it lies flat
  // pointing down — the standard "call ended" glyph. (The Material two-knob
  // hang-up path rotated the same way reads as an upright handset, i.e. "answer",
  // so we rotate the plain handset instead.)
  hangup: {
    path: 'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z',
    transform: 'rotate(135 12 12)',
  },
  mic: {
    path: 'M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z',
  },
  micOff: {
    path: 'M19 11h-1.7a5.6 5.6 0 0 1-.34 1.6l1.22 1.22A7 7 0 0 0 19 11zM4.27 3 3 4.27 9 10.27V11a3 3 0 0 0 4.42 2.65l1.05 1.05A4.96 4.96 0 0 1 12 16a5 5 0 0 1-5-5H5a7 7 0 0 0 6 6.92V21h2v-3.08c.5-.07.98-.2 1.43-.39L19.73 21 21 19.73 4.27 3zM15 5a3 3 0 0 0-6-.09l6 6V5z',
  },
  pause: { path: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z' },
  keypad: {
    path: 'M5 3a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM5 17a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z',
  },
  transfer: { path: 'M16 1l4 4-4 4V6H9V4h7V1zM8 23l-4-4 4-4v3h7v2H8v3z' },
  location: {
    path: 'M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z',
  },
  chevronDown: { path: 'M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z' },
  // The switch to the directory: an address book (a person on a card between
  // two rules), not a lone person, which reads as "my profile".
  contacts: {
    path: 'M20 0H4v2h16V0zM4 24h16v-2H4v2zM20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 2.75c1.24 0 2.25 1.01 2.25 2.25s-1.01 2.25-2.25 2.25S9.75 10.24 9.75 9 10.76 6.75 12 6.75zM17 17H7v-1.5c0-1.67 3.33-2.5 5-2.5s5 .83 5 2.5V17z',
  },
  speaker: {
    path: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.47 4.47 0 0 0 16.5 12zM14 2.23v2.06a7.5 7.5 0 0 1 0 15.42v2.06a9.5 9.5 0 0 0 0-19.54z',
  },
  // Person-plus: adding another party to the conversation.
  addCall: {
    path: 'M15 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4zM6 8V5H4v3H1v2h3v3h2v-3h3V8H6z',
  },
  // Two arrows converging: separate calls becoming one conversation.
  merge: {
    path: 'M17 20.41 18.41 19 15 15.59 13.59 17 17 20.41zM7.5 8H11v5.59L5.59 19 7 20.41l6-6V8h3.5L12 3.5 7.5 8z',
  },
  search: {
    path: 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  },
  close: {
    path: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12 19 6.41z',
  },
  trash: {
    path: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  },
  check: { path: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17z' },
  // Do Not Disturb: a crescent moon, as phones show it. The presence badge's
  // bar is for other people's DND.
  moon: {
    path: 'M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.39 5.39 0 0 1-4.4 2.26 5.4 5.4 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z',
  },
  // Park: the road sign. The letter is cut out of the square by winding
  // direction, since the glyph is drawn with the default fill rule.
  park: {
    path: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm4 4v10h2v-3h2a3.5 3.5 0 0 0 0-7H9zm2 2h2a1.5 1.5 0 0 1 0 3h-2V9z',
  },
} satisfies Record<string, CallGlyph>;

export type CallGlyphName = keyof typeof callGlyphs;

/**
 * The mark drawn on a presence badge, in the same 24×24 grid: kept inside the
 * middle so it reads on a ~12px disc. Most states are told apart by the disc's
 * colour (`presenceTone`) alone; only the two the user chose, rather than
 * fell into, carry a mark.
 */
export const presenceGlyphs: Partial<Record<PresenceStatus, CallGlyph>> = {
  dnd: { path: 'M6 10.5h12v3H6z' },
  away: { path: 'M11 6.5h2v5.1l3.6 2.1-1 1.7L11 12.7z' },
};
