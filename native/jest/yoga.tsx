/**
 * Lays out rendered native views with Yoga, the engine React Native itself
 * uses, so a test can catch what only a device shows. Storybook, the visual
 * snapshots and the other jest suites render through react-native-web, which
 * lays out with CSS, and CSS and Yoga disagree on some flex rules (an explicit
 * `flexBasis: 'auto'` beside `flex: 1`, for one).
 *
 * Usage: mock `react-native` with `hostComponents` (and `react-native-svg`
 * with `svgMock`), render with @testing-library/react, then call
 * `settleLayout`. The hosts render plain DOM elements that remember their
 * flattened style; `settleLayout` builds one Yoga node per host, computes the
 * layout at the given screen size, and fires `onLayout` like a device does,
 * re-rendering and laying out again until nothing changes.
 */
import React from 'react';
import { act } from '@testing-library/react';
import {
  Align,
  Display,
  Edge,
  Errata,
  FlexDirection,
  Gutter,
  Justify,
  MeasureMode,
  Overflow,
  PositionType,
  Wrap,
  loadYoga,
  type Config,
  type Node as YogaNode,
} from 'yoga-layout/load';

type Yoga = Awaited<ReturnType<typeof loadYoga>>;
type Style = Record<string, unknown>;
type HostKind =
  'View' | 'Pressable' | 'Text' | 'TextInput' | 'Image' | 'ScrollView' | 'Svg' | 'Switch' | 'Modal';

interface HostRecord {
  kind: HostKind;
  style: Style;
  onLayout?: (e: { nativeEvent: { layout: Frame } }) => void;
  numberOfLines?: number;
  text?: string;
}

interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A host's computed box. `left` and `top` are relative to the screen. */
export interface LaidOut {
  kind: HostKind;
  el: Element;
  label: string | null;
  style: Style;
  left: number;
  top: number;
  width: number;
  height: number;
  children: LaidOut[];
}

let yoga: Yoga | undefined;

/** Loads the wasm engine; call it from `beforeAll`. */
export async function loadLayoutEngine(): Promise<void> {
  yoga ??= await loadYoga();
}

const records = new WeakMap<Element, HostRecord>();

export function flattenStyle(style: unknown): Style {
  if (!style) return {};
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  if (typeof style === 'object') return { ...(style as Style) };
  throw new Error(`yoga helper: unexpected style value ${String(style)}`);
}

type HostProps = {
  style?: unknown;
  contentContainerStyle?: unknown;
  horizontal?: boolean;
  children?: React.ReactNode | ((state: { pressed: boolean }) => React.ReactNode);
  onLayout?: HostRecord['onLayout'];
  onPress?: () => void;
  onChangeText?: (text: string) => void;
  accessibilityLabel?: string;
  testID?: string;
  numberOfLines?: number;
  value?: string;
  placeholder?: string;
  width?: number;
  height?: number;
  visible?: boolean;
};

function setRef<T>(ref: React.ForwardedRef<T>, value: T | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}

type Host = React.ForwardRefExoticComponent<HostProps & React.RefAttributes<HTMLElement>>;

function host(kind: HostKind): Host {
  const Host: Host = React.forwardRef<HTMLElement, HostProps>(function Host(props, ref) {
    // Pressable's style and children may be functions of its pressed state.
    const style = typeof props.style === 'function' ? props.style({ pressed: false }) : props.style;
    const children =
      typeof props.children === 'function' ? props.children({ pressed: false }) : props.children;
    const record: HostRecord = {
      kind,
      style:
        kind === 'Svg'
          ? // react-native-svg sizes from props, not style.
            { width: props.width, height: props.height }
          : kind === 'Switch'
            ? // The platform draws a switch at a fixed size; this is iOS's.
              { width: 51, height: 31 }
            : kind === 'ScrollView'
              ? // React Native's own base: a scroller fills and shrinks to fit.
                flattenStyle([{ flexGrow: 1, flexShrink: 1 }, style])
              : flattenStyle(style),
      onLayout: props.onLayout,
      numberOfLines: props.numberOfLines,
      text: kind === 'TextInput' ? props.value || props.placeholder || '' : undefined,
    };
    const attach = (el: HTMLElement | null) => {
      if (el) records.set(el, record);
      setRef(ref, el);
    };
    const common = {
      'data-rn': kind,
      'aria-label': props.accessibilityLabel,
      'data-testid': props.testID,
    };
    if (kind === 'Modal' && !props.visible) return null;
    if (kind === 'TextInput') {
      return React.createElement('input', {
        ...common,
        ref: attach,
        value: props.value ?? '',
        placeholder: props.placeholder,
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => props.onChangeText?.(e.target.value),
      });
    }
    if (kind === 'ScrollView') {
      // RN's ScrollView is two views: the scroller, and the content inside it,
      // which is not held to the scroller's size along the scroll axis.
      return React.createElement(
        'div',
        { ...common, ref: attach },
        React.createElement(Content, {
          style: [
            { flexDirection: props.horizontal ? 'row' : 'column' },
            props.contentContainerStyle,
          ],
          children,
        })
      );
    }
    return React.createElement(
      kind === 'Text' ? 'span' : 'div',
      { ...common, ref: attach, onClick: props.onPress },
      children
    );
  });
  Host.displayName = kind;
  return Host;
}

const Content = host('View');

/** Spread over react-native-web in a `jest.mock('react-native', ...)` factory. */
export const hostComponents = {
  View: host('View'),
  Text: host('Text'),
  Pressable: host('Pressable'),
  TouchableOpacity: host('Pressable'),
  TextInput: host('TextInput'),
  Image: host('Image'),
  ScrollView: host('ScrollView'),
  KeyboardAvoidingView: host('View'),
  Switch: host('Switch'),
  // react-native-web's Modal portals to document.body, out of the rendered
  // container; this one stays in place, and the layout puts it over the screen.
  Modal: host('Modal'),
};

/** The whole `react-native-svg` mock: a glyph keeps its box. */
export const svgMock = { __esModule: true, default: host('Svg'), Path: () => null };

// --- style -> Yoga ---------------------------------------------------------

type Length = number | 'auto' | `${number}%` | undefined;

// The screen being laid out, for viewport units.
let viewport: Screen = { width: 0, height: 0 };

function length(prop: string, v: unknown): Length {
  if (typeof v === 'number' || v === 'auto') return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?%$/.test(v)) return v as `${number}%`;
  // Only react-native-web passes CSS viewport units through (a story filling
  // the page); on a device they mean the window, which is the screen here.
  const unit = typeof v === 'string' ? /^(-?\d+(?:\.\d+)?)(vw|vh)$/.exec(v) : null;
  if (unit) return (Number(unit[1]) / 100) * (unit[2] === 'vw' ? viewport.width : viewport.height);
  throw new Error(`yoga helper: unsupported ${prop} value ${JSON.stringify(v)}`);
}

function lookup<T>(prop: string, table: Record<string, T>, v: unknown): T {
  const out = table[v as string];
  if (out === undefined) throw new Error(`yoga helper: unsupported ${prop} ${JSON.stringify(v)}`);
  return out;
}

const ALIGN: Record<string, Align> = {
  auto: Align.Auto,
  'flex-start': Align.FlexStart,
  center: Align.Center,
  'flex-end': Align.FlexEnd,
  stretch: Align.Stretch,
  baseline: Align.Baseline,
  'space-between': Align.SpaceBetween,
  'space-around': Align.SpaceAround,
  'space-evenly': Align.SpaceEvenly,
};
const JUSTIFY: Record<string, Justify> = {
  'flex-start': Justify.FlexStart,
  center: Justify.Center,
  'flex-end': Justify.FlexEnd,
  'space-between': Justify.SpaceBetween,
  'space-around': Justify.SpaceAround,
  'space-evenly': Justify.SpaceEvenly,
};
const DIRECTION: Record<string, FlexDirection> = {
  row: FlexDirection.Row,
  column: FlexDirection.Column,
  'row-reverse': FlexDirection.RowReverse,
  'column-reverse': FlexDirection.ColumnReverse,
};

const EDGES = (base: string, suffix = ''): [string, Edge][] => [
  [`${base}${suffix}`, Edge.All],
  [`${base}Horizontal${suffix}`, Edge.Horizontal],
  [`${base}Vertical${suffix}`, Edge.Vertical],
  [`${base}Top${suffix}`, Edge.Top],
  [`${base}Bottom${suffix}`, Edge.Bottom],
  [`${base}Left${suffix}`, Edge.Left],
  [`${base}Right${suffix}`, Edge.Right],
  [`${base}Start${suffix}`, Edge.Start],
  [`${base}End${suffix}`, Edge.End],
];

type Setter = (n: YogaNode, v: unknown, prop: string) => void;

const LAYOUT: Record<string, Setter> = {
  display: (n, v, p) => n.setDisplay(lookup(p, { flex: Display.Flex, none: Display.None }, v)),
  position: (n, v, p) =>
    n.setPositionType(
      lookup(
        p,
        {
          relative: PositionType.Relative,
          absolute: PositionType.Absolute,
          static: PositionType.Static,
        },
        v
      )
    ),
  flex: (n, v) => n.setFlex(v as number),
  flexGrow: (n, v) => n.setFlexGrow(v as number),
  flexShrink: (n, v) => n.setFlexShrink(v as number),
  flexBasis: (n, v, p) => n.setFlexBasis(length(p, v)),
  flexDirection: (n, v, p) => n.setFlexDirection(lookup(p, DIRECTION, v)),
  flexWrap: (n, v, p) =>
    n.setFlexWrap(
      lookup(p, { nowrap: Wrap.NoWrap, wrap: Wrap.Wrap, 'wrap-reverse': Wrap.WrapReverse }, v)
    ),
  justifyContent: (n, v, p) => n.setJustifyContent(lookup(p, JUSTIFY, v)),
  alignItems: (n, v, p) => n.setAlignItems(lookup(p, ALIGN, v)),
  alignSelf: (n, v, p) => n.setAlignSelf(lookup(p, ALIGN, v)),
  alignContent: (n, v, p) => n.setAlignContent(lookup(p, ALIGN, v)),
  overflow: (n, v, p) =>
    n.setOverflow(
      lookup(p, { visible: Overflow.Visible, hidden: Overflow.Hidden, scroll: Overflow.Scroll }, v)
    ),
  width: (n, v, p) => n.setWidth(length(p, v)),
  height: (n, v, p) => n.setHeight(length(p, v)),
  minWidth: (n, v, p) => n.setMinWidth(length(p, v) as Exclude<Length, 'auto'>),
  minHeight: (n, v, p) => n.setMinHeight(length(p, v) as Exclude<Length, 'auto'>),
  maxWidth: (n, v, p) => n.setMaxWidth(length(p, v) as Exclude<Length, 'auto'>),
  maxHeight: (n, v, p) => n.setMaxHeight(length(p, v) as Exclude<Length, 'auto'>),
  aspectRatio: (n, v) => n.setAspectRatio(v as number),
  gap: (n, v, p) => n.setGap(Gutter.All, length(p, v) as Exclude<Length, 'auto'>),
  rowGap: (n, v, p) => n.setGap(Gutter.Row, length(p, v) as Exclude<Length, 'auto'>),
  columnGap: (n, v, p) => n.setGap(Gutter.Column, length(p, v) as Exclude<Length, 'auto'>),
  ...Object.fromEntries(
    EDGES('margin').map(([k, edge]): [string, Setter] => [
      k,
      (n, v, p) => n.setMargin(edge, length(p, v)),
    ])
  ),
  ...Object.fromEntries(
    EDGES('padding').map(([k, edge]): [string, Setter] => [
      k,
      (n, v, p) => n.setPadding(edge, length(p, v) as Exclude<Length, 'auto'>),
    ])
  ),
  ...Object.fromEntries(
    EDGES('border', 'Width').map(([k, edge]): [string, Setter] => [
      k,
      (n, v) => n.setBorder(edge, v as number),
    ])
  ),
  ...Object.fromEntries(
    (
      [
        ['top', Edge.Top],
        ['bottom', Edge.Bottom],
        ['left', Edge.Left],
        ['right', Edge.Right],
        ['start', Edge.Start],
        ['end', Edge.End],
      ] as const
    ).map(([k, edge]): [string, Setter] => [
      k,
      (n, v, p) => n.setPosition(edge, length(p, v) as Exclude<Length, 'auto'>),
    ])
  ),
};

function applyStyle(node: YogaNode, rec: HostRecord) {
  for (const [prop, value] of Object.entries(rec.style)) {
    if (value === undefined || value === null) continue;
    // Only layout props reach Yoga; colours, shadows, fonts and the like paint
    // without moving anything, so a new one needs no change here.
    LAYOUT[prop]?.(node, value, prop);
  }
}

// A stand-in for the platform's text measurement: a fixed advance per glyph,
// wrapping at the width offered. Good enough to give text a plausible box; not
// a model of any real font.
function measureText(text: string, style: Style, numberOfLines?: number) {
  const fontSize = (style.fontSize as number | undefined) ?? 14;
  const lineHeight = (style.lineHeight as number | undefined) ?? Math.ceil(fontSize * 1.2);
  const advance = fontSize * 0.55 + ((style.letterSpacing as number | undefined) ?? 0);
  const natural = Math.ceil(text.length * advance);
  return (width: number, widthMode: MeasureMode) => {
    const w = widthMode === MeasureMode.Undefined ? natural : Math.min(natural, width);
    const exact = widthMode === MeasureMode.Exactly ? width : w;
    let lines = w > 0 ? Math.max(1, Math.ceil(natural / w)) : 1;
    if (numberOfLines) lines = Math.min(lines, numberOfLines);
    return { width: exact, height: lines * lineHeight };
  };
}

// --- tree ------------------------------------------------------------------

interface Built {
  node: YogaNode;
  el: Element;
  rec: HostRecord;
  children: Built[];
}

function hostChildren(el: Element): Element[] {
  const out: Element[] = [];
  for (const child of Array.from(el.children)) {
    // Anything else came from a component with no stand-in (an Animated.View,
    // an ActivityIndicator): it would get no box and never be checked.
    if (!records.has(child))
      throw new Error(
        `yoga helper: a <${child.tagName.toLowerCase()}> rendered by a component that is not in hostComponents would go unchecked; add a stand-in for it`
      );
    out.push(child);
  }
  return out;
}

// A Modal covers the window, not its parent: it leaves its parent's tree and
// is laid out over the whole screen.
function buildChildren(el: Element, config: Config, modals: Built[]): Built[] {
  const out: Built[] = [];
  for (const c of hostChildren(el)) {
    const b = build(c, config, modals);
    if (b.rec.kind === 'Modal') modals.push(b);
    else out.push(b);
  }
  return out;
}

function build(el: Element, config: Config, modals: Built[]): Built {
  const rec = records.get(el)!;
  const node = yoga!.Node.create(config);
  applyStyle(node, rec);
  if (rec.kind === 'Text' || rec.kind === 'TextInput') {
    // Nested Text is inline in RN: one measured leaf, not a box per span.
    node.setMeasureFunc(
      measureText(rec.text ?? el.textContent ?? '', rec.style, rec.numberOfLines)
    );
    return { node, el, rec, children: [] };
  }
  if (rec.kind === 'ScrollView') node.setOverflow(Overflow.Scroll);
  const children = buildChildren(el, config, modals);
  children.forEach((c, i) => node.insertChild(c.node, i));
  return { node, el, rec, children };
}

function read(b: Built, left: number, top: number, scale: number): LaidOut {
  const l = b.node.getComputedLayout();
  // Yoga computes in float32; snap the noise back onto the pixel grid it
  // already rounded to.
  const snap = (v: number) => Math.round(v * scale) / scale;
  const x = snap(left + l.left);
  const y = snap(top + l.top);
  return {
    kind: b.rec.kind,
    el: b.el,
    label: b.el.getAttribute('aria-label'),
    style: b.rec.style,
    left: x,
    top: y,
    width: snap(l.width),
    height: snap(l.height),
    children: b.children.map((c) => read(c, x, y, scale)),
  };
}

export interface Screen {
  width: number;
  height: number;
  /** Physical pixels per point; RN rounds layout to this grid. */
  scale?: number;
}

/** One layout pass over the hosts rendered into `container`. */
export function layoutOnce(container: Element, screen: Screen): LaidOut {
  if (!yoga) throw new Error('yoga helper: call loadLayoutEngine() in beforeAll');
  viewport = screen;
  const config = yoga.Config.create();
  // As React Native configures it.
  config.setErrata(Errata.All);
  const scale = screen.scale ?? 3;
  config.setPointScaleFactor(scale);
  const root = yoga.Node.create(config);
  root.setWidth(screen.width);
  root.setHeight(screen.height);
  const modals: Built[] = [];
  const tops = buildChildren(container, config, modals);
  for (const m of modals) {
    m.node.setPositionType(PositionType.Absolute);
    m.node.setPosition(Edge.Left, 0);
    m.node.setPosition(Edge.Top, 0);
    m.node.setWidth(screen.width);
    m.node.setHeight(screen.height);
  }
  [...tops, ...modals].forEach((c, i) => root.insertChild(c.node, i));
  try {
    root.calculateLayout(screen.width, screen.height);
    return {
      kind: 'View',
      el: container,
      label: null,
      style: {},
      left: 0,
      top: 0,
      width: screen.width,
      height: screen.height,
      children: [...tops, ...modals].map((t) => read(t, 0, 0, scale)),
    };
  } finally {
    root.freeRecursive();
    config.free();
  }
}

function walk(
  box: LaidOut,
  visit: (b: LaidOut, parent: LaidOut | null) => void,
  parent: LaidOut | null = null
) {
  visit(box, parent);
  box.children.forEach((c) => walk(c, visit, box));
}

const sent = new WeakMap<Element, Frame>();

/**
 * Lays out, fires `onLayout` on every host whose frame is new or changed (as a
 * device does), and repeats until a pass fires nothing. Returns the final pass.
 */
export function settleLayout(container: Element, screen: Screen, maxPasses = 6): LaidOut {
  for (let pass = 0; pass < maxPasses; pass++) {
    const tree = layoutOnce(container, screen);
    const pending: [HostRecord, Frame][] = [];
    walk(tree, (b, parent) => {
      const rec = records.get(b.el);
      if (!rec?.onLayout || !parent) return;
      const frame = {
        x: b.left - parent.left,
        y: b.top - parent.top,
        width: b.width,
        height: b.height,
      };
      const prev = sent.get(b.el);
      if (
        prev &&
        prev.x === frame.x &&
        prev.y === frame.y &&
        prev.width === frame.width &&
        prev.height === frame.height
      )
        return;
      sent.set(b.el, frame);
      pending.push([rec, frame]);
    });
    if (pending.length === 0) return tree;
    act(() => {
      for (const [rec, frame] of pending) rec.onLayout!({ nativeEvent: { layout: frame } });
    });
  }
  throw new Error(`yoga helper: layout still changing after ${maxPasses} passes`);
}

/** Every laid-out host matching `pred`, in tree order. */
export function findBoxes(tree: LaidOut, pred: (b: LaidOut) => boolean): LaidOut[] {
  const out: LaidOut[] = [];
  walk(tree, (b) => {
    if (pred(b)) out.push(b);
  });
  return out;
}
