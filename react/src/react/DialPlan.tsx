/**
 * DialPlan Component
 *
 * A unified dial plan component with three display modes:
 * - 'view' (default): read-only flow diagram with pan/zoom and controls
 * - 'edit': full editor with node library, config panel, toolbar, drag/drop
 * - 'preview': static thumbnail — no controls, no background, no interaction
 *
 * Supports create mode (no dialPlanId + mode='edit').
 */

import React, { useCallback, useEffect, useState, useRef, useImperativeHandle } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  ConnectionLineType,
  MarkerType,
  ReactFlowProvider,
  useNodesState,
  useEdgesState,
  useReactFlow,
  useUpdateNodeInternals,
  type Node,
  type Edge,
  type NodeTypes,
  type Connection,
  type NodeChange,
  type EdgeChange,
  applyNodeChanges,
} from '@xyflow/react';
import xyflowStyles from '@xyflow/react/dist/style.css';

import { useDialstackComponents, useReportComponent } from './DialstackComponentsProvider';
import { useAppearance } from './useAppearance';
import {
  type DialStackInstance,
  type DialPlan as DialPlanData,
  type DialPlanNode,
  type DialPlanLocale,
  type DialPlanMode,
  type DialPlanHandle,
  type DIDItem,
} from '@dialstack/sdk-js';
import {
  transformDialPlanToGraph,
  transformGraphToDialPlan,
  applyAutoLayout,
  type DialPlanGraphNode,
} from '../utils/dial-plan-graph';
import { defaultRegistry, nodeDefinitions } from './dial-plan/default-registry';
import { enrichNodeData, nodeDataAfterConfigChange } from './dial-plan/apply-config-change';
import { readRef } from './dial-plan/config-refs';
import { formatPhoneForDisplay } from './dial-plan/format-phone';
import { DIAL_PLAN_EDGE_TYPE, hiddenExitIds } from './dial-plan/registry';
import { SmartEdge } from './dial-plan/SmartEdge';
import { StartNode } from './dial-plan/StartNode';
import { NodeLibrary } from './dial-plan/NodeLibrary';
import { NodeConfigPanel, trashIcon } from './dial-plan/NodeConfigPanel';
import { EditorToolbar } from './dial-plan/EditorToolbar';
import { dialPlanStyles } from './dial-plan/styles';
import { ShadowContainer } from './onboarding/ShadowRoot';
import {
  type ListResourcesOptions,
  type ResourceType,
  type ConfigPanelProps,
  type ResourceMaps,
} from './dial-plan/registry-types';
import { defaultDialPlanLocale } from '../locales/dial-plan-en';
import { formatValidationError } from '../utils/format-validation-error';

// ============================================================================
// Types
// ============================================================================

/** The dial plan a save writes: what `onSaveRequested` receives in host mode. */
export type DialPlanSavePayload = ReturnType<typeof transformGraphToDialPlan>;

/** What `onCreateRequested` receives in host mode: a save payload plus the new plan's name. */
export type DialPlanCreatePayload = DialPlanSavePayload & { name: string };

export interface DialPlanProps {
  /** The ID of the dial plan to fetch and display. Omit it in `edit` mode to create a new dial plan. */
  dialPlanId?: string;
  /**
   * `sdk` loads the dial plan by `dialPlanId` and saves it through the session.
   * `host` shows `initialValue` and hands each save to `onSaveRequested`, or to
   * `onCreateRequested` while the dial plan doesn't exist yet; your app persists it.
   * @default 'host' when `onSaveRequested` or `onCreateRequested` is set, otherwise 'sdk'
   */
  submitMode?: 'sdk' | 'host';
  /**
   * The dial plan to show in `host` submit mode. Omit it in `edit` mode to start
   * a new one from the default template. A new value replaces the graph only
   * when its `id` or `updated_at` changes, so a refetch doesn't discard edits.
   */
  initialValue?: DialPlanData;
  /**
   * Called on Save in `host` submit mode for an existing dial plan. Resolve,
   * optionally with the stored dial plan, once it is saved; a rejection is a
   * failed save and keeps the edits.
   */
  onSaveRequested?: (
    payload: DialPlanSavePayload
  ) => void | DialPlanData | Promise<void | DialPlanData>;
  /**
   * Called on the first Save in `host` submit mode when there is no dial plan
   * yet. Resolve with the new dial plan's id; later saves go to `onSaveRequested`.
   */
  onCreateRequested?: (
    payload: DialPlanCreatePayload
  ) => { dialPlanId: string } | Promise<{ dialPlanId: string }>;
  /**
   * Display mode: 'view' (read-only), 'edit', or 'preview' (static thumbnail)
   * @default 'view'
   */
  mode?: DialPlanMode;
  /** Locale strings for node labels and exits. English when omitted. */
  locale?: DialPlanLocale;
  /** Callback fired when a node is clicked (view mode) */
  onNodeClick?: (nodeId: string, node: DialPlanNode) => void;
  /** Callback fired when the dial plan starts loading */
  onLoaderStart?: () => void;
  /** Callback fired when the dial plan finishes loading */
  onLoaderEnd?: (dialPlan: DialPlanData) => void;
  /** Callback fired when there's an error */
  onLoadError?: (error: Error) => void;
  /** Callback fired after the dial plan is saved, in either submit mode (edit mode) */
  onSave?: (dialPlan: DialPlanData) => void;
  /** Callback fired when dirty state changes (edit mode) */
  onDirtyChange?: (isDirty: boolean) => void;
  /** Alias for onLoadError, used in edit mode */
  onError?: (error: Error) => void;
  /**
   * Color theme. Defaults to the instance's `appearance.theme`, else `'light'`.
   */
  theme?: 'light' | 'dark';
  /** Optional CSS class name for the container */
  className?: string;
  /** Optional inline styles for the container */
  style?: React.CSSProperties;
  /**
   * Optional callback to create a new resource when the user picks "Create
   * new …" in a target picker. Provided by the host app; resolve with the new
   * resource to select it. `options` carries per-type hints (currently
   * `notifyEligible` for voice apps) so the create dialog can skip choices
   * incompatible with the current edit context.
   */
  onCreateResource?: (
    type: ResourceType,
    options?: ListResourcesOptions
  ) => Promise<{ id: string; name: string; extension_number?: string } | undefined>;
  /**
   * Optional callback to show a resource's details, e.g. in a modal or a new
   * tab, when the user opens a selected target. Provided by the host app. After the resource may have been edited,
   * call `refreshResources()` on the ref so the nodes show its new values.
   */
  onOpenResource?: (resourceId: string) => void;
}

/** Derived config from mode — single source of truth for all mode-dependent behavior */
interface ModeConfig {
  /** Can the user modify nodes/edges/config? */
  editable: boolean;
  /** Is pan/zoom/scroll enabled? */
  interactive: boolean;
  /** Show background dots and zoom controls? */
  showChrome: boolean;
}

const MODE_CONFIGS: Record<DialPlanMode, ModeConfig> = {
  view: { editable: false, interactive: true, showChrome: true },
  edit: { editable: true, interactive: true, showChrome: true },
  preview: { editable: false, interactive: false, showChrome: false },
};

// ============================================================================
// Constants
// ============================================================================

const defaultDialPlanData: DialPlanData = {
  id: '',
  name: 'New Dial Plan',
  entry_node: '',
  nodes: [],
  created_at: '',
  updated_at: '',
};

// Node types for React Flow (from registry, shared by both modes)
const nodeTypes: NodeTypes = {
  start: StartNode,
  ...defaultRegistry.getNodeTypesMap(),
};

const edgeTypes = {
  [DIAL_PLAN_EDGE_TYPE]: SmartEdge,
};

// ============================================================================
// Resource resolution helpers
// ============================================================================

async function fetchResourceMaps(
  data: Pick<DialPlanData, 'nodes'>,
  dialstack: DialStackInstance,
  options?: { refresh?: boolean; only?: ReadonlySet<string> }
): Promise<ResourceMaps> {
  const scheduleIds = new Set<string>();
  const targetIds = new Set<string>();
  const clipIds = new Set<string>();
  const wanted = (id: string) => !options?.only || options.only.has(id);

  // Let each node type declare what resources it needs
  for (const node of data.nodes) {
    const reg = defaultRegistry.resolveType(node);
    const def = reg ? nodeDefinitions.find((d) => d.type === (reg.apiType ?? reg.type)) : null;
    def?.collectResourceIds?.(node.config as unknown as Record<string, unknown>, {
      addSchedule: (id) => {
        if (wanted(id)) scheduleIds.add(id);
      },
      addTarget: (id) => {
        if (wanted(id)) targetIds.add(id);
      },
      addAudioClip: (id) => {
        if (wanted(id)) clipIds.add(id);
      },
    });
  }

  const clipListPromise =
    clipIds.size > 0
      ? dialstack.audioClips.list().catch(() => [] as Array<{ id: string; name: string }>)
      : Promise.resolve([] as Array<{ id: string; name: string }>);

  const [schedules, clipList, ...targetResults] = await Promise.all([
    Promise.all(
      Array.from(scheduleIds).map(async (id) => {
        try {
          return await dialstack.schedules.retrieve(id);
        } catch {
          return null;
        }
      })
    ),
    clipListPromise,
    ...Array.from(targetIds).map(async (id) => {
      const resolved = await dialstack.resolveRoutingTarget(id, options);
      if (!resolved) return null;
      return {
        id: resolved.id,
        name: resolved.name || resolved.id,
        extension_number: resolved.extension_number ?? undefined,
        timeout_seconds: resolved.timeout_seconds ?? undefined,
      };
    }),
  ]);

  const scheduleMap = new Map<string, { id: string; name: string }>();
  const userMap = new Map<
    string,
    {
      id: string;
      name?: string;
      email?: string;
      extension_number?: string;
      timeout_seconds?: number;
    }
  >();
  const clipMap = new Map<string, { id: string; name: string }>();
  for (const s of schedules) if (s) scheduleMap.set(s.id, s);
  for (const t of targetResults) if (t) userMap.set(t.id, t);
  for (const c of clipList) clipMap.set(c.id, c);

  return { schedules: scheduleMap, users: userMap, audioClips: clipMap };
}

function enrichNodesWithResources(
  graphNodes: DialPlanGraphNode[],
  maps: ResourceMaps,
  locale: DialPlanLocale
): DialPlanGraphNode[] {
  return graphNodes.map((node) => {
    const reg = defaultRegistry.getByFlowType(node.type ?? '');
    const def = reg ? nodeDefinitions.find((d) => d.type === (reg.apiType ?? reg.type)) : null;
    if (def?.enrichNode) {
      return { ...node, data: def.enrichNode(node.data, maps, locale) };
    }
    return { ...node, data: { ...node.data, locale } };
  });
}

// ============================================================================
// Inner component (needs ReactFlowProvider context for edit mode)
// ============================================================================

const DialPlanInner = React.forwardRef<DialPlanHandle, DialPlanProps>(function DialPlanInner(
  {
    dialPlanId,
    submitMode,
    initialValue,
    onSaveRequested,
    onCreateRequested,
    mode = 'view',
    locale = defaultDialPlanLocale,
    onNodeClick,
    onLoaderStart,
    onLoaderEnd,
    onLoadError,
    onSave,
    onDirtyChange,
    onError,
    className,
    style,
    onCreateResource,
    onOpenResource,
  },
  ref
) {
  const { editable, interactive, showChrome } = MODE_CONFIGS[mode];
  const host = (submitMode ?? (onSaveRequested || onCreateRequested ? 'host' : 'sdk')) === 'host';
  const { dialstack } = useDialstackComponents();
  const reactFlowInstance = useReactFlow();
  const updateNodeInternals = useUpdateNodeInternals();

  // Shared state
  const [isLoading, setIsLoading] = useState(
    editable ? !!(host ? initialValue : dialPlanId) : true
  );
  const [loadError, setLoadError] = useState<Error | null>(null);

  // Edit-mode state
  const [nodes, setNodes] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChangeBase] = useEdgesState<Edge>([]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  // Set while an open config panel is showing an entry it rejected. Saving then
  // would write whatever the graph holds — for a node just added, nothing —
  // and report success, so Save stays shut until the draft is fixed or the
  // panel goes away.
  const [hasInvalidDraft, setHasInvalidDraft] = useState(false);
  // Read by load and save, which run outside a render.
  const isDirtyRef = useRef(false);
  useEffect(() => {
    isDirtyRef.current = isDirty;
    callbacksRef.current.onDirtyChange?.(isDirty);
  }, [isDirty]);
  const [dialPlanMeta, setDialPlanMeta] = useState<{ id: string; name: string } | null>(null);
  // Bumped by refreshResources so open config panels list resources again.
  const [resourcesVersion, setResourcesVersion] = useState(0);
  // Refs for current state (avoid stale closures in callbacks)
  const canvasRef = useRef<HTMLDivElement>(null);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  nodesRef.current = nodes;
  edgesRef.current = edges;

  // Refs to avoid stale closures in async load effect
  const callbacksRef = useRef({
    onLoaderStart,
    onLoaderEnd,
    onLoadError,
    onError,
    onSave,
    onDirtyChange,
    onSaveRequested,
    onCreateRequested,
  });
  callbacksRef.current = {
    onLoaderStart,
    onLoaderEnd,
    onLoadError,
    onError,
    onSave,
    onDirtyChange,
    onSaveRequested,
    onCreateRequested,
  };
  // Read by the load effect, which reruns on the value's identity fields only.
  const initialValueRef = useRef(initialValue);
  initialValueRef.current = initialValue;
  // The id a host create resolved with, so the next Save updates rather than
  // creating a second dial plan.
  const hostCreatedIdRef = useRef<string | null>(null);
  const initialGraphRef = useRef<{ nodes: Node[]; edges: Edge[] } | null>(null);
  // The id of the plan on screen, so a host's newer value for it can be told
  // from a switch to another plan.
  const loadedIdRef = useRef<string | null>(null);
  // The resources resolved at load, kept so an edit can re-derive the display
  // fields that depend on them rather than reverting to the stored config.
  const resourceMapsRef = useRef<ResourceMaps>({
    schedules: new Map(),
    users: new Map(),
    audioClips: new Map(),
  });
  // Set by handleNodesChange when a drag finishes; the dirty re-check runs in
  // an effect after the new state has committed, so the functional setNodes
  // updater can stay pure.
  const dirtyCheckPendingRef = useRef(false);
  // ---- Fetch dial plan + resolve resources (shared by view and edit modes) ----
  useEffect(() => {
    let cancelled = false;

    async function load() {
      const hostValue = host ? initialValueRef.current : undefined;
      // A host refetch of the plan being edited (its own save echoed back, or
      // another tab's) must not throw away the edit: keep it until it is saved
      // or cancelled, and take the host's value after that.
      if (hostValue && isDirtyRef.current && hostValue.id === loadedIdRef.current) return;
      hostCreatedIdRef.current = null;
      // Host mode never fetches: until the host's value arrives for an existing
      // plan, keep the loader up. The blank template would let a Save create a
      // second plan.
      if (host && !hostValue && (dialPlanId || !editable)) {
        setIsLoading(true);
        setLoadError(null);
        return;
      }
      // Edit mode with nothing to load: create mode with default template
      if (editable && !(host ? hostValue : dialPlanId)) {
        const { nodes: initNodes, edges: initEdges } = transformDialPlanToGraph(
          { ...defaultDialPlanData, name: locale.status.newDialPlan },
          defaultRegistry
        );
        if (!cancelled) {
          setNodes(initNodes as Node[]);
          setEdges(initEdges);
          initialGraphRef.current = { nodes: initNodes as Node[], edges: initEdges };
          setIsLoading(false);
        }
        return;
      }

      setIsLoading(true);
      setLoadError(null);
      callbacksRef.current.onLoaderStart?.();

      try {
        const data = hostValue ?? (await dialstack.dialPlans.retrieve(dialPlanId!));
        if (cancelled) return;

        // Resolve referenced resources (schedules, users, extensions)
        const maps = await fetchResourceMaps(data, dialstack);
        if (cancelled) return;
        resourceMapsRef.current = maps;

        // Transform to graph nodes and enrich with resolved names
        const { nodes: graphNodes, edges: graphEdges } = transformDialPlanToGraph(
          data,
          defaultRegistry
        );
        const enrichedNodes = enrichNodesWithResources(graphNodes, maps, locale);

        setNodes(enrichedNodes as Node[]);
        setEdges(graphEdges);
        initialGraphRef.current = { nodes: enrichedNodes as Node[], edges: graphEdges };
        loadedIdRef.current = data.id;
        setIsDirty(false);
        setDialPlanMeta({ id: data.id, name: data.name });

        setIsLoading(false);
        callbacksRef.current.onLoaderEnd?.(data);
      } catch (err) {
        if (!cancelled) {
          const error = err instanceof Error ? err : new Error(String(err));
          setLoadError(error);
          setIsLoading(false);
          callbacksRef.current.onLoadError?.(error);
          callbacksRef.current.onError?.(error);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- locale is stable; mode only changes UI, not data; initialValue is read through its ref
  }, [dialstack, dialPlanId, setNodes, setEdges, host, initialValue?.id, initialValue?.updated_at]);

  // ---- Edit mode: dirty tracking ----
  const updateDirty = useCallback((nextNodes: Node[], nextEdges: Edge[]) => {
    if (!initialGraphRef.current) return;
    const serialize = (ns: Node[], es: Edge[]) =>
      JSON.stringify({
        nodes: ns.map((n) => ({ id: n.id, data: n.data, position: n.position })),
        edges: es.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle,
        })),
      });
    const nextDirty =
      serialize(initialGraphRef.current.nodes, initialGraphRef.current.edges) !==
      serialize(nextNodes, nextEdges);
    setIsDirty(nextDirty);
  }, []);

  // Run a deferred dirty re-check once the post-drag-end state has committed.
  useEffect(() => {
    if (!dirtyCheckPendingRef.current) return;
    dirtyCheckPendingRef.current = false;
    updateDirty(nodes, edges);
  }, [nodes, edges, updateDirty]);

  // Wrap onEdgesChange to track dirty state on edge removals
  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      onEdgesChangeBase(changes);
      if (changes.some((c) => c.type === 'remove')) {
        // Edges are updated asynchronously by onEdgesChangeBase; use a microtask to read the ref
        queueMicrotask(() => updateDirty(nodesRef.current, edgesRef.current));
      }
    },
    [onEdgesChangeBase, updateDirty]
  );

  // ---- Edit mode: delete node (shared by config panel and keyboard) ----
  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      const next = nodesRef.current
        .filter((n) => n.id !== nodeId)
        .map((n) => {
          const originalNode = n.data?.originalNode as Record<string, unknown> | undefined;
          if (!originalNode) return n;
          const config = originalNode.config as Record<string, unknown> | undefined;
          if (!config) return n;
          const updatedConfig = { ...config };
          let changed = false;
          for (const key of Object.keys(updatedConfig)) {
            if (updatedConfig[key] === nodeId) {
              updatedConfig[key] = undefined;
              changed = true;
            }
          }
          if (!changed) return n;
          return {
            ...n,
            data: { ...n.data, originalNode: { ...originalNode, config: updatedConfig } },
          };
        });
      const nextEdges = edgesRef.current.filter((e) => e.source !== nodeId && e.target !== nodeId);
      setNodes(next);
      setEdges(nextEdges);
      updateDirty(next, nextEdges);
      if (selectedNodeId === nodeId) setSelectedNodeId(null);
    },
    [setNodes, setEdges, selectedNodeId, updateDirty]
  );

  // ---- Edit mode: handle node changes (drag, select, delete, etc.) ----
  const handleNodesChange = useCallback(
    (changes: NodeChange[]) => {
      // Handle delete-key removals for non-start nodes (batch-safe)
      const removalIds = new Set(
        changes
          .filter((c) => c.type === 'remove' && 'id' in c && c.id !== '__start__')
          .map((c) => ('id' in c ? (c as { id: string }).id : ''))
      );
      if (removalIds.size > 0) {
        const next = nodesRef.current
          .filter((n) => !removalIds.has(n.id))
          .map((n) => {
            const originalNode = n.data?.originalNode as Record<string, unknown> | undefined;
            if (!originalNode) return n;
            const config = originalNode.config as Record<string, unknown> | undefined;
            if (!config) return n;
            const updatedConfig = { ...config };
            let changed = false;
            for (const key of Object.keys(updatedConfig)) {
              if (
                typeof updatedConfig[key] === 'string' &&
                removalIds.has(updatedConfig[key] as string)
              ) {
                updatedConfig[key] = undefined;
                changed = true;
              }
            }
            if (!changed) return n;
            return {
              ...n,
              data: { ...n.data, originalNode: { ...originalNode, config: updatedConfig } },
            };
          });
        const nextEdges = edgesRef.current.filter(
          (e) => !removalIds.has(e.source) && !removalIds.has(e.target)
        );
        setNodes(next);
        setEdges(nextEdges);
        updateDirty(next, nextEdges);
        if (selectedNodeId && removalIds.has(selectedNodeId)) setSelectedNodeId(null);
      }

      const filtered = changes.filter(
        (c) => c.type !== 'remove' && !(c.type === 'position' && 'id' in c && c.id === '__start__')
      );
      if (filtered.length === 0) return;
      if (filtered.some((c) => c.type === 'position' && !c.dragging)) {
        dirtyCheckPendingRef.current = true;
      }
      // Functional updater composes with any in-flight setNodes calls (e.g.,
      // the post-drop re-centering shift) so they don't get clobbered when
      // React Flow's measurement dispatches arrive in the same frame.
      setNodes((prev) => applyNodeChanges(filtered, prev));
    },
    [setNodes, setEdges, updateDirty, selectedNodeId]
  );

  // ---- Edit mode: add node ----
  const handleAddNode = useCallback(
    (
      type: string,
      position?: { x: number; y: number },
      grabFraction?: { x: number; y: number }
    ) => {
      const reg = defaultRegistry.get(type);
      if (!reg) return;

      const id = `${type}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      let pos = position;
      if (!pos) {
        // Place at the center of the visible canvas viewport
        const rect = canvasRef.current?.getBoundingClientRect();
        const centerX = rect ? rect.left + rect.width / 2 : 400;
        const centerY = rect ? rect.top + rect.height / 2 : 300;
        pos = reactFlowInstance.screenToFlowPosition({ x: centerX, y: centerY });
      }
      const originalNode = { id, type: reg.apiType ?? type, config: { ...reg.defaultConfig } };
      const data = reg.toFlowNode(originalNode as unknown as DialPlanNode);
      const newNode: Node = { id, type: reg.flowType, position: pos, data, selected: true };

      setNodes((prev) => {
        const next = prev.map((n) => (n.selected ? { ...n, selected: false } : n));
        next.push(newNode);
        updateDirty(next, edgesRef.current);
        return next;
      });
      setSelectedNodeId(id);

      // After the node mounts and React Flow measures it, shift its position so
      // the cursor lands at the same fractional spot on the canvas node where
      // it was grabbed on the palette item (palette and canvas sizes differ).
      if (grabFraction) {
        const dropPos = pos;
        requestAnimationFrame(() => {
          const el = canvasRef.current?.querySelector(
            `[data-id="${CSS.escape(id)}"]`
          ) as HTMLElement | null;
          if (!el) return;
          const w = el.offsetWidth;
          const h = el.offsetHeight;
          if (!w || !h) return;
          setNodes((prev) =>
            prev.map((n) =>
              n.id === id
                ? {
                    ...n,
                    position: {
                      x: dropPos.x - grabFraction.x * w,
                      y: dropPos.y - grabFraction.y * h,
                    },
                  }
                : n
            )
          );
        });
      }
    },
    [reactFlowInstance, setNodes, updateDirty]
  );

  // ---- Edit mode: drag/drop ----
  const handleDrop = useCallback(
    (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      const type = event.dataTransfer.getData('application/reactflow');
      if (!type) return;
      const [fxStr, fyStr] = event.dataTransfer
        .getData('application/reactflow-grab-frac')
        .split(',');
      const grabFraction = { x: Number(fxStr), y: Number(fyStr) };
      const dropFlow = reactFlowInstance.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      handleAddNode(type, dropFlow, grabFraction);
    },
    [reactFlowInstance, handleAddNode]
  );

  const handleDragOver = useCallback((event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  }, []);

  // ---- Edit mode: connect edges ----
  const handleConnect = useCallback(
    (connection: Connection) => {
      const newEdge: Edge = {
        id: `${connection.source}-${connection.sourceHandle ?? ''}->${connection.target}`,
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle ?? undefined,
        targetHandle: connection.targetHandle ?? undefined,
        type: DIAL_PLAN_EDGE_TYPE,
        markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: '#94a3b8' },
      };
      setEdges((prev) => {
        const filtered = prev.filter(
          (e) =>
            !(
              e.source === connection.source &&
              (e.sourceHandle ?? null) === (connection.sourceHandle ?? null)
            )
        );
        const next = [...filtered, newEdge];
        updateDirty(nodesRef.current, next);
        return next;
      });
    },
    [setEdges, updateDirty]
  );

  // ---- Edit mode: reconnect (drag existing edge endpoint to a different node) ----
  const handleReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      setEdges((prev) => {
        const filtered = prev.filter(
          (e) =>
            e.id !== oldEdge.id &&
            !(
              e.source === newConnection.source &&
              (e.sourceHandle ?? null) === (newConnection.sourceHandle ?? null)
            )
        );
        const reconnected: Edge = {
          id: `${newConnection.source}-${newConnection.sourceHandle ?? ''}->${newConnection.target}`,
          source: newConnection.source,
          target: newConnection.target,
          sourceHandle: newConnection.sourceHandle ?? undefined,
          targetHandle: newConnection.targetHandle ?? undefined,
          type: DIAL_PLAN_EDGE_TYPE,
          markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: '#94a3b8' },
        };
        const next = [...filtered, reconnected];
        updateDirty(nodesRef.current, next);
        return next;
      });
    },
    [setEdges, updateDirty]
  );

  // ---- Edit mode: connection validation ----
  // Cycles through multiple nodes are allowed. Direct self-loops require
  // the source node's registration to opt in via `allowSelfLoop`.
  const isValidConnection = useCallback(
    (conn: { source: string | null; target: string | null }) => {
      if (!conn.source || !conn.target || conn.source !== conn.target) return true;
      const node = nodesRef.current.find((n) => n.id === conn.source);
      const reg = defaultRegistry.getByFlowType((node?.type as string) ?? '');
      return reg?.allowSelfLoop === true;
    },
    [nodesRef]
  );

  // ---- Edit mode: config panel ----
  const handleConfigChange = useCallback(
    (
      nodeId: string,
      configUpdates: Record<string, unknown>,
      displayUpdates?: Record<string, unknown>
    ) => {
      setNodes((prev) => {
        const next = prev.map((n) => {
          if (n.id !== nodeId) return n;
          const data = nodeDataAfterConfigChange({
            flowType: n.type ?? '',
            data: n.data as Record<string, unknown>,
            configUpdates,
            displayUpdates,
            maps: resourceMapsRef.current,
            locale,
          });
          return data ? { ...n, data } : n;
        });
        updateDirty(next, edgesRef.current);
        return next;
      });
      const changed = nodesRef.current.find((n) => n.id === nodeId);
      const reg = defaultRegistry.getByFlowType(changed?.type ?? '');
      // Drop the edge of any exit the new config hides, rather than leave it
      // dangling off a handle that is gone.
      if (reg) {
        const original = changed?.data.originalNode as DialPlanNode | undefined;
        const hidden = hiddenExitIds(reg, {
          ...(original?.config as unknown as Record<string, unknown>),
          ...configUpdates,
        });
        if (hidden.size > 0) {
          setEdges((prev) => {
            const kept = prev.filter(
              (e) => !(e.source === nodeId && hidden.has(e.sourceHandle ?? ''))
            );
            if (kept.length === prev.length) return prev;
            updateDirty(nodesRef.current, kept);
            return kept;
          });
        }
      }
      // Let the node definition handle config change side-effects
      const def = reg ? nodeDefinitions.find((d) => d.type === (reg.apiType ?? reg.type)) : null;
      def?.onConfigChange?.(nodeId, configUpdates, {
        setEdges,
        updateNodeInternals,
        nodesRef,
        updateDirty,
      });
      const pickedTargetId = readRef(configUpdates, 'target');
      if (pickedTargetId) {
        requestAnimationFrame(() => updateNodeInternals(nodeId));
      }
      // A target picked in the panel was not referenced when the plan loaded,
      // so resolve its display metadata and any ladder cap used by an active
      // override, then enrich the node again. The lookup caches and never throws.
      if (pickedTargetId && !resourceMapsRef.current.users.has(pickedTargetId)) {
        void dialstack.resolveRoutingTarget(pickedTargetId).then((resolved) => {
          if (!resolved) return;
          resourceMapsRef.current.users.set(pickedTargetId, {
            id: resolved.id,
            name: resolved.name || resolved.id,
            extension_number: resolved.extension_number ?? undefined,
            timeout_seconds: resolved.timeout_seconds ?? undefined,
          });
          setNodes((prev) =>
            prev.map((n) =>
              n.id === nodeId
                ? {
                    ...n,
                    data: enrichNodeData(
                      n.type ?? '',
                      n.data as Record<string, unknown>,
                      resourceMapsRef.current,
                      locale
                    ),
                  }
                : n
            )
          );
        });
      }
    },
    [dialstack, setNodes, setEdges, updateDirty, updateNodeInternals]
  );

  // ---- Edit mode: auto layout ----
  const handleAutoLayout = useCallback(() => {
    const { nodes: laid, edges: laidEdges } = applyAutoLayout(nodes as DialPlanGraphNode[], edges);
    setNodes(laid as Node[]);
    setEdges(laidEdges);
    updateDirty(laid as Node[], laidEdges);
    requestAnimationFrame(() => reactFlowInstance.fitView({ padding: 0.2 }));
  }, [nodes, edges, setNodes, setEdges, updateDirty, reactFlowInstance]);

  // ---- Edit mode: resource listing for config panels ----
  const listResources: ConfigPanelProps['listResources'] = useCallback(
    async (type, options) => {
      try {
        const expand = { expand: ['extensions'] as string[] };
        switch (type) {
          case 'schedule':
            return await dialstack.schedules.list();
          case 'user':
            return (await dialstack.users.list(expand)).map((u) => ({
              id: u.id,
              name: u.name || locale.combobox.noName,
              extension_number: u.extensions?.data?.[0]?.number,
            }));
          case 'ring_group':
            return await dialstack.ringGroups.list(expand);
          case 'queue':
            return await dialstack.queues.list({ expand: expand.expand });
          case 'dial_plan': {
            const all = await dialstack.dialPlans.list(expand);
            const currentId = dialPlanMeta?.id ?? dialPlanId;
            return all.filter((p) => p.id !== currentId);
          }
          case 'voice_app': {
            const all = await dialstack.voiceApps.list(expand);
            if (!options?.notifyEligible) return all;
            // Notify-mode picker: AI-agent voice apps can't be a notify target
            // (backend rejects at save time). The voice apps list has no
            // type/backing field, so cross-reference against /v1/ai-agents to
            // identify which voice apps are owned by an AI agent.
            try {
              const agents = await dialstack.aiAgents.list();
              const aiBacked = new Set(agents.map((a) => a.voice_app_id));
              return all.filter((va) => !aiBacked.has(va.id));
            } catch {
              return all;
            }
          }
          case 'shared_voicemail':
            return await dialstack.sharedVoicemailBoxes.list();
          case 'audio_clip':
            return await dialstack.audioClips.list();
          case 'phone_number': {
            // Same list a user picks an outbound caller ID from: only numbers
            // the platform will present, since the API refuses any other.
            // Every page: the filter runs client-side, so one page could hide
            // the number a saved plan names.
            const numbers = await dialstack.fetchAllPages<DIDItem>((opts) =>
              dialstack.phoneNumbers.list(opts)
            );
            return numbers
              .filter((n) => n.status === 'active' && n.outbound_enabled)
              .sort((a, b) => a.phone_number.localeCompare(b.phone_number))
              .map((n) => ({
                id: n.id,
                name: n.caller_id_name
                  ? `${formatPhoneForDisplay(n.phone_number)} · ${n.caller_id_name}`
                  : formatPhoneForDisplay(n.phone_number),
              }));
          }
          default:
            return [];
        }
      } catch {
        return [];
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resourcesVersion forces a refetch
    [dialstack, dialPlanId, dialPlanMeta, locale, resourcesVersion]
  );

  // ---- Re-resolve referenced resources after the host edited one ----
  const refreshResources = useCallback(
    async (resourceIds?: string[]) => {
      const toPlanNodes = (ns: Node[], es: Edge[]) =>
        transformGraphToDialPlan(ns, es, defaultRegistry).nodes as DialPlanData['nodes'];
      const saved = initialGraphRef.current;
      // Include the saved graph's references so a target removed since the last
      // save still resolves for the dirty comparison below.
      const referenced = [
        ...toPlanNodes(nodesRef.current, edgesRef.current),
        ...(saved ? toPlanNodes(saved.nodes, saved.edges) : []),
      ];
      const fresh = await fetchResourceMaps({ nodes: referenced }, dialstack, {
        refresh: true,
        only: resourceIds ? new Set(resourceIds) : undefined,
      });
      // Merge rather than replace: entries outside `resourceIds` were not
      // refetched, and one whose refetch failed keeps its last known values.
      const prev = resourceMapsRef.current;
      const maps: ResourceMaps = {
        schedules: new Map([...prev.schedules, ...fresh.schedules]),
        users: new Map([...prev.users, ...fresh.users]),
        audioClips: new Map([...prev.audioClips, ...fresh.audioClips]),
      };
      resourceMapsRef.current = maps;
      const reenrich = (ns: Node[]) =>
        ns.map((n) => ({
          ...n,
          data: enrichNodeData(n.type ?? '', n.data as Record<string, unknown>, maps, locale),
        }));
      // The saved graph is re-enriched too: dirty tracking compares node data,
      // and a rename elsewhere is not an unsaved change to this plan. Read it
      // after the fetch, since a save may have replaced it in the meantime.
      const latest = initialGraphRef.current;
      if (latest) initialGraphRef.current = { ...latest, nodes: reenrich(latest.nodes) };
      setNodes((ns) => reenrich(ns));
      setResourcesVersion((v) => v + 1);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- locale is stable
    [dialstack, setNodes]
  );

  // ---- Edit mode: save ----
  const saveThroughHost = useCallback(
    async (payload: DialPlanSavePayload): Promise<DialPlanData> => {
      const { onSaveRequested: save, onCreateRequested: create } = callbacksRef.current;
      const base = initialValueRef.current;
      const existingId = hostCreatedIdRef.current ?? base?.id;
      if (existingId) {
        if (!save) throw new Error('No onSaveRequested handler in host mode');
        const stored = await save(payload);
        return (
          stored ??
          ({ ...defaultDialPlanData, ...base, ...payload, id: existingId } as DialPlanData)
        );
      }
      if (!create) throw new Error('No onCreateRequested handler in host mode');
      const name = locale.status.newDialPlan;
      const { dialPlanId: id } = await create({ name, ...payload });
      hostCreatedIdRef.current = id;
      return { ...defaultDialPlanData, ...payload, name, id } as DialPlanData;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- locale is stable
    []
  );

  const handleSave = useCallback(async () => {
    try {
      // Without the host's value an existing plan has nothing to save over, and
      // saving the blank template would create a second plan.
      if (host && dialPlanId && !initialValueRef.current) {
        throw new Error('The dial plan has not loaded yet');
      }
      const currentNodes = nodesRef.current;
      const currentEdges = edgesRef.current;
      const payload = transformGraphToDialPlan(currentNodes, currentEdges, defaultRegistry);
      const saved = host
        ? await saveThroughHost(payload)
        : dialPlanId
          ? await dialstack.dialPlans.update(dialPlanId, payload)
          : await dialstack.dialPlans.create({ name: locale.status.newDialPlan, ...payload });
      initialGraphRef.current = { nodes: [...currentNodes], edges: [...currentEdges] };
      setIsDirty(false);
      callbacksRef.current.onDirtyChange?.(false);
      callbacksRef.current.onSave?.(saved as DialPlanData);
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      // Parse API error path (e.g. "/nodes/3/config/schedule_id: ...") to select the node
      const errorPayload = error.message.includes('/nodes/')
        ? transformGraphToDialPlan(nodesRef.current, edgesRef.current, defaultRegistry)
        : null;
      if (errorPayload) {
        const nodeMatch = error.message.match(/^\/nodes\/(\d+)\//);
        if (nodeMatch?.[1]) {
          const node = errorPayload.nodes[parseInt(nodeMatch[1], 10)];
          if (node) setSelectedNodeId(node.id);
        }
      }
      callbacksRef.current.onError?.(
        new Error(formatValidationError(error.message, errorPayload?.nodes))
      );
      throw err;
    }
  }, [dialstack, dialPlanId, host, saveThroughHost]);

  useImperativeHandle(ref, () => ({ save: handleSave, refreshResources }), [
    handleSave,
    refreshResources,
  ]);

  // ---- Edit mode: node click opens config ----
  const handleEditNodeClick = useCallback((_event: React.MouseEvent, node: Node) => {
    if (node.id === '__start__') return;
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
  }, []);

  // ---- Edit mode: edge click opens edge panel ----
  const handleEdgeClick = useCallback((_event: React.MouseEvent, edge: Edge) => {
    setSelectedEdgeId(edge.id);
    setSelectedNodeId(null);
  }, []);

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      const nextEdges = edgesRef.current.filter((e) => e.id !== edgeId);
      setEdges(nextEdges);
      updateDirty(nodesRef.current, nextEdges);
      setSelectedEdgeId(null);
    },
    [setEdges, updateDirty]
  );

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
  }, []);

  // ---- View mode: node click callback ----
  const handleViewNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      if (!onNodeClick) return;
      if (node.id === '__start__') return;
      const originalNode = (node.data as Record<string, unknown>)?.originalNode as
        DialPlanNode | undefined;
      if (originalNode) onNodeClick(node.id, originalNode);
    },
    [onNodeClick]
  );

  // Selected node/edge for config panel (edit mode)
  const selectedNode = selectedNodeId ? nodes.find((n) => n.id === selectedNodeId) : null;
  const selectedReg = selectedNode ? defaultRegistry.getByFlowType(selectedNode.type ?? '') : null;
  const selectedEdge = selectedEdgeId ? edges.find((e) => e.id === selectedEdgeId) : null;
  const panelOpen = !!(selectedNode && selectedReg) || !!selectedEdge;

  // ---- Shared loading/error states ----
  if (isLoading) {
    return (
      <div
        className={`ds-dial-plan-viewer ds-dial-plan-viewer--loading ${className || ''}`}
        style={style}
      >
        <div className="ds-dial-plan-viewer__loading">
          <div className="ds-dial-plan-viewer__spinner" />
          <span>{locale.status.loading}</span>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        className={`ds-dial-plan-viewer ds-dial-plan-viewer--error ${className || ''}`}
        style={style}
      >
        <div className="ds-dial-plan-viewer__error">
          <span>{locale.status.loadError}</span>
          <span className="ds-dial-plan-viewer__error-message">{loadError.message}</span>
        </div>
      </div>
    );
  }

  // No data (view mode with no nodes loaded)
  if (!editable && nodes.length === 0) {
    return (
      <div
        className={`ds-dial-plan-viewer ds-dial-plan-viewer--empty ${className || ''}`}
        style={style}
      >
        <div className="ds-dial-plan-viewer__empty">
          <span>{locale.status.notFound}</span>
        </div>
      </div>
    );
  }

  const canvas = (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={editable ? handleNodesChange : undefined}
      onEdgesChange={editable ? onEdgesChange : undefined}
      onConnect={editable ? handleConnect : undefined}
      onReconnect={editable ? handleReconnect : undefined}
      onEdgeClick={editable ? handleEdgeClick : undefined}
      isValidConnection={editable ? isValidConnection : undefined}
      edgesReconnectable={editable}
      onNodeClick={editable ? handleEditNodeClick : onNodeClick ? handleViewNodeClick : undefined}
      onPaneClick={editable ? handlePaneClick : undefined}
      nodesDraggable={editable}
      nodesConnectable={editable}
      elementsSelectable={editable}
      selectionOnDrag={false}
      selectNodesOnDrag={false}
      panOnDrag={interactive}
      // Keep false even when interactive: xyflow gives panOnScroll wheel precedence over zoomOnScroll, so gating this on `interactive` would re-break wheel-zoom.
      panOnScroll={false}
      zoomOnScroll={interactive}
      zoomOnPinch={interactive}
      zoomOnDoubleClick={interactive}
      preventScrolling={interactive}
      connectionLineType={ConnectionLineType.SmoothStep}
      selectionKeyCode={null}
      multiSelectionKeyCode={null}
      deleteKeyCode={editable ? ['Backspace', 'Delete'] : null}
      fitView
      fitViewOptions={{
        padding: interactive ? 0.2 : 0.15,
        minZoom: interactive ? 0.5 : 0,
        maxZoom: 1.5,
      }}
      minZoom={interactive ? 0.3 : 0}
      maxZoom={2}
      defaultEdgeOptions={{
        type: DIAL_PLAN_EDGE_TYPE,
        animated: false,
        markerEnd: { type: MarkerType.ArrowClosed, width: 12, height: 12, color: '#94a3b8' },
      }}
      proOptions={{ hideAttribution: true }}
    >
      {showChrome && <Background gap={20} size={1} />}
      {showChrome && <Controls showInteractive={false} />}
      {editable && (
        <EditorToolbar
          onAutoLayout={handleAutoLayout}
          onSave={() => {
            handleSave().catch(() => {});
          }}
          isDirty={isDirty}
          hasInvalidDraft={hasInvalidDraft}
        />
      )}
    </ReactFlow>
  );

  return (
    <div
      className={`ds-dial-plan-editor ${mode === 'preview' ? 'ds-dial-plan-editor--preview' : ''} ${className || ''}`}
      style={style}
    >
      {editable && (
        <div className="ds-dial-plan-node-library-wrapper">
          <NodeLibrary registry={defaultRegistry} onAddNode={handleAddNode} />
        </div>
      )}
      <div
        ref={canvasRef}
        className="ds-dial-plan-editor__canvas"
        onDrop={editable ? handleDrop : undefined}
        onDragOver={editable ? handleDragOver : undefined}
      >
        {canvas}
      </div>
      {editable && (
        <div
          className={`ds-dial-plan-config-panel-wrapper${panelOpen ? ' ds-dial-plan-config-panel-wrapper--open' : ''}`}
        >
          {selectedNode && selectedReg && (
            <NodeConfigPanel
              node={selectedNode as { id: string; type: string; data: Record<string, unknown> }}
              registration={selectedReg}
              onConfigChange={handleConfigChange}
              onInvalidDraftChange={setHasInvalidDraft}
              onDelete={handleDeleteNode}
              onClose={() => {
                setSelectedNodeId(null);
                setNodes((prev) => prev.map((n) => (n.selected ? { ...n, selected: false } : n)));
              }}
              listResources={listResources}
              onCreateResource={onCreateResource}
              onOpenResource={onOpenResource}
              locale={locale}
            />
          )}
          {selectedEdge && (
            <div className="ds-dial-plan-config-panel">
              <div className="ds-dial-plan-config-panel__header">
                <span className="ds-dial-plan-config-panel__header-icon">
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M4 8h8v8h8" />
                    <polyline points="17 13 20 16 17 19" />
                  </svg>
                </span>
                <span className="ds-dial-plan-config-panel__header-label">
                  {locale.panel.connection}
                </span>
                <button
                  type="button"
                  className="ds-dial-plan-config-panel__delete"
                  onClick={() => handleDeleteEdge(selectedEdge.id)}
                  title={locale.panel.delete_}
                >
                  {trashIcon}
                </button>
                <button
                  type="button"
                  className="ds-dial-plan-config-panel__close"
                  onClick={() => {
                    setSelectedEdgeId(null);
                    setEdges((prev) =>
                      prev.map((e) => (e.selected ? { ...e, selected: false } : e))
                    );
                  }}
                  title={locale.panel.close}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
              <div className="ds-dial-plan-config-panel__body">
                <div className="ds-dial-plan-config-field">
                  <span className="ds-dial-plan-config-field__label">{locale.panel.from}</span>
                  <span className="ds-dial-plan-edge-panel__value">
                    {(() => {
                      const n = nodes.find((n) => n.id === selectedEdge.source);
                      const reg = n ? defaultRegistry.getByFlowType(n.type ?? '') : null;
                      const name = reg?.label ?? n?.type ?? selectedEdge.source;
                      return name.charAt(0).toUpperCase() + name.slice(1);
                    })()}
                  </span>
                </div>
                {selectedEdge.sourceHandle && (
                  <div className="ds-dial-plan-config-field">
                    <span className="ds-dial-plan-config-field__label">{locale.panel.exit}</span>
                    <span className="ds-dial-plan-edge-panel__value">
                      {(() => {
                        const handle = selectedEdge.sourceHandle;
                        const srcNode = nodes.find((n) => n.id === selectedEdge.source);
                        const srcReg = srcNode
                          ? defaultRegistry.getByFlowType(srcNode.type ?? '')
                          : null;
                        const def = srcReg
                          ? nodeDefinitions.find((d) => d.type === (srcReg.apiType ?? srcReg.type))
                          : null;
                        return (
                          def?.resolveExitLabel?.(handle) ??
                          srcReg?.exits.find((e) => e.id === handle)?.label ??
                          handle
                        );
                      })()}
                    </span>
                  </div>
                )}
                <div className="ds-dial-plan-config-field">
                  <span className="ds-dial-plan-config-field__label">{locale.panel.to}</span>
                  <span className="ds-dial-plan-edge-panel__value">
                    {(() => {
                      const n = nodes.find((n) => n.id === selectedEdge.target);
                      const reg = n ? defaultRegistry.getByFlowType(n.type ?? '') : null;
                      const name = reg?.label ?? n?.type ?? selectedEdge.target;
                      return name.charAt(0).toUpperCase() + name.slice(1);
                    })()}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

// ============================================================================
// Public component
// ============================================================================

/**
 * DialPlan renders a dial plan as an interactive flow diagram.
 *
 * @example
 * ```tsx
 * // View mode (default)
 * <DialPlan dialPlanId="dp_01abc" />
 *
 * // Edit mode
 * <DialPlan dialPlanId="dp_01abc" mode="edit" onSave={(plan) => console.log(plan)} />
 *
 * // Preview mode (static thumbnail for card lists)
 * <DialPlan dialPlanId="dp_01abc" mode="preview" />
 *
 * // Create mode
 * <DialPlan mode="edit" onSave={(plan) => console.log(plan)} />
 * ```
 */
const dialPlanStylesheets = [xyflowStyles, dialPlanStyles];

export const DialPlan = React.forwardRef<DialPlanHandle, DialPlanProps>((props, ref) => {
  const { dialstack } = useDialstackComponents();
  useReportComponent('dial-plan');
  const appearance = useAppearance(dialstack);
  const instanceTheme = appearance?.theme === 'dark' ? 'dark' : 'light';
  const theme = props.theme ?? instanceTheme;

  return (
    <ShadowContainer
      stylesheets={dialPlanStylesheets}
      className={props.className}
      style={{ width: '100%', height: '100%', flex: 1, minHeight: 0, ...props.style }}
    >
      <div
        data-theme={theme}
        style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}
      >
        <ReactFlowProvider>
          <DialPlanInner ref={ref} {...props} />
        </ReactFlowProvider>
      </div>
    </ShadowContainer>
  );
});

DialPlan.displayName = 'DialPlan';
