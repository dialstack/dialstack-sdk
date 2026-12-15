import React from 'react';
import { render } from '@testing-library/react';

import { findBoxes, loadLayoutEngine, settleLayout, type LaidOut } from '../../../jest/yoga';
import * as stories from '../__stories__/SoftphoneViews.stories';

// The native stories, laid out by Yoga as on a device. Storybook and the
// visual snapshots draw the same stories through react-native-web's CSS, which
// disagrees with Yoga on some flex rules, so a screen can look right there and
// collapse on a phone.
jest.mock('react-native', () => ({
  ...jest.requireActual('react-native-web'),
  ...jest.requireActual('../../../jest/yoga').hostComponents,
}));
jest.mock('react-native-svg', () => jest.requireActual('../../../jest/yoga').svgMock);

beforeAll(loadLayoutEngine);

type Story = { render: () => React.ReactElement };

// Every story, so a new one is covered without touching this file.
const STORIES = Object.entries(stories).filter(
  (entry): entry is [string, Story] =>
    entry[0] !== 'default' && typeof (entry[1] as Partial<Story>)?.render === 'function'
);

// The stories that open a sheet. Each must lay one out with its title, so a
// sheet that leaves the laid-out tree again (a portal) fails here.
const OPENS_SHEET = /^(Emergency|DoNotDisturb)/;

// A phone's window. A grid's frames scroll within it; a sheet covers it.
const SCREEN = { width: 390, height: 844 };

const hidden = (b: LaidOut) => b.style.display === 'none' || b.style.opacity === 0;

// Any side counts: a divider is often one border (a sheet's header rule).
const BORDERS = ['', 'Top', 'Bottom', 'Left', 'Right', 'Start', 'End'].map(
  (side) => `border${side}Width`
);

const paints = (b: LaidOut) =>
  (typeof b.style.backgroundColor === 'string' && b.style.backgroundColor !== 'transparent') ||
  BORDERS.some((prop) => {
    const width = b.style[prop];
    return typeof width === 'number' && width > 0;
  });

/**
 * What someone would see or tap: buttons, text, fields, glyphs, pictures,
 * scrollers, and any box that paints a background or border (a key, a pill, a
 * control's disc).
 */
function isContent(b: LaidOut): boolean {
  if (b.kind === 'Text') return (b.el.textContent ?? '').trim() !== '';
  // A scroller's content may run past it, but the scroller itself must fit:
  // past the screen's edge, its last rows can never be reached.
  return (
    ['Pressable', 'TextInput', 'Svg', 'Image', 'Switch', 'ScrollView'].includes(b.kind) || paints(b)
  );
}

/**
 * Every piece of content in the frame (a story's host box, or the screen an
 * open sheet covers) has a size, and sits inside the frame, unless it scrolls
 * (a list may run past its scroller by design).
 */
function check(frameName: string, frame: LaidOut, problems: string[]) {
  // `within` is the nearest labelled ancestor, to name an unlabelled glyph or disc.
  const walk = (b: LaidOut, scrolls: boolean, within: string | null) => {
    if (hidden(b)) return;
    if (isContent(b)) {
      const name = b.label ?? (b.el.textContent?.trim().slice(0, 30) || null);
      const what = `${b.kind} ${JSON.stringify(name ?? '')}${!name && within ? ` in ${JSON.stringify(within)}` : ''}`;
      const box = `${b.width}x${b.height} at ${b.left - frame.left},${b.top - frame.top}`;
      if (b.width <= 0 || b.height <= 0) problems.push(`${frameName}: ${what} is ${box}`);
      else if (
        !scrolls &&
        (b.left < frame.left ||
          b.top < frame.top ||
          b.left + b.width > frame.left + frame.width ||
          b.top + b.height > frame.top + frame.height)
      )
        problems.push(`${frameName}: ${what} is outside the frame, ${box}`);
    }
    b.children.forEach((c) => walk(c, scrolls || b.kind === 'ScrollView', b.label ?? within));
  };
  walk(frame, false, null);
}

function frames(tree: LaidOut): [string, LaidOut][] {
  const out: [string, LaidOut][] = [];
  const walk = (b: LaidOut) => {
    const id = b.el.getAttribute('data-testid');
    // SoftphoneFrame: its label, then the host-sized box the view fills.
    if (id?.startsWith('vrt-cell:')) out.push([id.slice('vrt-cell:'.length), b.children[1]!]);
    else b.children.forEach(walk);
  };
  walk(tree);
  return out;
}

describe('native softphone stories under Yoga', () => {
  it.each(STORIES)('draws every control and label (%s)', (name, story) => {
    const { container } = render(story.render());
    const tree = settleLayout(container, SCREEN);
    const cells = frames(tree);
    expect(cells.length).toBeGreaterThan(0);
    const problems: string[] = [];
    for (const [frameName, frame] of cells) check(frameName, frame, problems);
    // Open sheets sit over the screen, outside every frame (see the helper).
    const modals = tree.children.filter((b) => b.kind === 'Modal');
    if (OPENS_SHEET.test(name)) {
      const titled = modals.some(
        (m) => findBoxes(m, (b) => b.kind === 'Text' && b.height > 0).length > 0
      );
      expect({ story: name, sheetLaidOut: titled }).toEqual({ story: name, sheetLaidOut: true });
    }
    for (const modal of modals) {
      const owner = cells.find(([, f]) => f.el.contains(modal.el))?.[0] ?? name;
      check(`${owner} (sheet)`, modal, problems);
    }
    // The first few say what broke; the count says how far it reaches.
    expect({ count: problems.length, first: problems.slice(0, 8) }).toEqual({
      count: 0,
      first: [],
    });
  });
});
