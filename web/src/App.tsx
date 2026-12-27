import {
  Background,
  ConnectionLineType,
  Controls,
  MiniMap,
  ReactFlow,
  addEdge,
  type Connection,
  type Edge,
  type EdgeChange,
  type IsValidConnection,
  type NodeChange,
  type ReactFlowInstance,
  type Viewport,
} from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { catalog, catalogByType, defaultParameters, typeColors } from './catalog';
import { NodeCard, type EditorNode } from './components/NodeCard';
import { VisualGroupCard, type VisualGroupNode } from './components/VisualGroupCard';
import { addVisualMembers, createVisualGroup, groupBounds, groupNodeId, moveVisualGroup,
  normalizeVisualGroups, projectVisualGroups, removeVisualMembers, sameExecutionGraph,
  ungroupedSelection } from './visualGroups';
import { Preview } from './components/Preview';
import { viewerLayers } from './meshViewer';
import { defaultGraph } from './defaultGraph';
import { downloadGraph, downloadRuntimeArchive, downloadRuntimeValue } from './export';
import { connectionAllowed, expandSelectionByConnections, migrateFrustum, migrateGradientMath } from './graph';
import { createRepeatGroup, expandRepeatGroups, extendRepeatGroup, MAX_REPEAT_COUNT, repeatGroupForNode } from './repeat';
import { RuntimeClient } from './runtime/client';
import type {
  Diagnostic,
  EvaluationEvent,
  GraphDocument,
  GraphEdgeDocument,
  GraphNodeDocument,
  NodeTiming,
  RuntimeValue,
  VisualGroupDocument,
} from './types';

type CanvasNode = EditorNode | VisualGroupNode;
const nodeTypes = { shade: NodeCard, visualGroup: VisualGroupCard };
type AnnotationDraft = { kind: 'node' | 'group'; id: string; label: string; comment: string };

function cloneGraph(document: GraphDocument): GraphDocument {
  return structuredClone(document);
}

function flowEdge(edge: GraphEdgeDocument, selected: boolean): Edge {
  return {
    id: edge.id,
    source: edge.from.node,
    sourceHandle: edge.from.port,
    target: edge.to.node,
    targetHandle: edge.to.port,
    type: 'default',
    selected,
    reconnectable: true,
    interactionWidth: 20,
  };
}

function graphFromFile(file: File): Promise<GraphDocument> {
  return file.text().then((text) => {
    const value = JSON.parse(text) as Partial<GraphDocument>;
    if (value.schemaVersion !== 1 || !Array.isArray(value.nodes) || !Array.isArray(value.edges))
      throw new Error('This is not a Shade graph schemaVersion 1 document');
    const document = value as GraphDocument;
    for (const node of document.nodes) {
      migrateFrustum(node);
      migrateGradientMath(node);
      if (typeof node.label !== 'string') delete node.label;
      if (typeof node.comment !== 'string') delete node.comment;
      if (node.type === 'gradient/Offset' && 'offset' in node.parameters) {
        node.parameters.offset_x = node.parameters.offset;
        node.parameters.offset_y = 0;
        delete node.parameters.offset;
      }
      if (node.type === 'gradient/PNG') {
        const data = String(node.parameters.png_data ?? '');
        const match = /^(\d+)x(\d+)(?:x4)?:/.exec(data);
        if (node.parameters.scale === undefined && match) {
          const imageWidth = Number(match[1]);
          const imageHeight = Number(match[2]);
          if (imageWidth > 0 && imageHeight > 0) {
            if (typeof node.parameters.width === 'number') node.parameters.scale = node.parameters.width / imageWidth;
            else if (typeof node.parameters.height === 'number') node.parameters.scale = node.parameters.height / imageHeight;
          }
        }
        node.parameters.scale ??= 1;
        delete node.parameters.width;
        delete node.parameters.height;
      }
    }
    document.visualGroups = normalizeVisualGroups(document);
    return document;
  });
}

export default function App() {
  const runtime = useRef<RuntimeClient | null>(null);
  const flowInstance = useRef<ReactFlowInstance<CanvasNode> | null>(null);
  const graphPanel = useRef<HTMLElement>(null);
  const documentRef = useRef<GraphDocument>(cloneGraph(defaultGraph));
  const revision = useRef(0);
  const history = useRef<GraphDocument[]>([]);
  const future = useRef<GraphDocument[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const paletteSearch = useRef<HTMLInputElement>(null);
  const copiedSubgraph = useRef<{ nodes: GraphNodeDocument[]; edges: GraphEdgeDocument[]; visualGroups: VisualGroupDocument[] } | undefined>(undefined);
  const dragStartDocument = useRef<GraphDocument | undefined>(undefined);
  const reconnectSuccessful = useRef(true);

  const [document, setDocumentState] = useState(documentRef.current);
  const [evaluation, setEvaluation] = useState<EvaluationEvent>();
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [runningNodes, setRunningNodes] = useState<Set<string>>(new Set());
  const [runtimeError, setRuntimeError] = useState('');
  const [search, setSearch] = useState('');
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
  const [selectedEdgeIds, setSelectedEdgeIds] = useState<Set<string>>(new Set());
  const [annotation, setAnnotation] = useState<AnnotationDraft>();
  const [nodeMeasurements, setNodeMeasurements] = useState(new Map<string, {
    type: string;
    width: number;
    height: number;
  }>());
  const [status, setStatus] = useState('Starting runtime…');
  const [frame, setFrame] = useState(0);
  const [frameCount, setFrameCount] = useState(120);
  const [fps, setFps] = useState(30);
  const [variation, setVariation] = useState(0);
  const [variationCount, setVariationCount] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [previewWidth, setPreviewWidth] = useState<number>();
  const renderContext = useRef({
    timeSeconds: 0, durationSeconds: 4, progress: 0,
    frame: 0, frameCount: 120, variationIndex: 0, variationCount: 1,
  });

  const setDocument = useCallback((next: GraphDocument) => {
    documentRef.current = next;
    setDocumentState(next);
  }, []);

  const remember = useCallback((current: GraphDocument) => {
    history.current.push(cloneGraph(current));
    if (history.current.length > 100) history.current.shift();
    future.current = [];
  }, []);

  const commitVisual = useCallback((next: GraphDocument) => {
    if (next === documentRef.current) return;
    remember(documentRef.current);
    setDocument(next);
  }, [remember, setDocument]);

  const editAnnotation = useCallback((kind: AnnotationDraft['kind'], id: string) => {
    const current = documentRef.current;
    const target = kind === 'node' ? current.nodes.find((node) => node.id === id)
      : current.visualGroups?.find((group) => group.id === id);
    if (target) setAnnotation({ kind, id, label: target.label ?? '', comment: target.comment ?? '' });
  }, []);
  const editNodeAnnotation = useCallback((id: string) => editAnnotation('node', id), [editAnnotation]);
  const editGroupAnnotation = useCallback((id: string) => editAnnotation('group', id), [editAnnotation]);

  const saveAnnotation = useCallback(() => {
    if (!annotation) return;
    const next = cloneGraph(documentRef.current);
    const target = annotation.kind === 'node' ? next.nodes.find((node) => node.id === annotation.id)
      : next.visualGroups?.find((group) => group.id === annotation.id);
    if (target) {
      const label = annotation.label.trim();
      const comment = annotation.comment.trim();
      if (annotation.kind === 'group') target.label = label || 'Group';
      else if (label) target.label = label;
      else delete target.label;
      if (comment) target.comment = comment;
      else delete target.comment;
      commitVisual(next);
    }
    setAnnotation(undefined);
  }, [annotation, commitVisual]);

  const groupSelection = useCallback(() => {
    const id = crypto.randomUUID();
    const next = createVisualGroup(documentRef.current, selectedNodeIds, id);
    if (next === documentRef.current) return;
    commitVisual(next);
    editGroupAnnotation(id);
  }, [selectedNodeIds, commitVisual, editGroupAnnotation]);

  const toggleGroup = useCallback((id: string) => {
    const current = documentRef.current;
    const group = current.visualGroups?.find((candidate) => candidate.id === id);
    if (!group) return;
    commitVisual({ ...current, visualGroups: current.visualGroups?.map((candidate) =>
      candidate.id === id ? { ...candidate, collapsed: !candidate.collapsed } : candidate) });
    if (!group.collapsed) {
      setSelectedNodeIds((previous) => new Set([...previous].filter((node) => !group.nodeIds.includes(node))));
      setSelectedEdgeIds(new Set());
    }
  }, [commitVisual]);

  const ungroup = useCallback((id: string) => {
    const current = documentRef.current;
    commitVisual({ ...current, visualGroups: current.visualGroups?.filter((group) => group.id !== id) });
  }, [commitVisual]);

  const addGroupSelection = useCallback((id: string) => {
    commitVisual(addVisualMembers(documentRef.current, id, selectedNodeIds));
    setSelectedNodeIds(new Set());
  }, [commitVisual, selectedNodeIds]);

  const selectGroup = useCallback((id: string) => {
    const group = documentRef.current.visualGroups?.find((candidate) => candidate.id === id);
    if (!group || group.collapsed) return;
    setSelectedNodeIds(new Set(group.nodeIds));
    setSelectedEdgeIds(new Set());
  }, []);

  const removeGroupSelection = useCallback(() => {
    commitVisual(removeVisualMembers(documentRef.current, selectedNodeIds));
  }, [commitVisual, selectedNodeIds]);

  const fitGraph = useCallback((duration = 250) => {
    // Loading a document remounts React Flow via its graphId key. Wait through
    // two animation frames so the new instance has measured every node before
    // fitting against the real editor dimensions.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      void flowInstance.current?.fitView({ padding: 0.12, minZoom: 0.1, maxZoom: 1, duration });
    }));
  }, []);

  const acceptEvaluation = useCallback((event: EvaluationEvent, currentRevision: number) => {
    if (currentRevision !== revision.current || event.cancelled) return;
    setEvaluation(event);
    setDiagnostics(event.diagnostics);
    setRunningNodes(new Set());
    const total = event.timings.reduce((sum, item) => sum + item.milliseconds, 0);
    setStatus(`${event.executedNodes.length} node${event.executedNodes.length === 1 ? '' : 's'} · ${total.toFixed(1)} ms`);
  }, []);

  const runFullGraph = useCallback(async (next: GraphDocument) => {
    const currentRevision = ++revision.current;
    setRuntimeError('');
    setRunningNodes(new Set(next.nodes.map((node) => node.id)));
    setStatus('Compiling graph…');
    try {
      const loadDiagnostics = await runtime.current!.loadGraph(expandRepeatGroups(next));
      setDiagnostics(loadDiagnostics);
      await runtime.current!.setActiveSinks(next.ui.selectedOutput ? [next.ui.selectedOutput] : []);
      const event = await runtime.current!.evaluate(currentRevision, renderContext.current);
      acceptEvaluation(event, currentRevision);
    } catch (error) {
      if (currentRevision !== revision.current) return;
      setRuntimeError(error instanceof Error ? error.message : String(error));
      setRunningNodes(new Set());
      setStatus('Runtime unavailable');
    }
  }, [acceptEvaluation]);

  const changeParameter = useCallback((nodeId: string, key: string, value: unknown) => {
    const current = documentRef.current;
    remember(current);
    const next = cloneGraph(current);
    const target = next.nodes.find((node) => node.id === nodeId);
    if (!target) return;
    if (target.type === 'output/RotaryToolpath' && 'layer_pattern' in target.parameters &&
        (key === 'first_layer' || key === 'other_layers')) {
      const legacy = target.parameters.layer_pattern;
      target.parameters.first_layer = legacy === 'all' ? 'both' : 'theta_rings';
      target.parameters.other_layers = legacy === 'alternate_theta_axial' ? 'alternate' : 'both';
      delete target.parameters.layer_pattern;
    }
    target.parameters[key] = value;
    setDocument(next);
    if (repeatGroupForNode(next, nodeId)) {
      void runFullGraph(next);
      return;
    }
    const currentRevision = ++revision.current;
    setRunningNodes(new Set([nodeId]));
    setStatus(`Updating ${catalogByType.get(target.type)?.title ?? target.type}…`);
    void runtime.current!.applyParameter(nodeId, key, value, currentRevision)
      .then((editDiagnostics) => {
        setDiagnostics(editDiagnostics);
        return runtime.current!.evaluate(currentRevision, renderContext.current);
      })
      .then((event) => acceptEvaluation(event, currentRevision))
      .catch((error: unknown) => {
        if (currentRevision !== revision.current) return;
        setRuntimeError(error instanceof Error ? error.message : String(error));
        setRunningNodes(new Set());
      });
  }, [acceptEvaluation, remember, runFullGraph, setDocument]);

  useEffect(() => {
    // Own the worker in the effect rather than constructing it during render.
    // React development Strict Mode deliberately replays effects; cleanup must
    // therefore discard the old client and the replay must create a new one.
    const client = new RuntimeClient();
    runtime.current = client;
    client.setProgressHandler((progress) => {
      if (progress.revision !== revision.current) return;
      setRunningNodes((current) => {
        const next = new Set(current);
        next.delete(progress.nodeId);
        return next;
      });
      setStatus(`${progress.completed}/${progress.total} · ${progress.nodeId}`);
    });
    void runFullGraph(documentRef.current);
    fitGraph(0);
    return () => {
      client.setProgressHandler();
      client.dispose();
      if (runtime.current === client) runtime.current = null;
    };
  }, [fitGraph, runFullGraph]);

  const timings = useMemo(() => new Map(
    evaluation?.timings.map((timing) => [timing.nodeId, timing]) ?? [],
  ), [evaluation]);

  const diagnosticsByNode = useMemo(() => {
    const result = new Map<string, Diagnostic[]>();
    for (const diagnostic of diagnostics) {
      if (!diagnostic.nodeId) continue;
      const values = result.get(diagnostic.nodeId) ?? [];
      values.push(diagnostic);
      result.set(diagnostic.nodeId, values);
    }
    return result;
  }, [diagnostics]);

  const groupProjection = useMemo(() => projectVisualGroups(document), [document]);
  const availableSelection = ungroupedSelection(document, selectedNodeIds);
  const canAddGroup = availableSelection.length > 0;
  const flowNodes = useMemo<CanvasNode[]>(() => {
    const groups: VisualGroupNode[] = (document.visualGroups ?? []).map((group) => {
      const bounds = groupBounds(group, document.nodes, nodeMeasurements);
      return {
        id: groupNodeId(group.id), type: 'visualGroup', position: { x: bounds.x, y: bounds.y },
        dragHandle: '.visual-group-header', selectable: false, deletable: false, focusable: false, connectable: false,
        zIndex: group.collapsed ? 1 : -1,
        style: { pointerEvents: group.collapsed ? 'auto' : 'none' },
        data: { group, bounds, ports: groupProjection.ports.get(group.id) ?? [],
          canAdd: canAddGroup, warnings: group.nodeIds.filter((id) => diagnosticsByNode.has(id)).length,
          onToggle: toggleGroup, onEdit: editGroupAnnotation, onUngroup: ungroup,
          onAdd: addGroupSelection, onSelect: selectGroup },
      };
    });
    const members: EditorNode[] = document.nodes.flatMap((graphNode) => {
      const descriptor = catalogByType.get(graphNode.type);
      if (!descriptor) return [];
      const measurement = nodeMeasurements.get(graphNode.id);
      const connectedInputKeys = new Set(document.edges
        .filter((edge) => edge.to.node === graphNode.id)
        .map((edge) => edge.to.port));
      return [{
        id: graphNode.id,
        type: 'shade' as const,
        position: graphNode.position,
        measured: measurement?.type === graphNode.type
          ? { width: measurement.width, height: measurement.height }
          : undefined,
        hidden: groupProjection.hidden.has(graphNode.id),
        selected: selectedNodeIds.has(graphNode.id) && !groupProjection.hidden.has(graphNode.id),
        data: {
          document: graphNode,
          descriptor,
          diagnostics: diagnosticsByNode.get(graphNode.id) ?? [],
          timing: timings.get(graphNode.id) as NodeTiming | undefined,
          running: runningNodes.has(graphNode.id),
          repeating: Boolean(repeatGroupForNode(document, graphNode.id)),
          connectedInputKeys,
          onParameterChange: changeParameter,
          onEditAnnotation: editNodeAnnotation,
        },
      }];
    });
    return [...groups, ...members];
  }, [changeParameter, diagnosticsByNode, document, nodeMeasurements, runningNodes, selectedNodeIds, timings,
    groupProjection, canAddGroup, toggleGroup, editGroupAnnotation, ungroup, addGroupSelection, selectGroup, editNodeAnnotation]);

  const flowEdges = useMemo(() => groupProjection.edges.map(({ edge, projected }) => ({
    ...flowEdge(edge, !projected && selectedEdgeIds.has(edge.id)),
    ...(projected ? { selectable: false, deletable: false, reconnectable: false, data: { projected: true } } : {}),
  })), [groupProjection, selectedEdgeIds]);

  const connectionValid = useCallback<IsValidConnection>(({ source, sourceHandle, target, targetHandle }) => {
    return connectionAllowed(documentRef.current, {
      source, sourceHandle: sourceHandle ?? null, target, targetHandle: targetHandle ?? null,
    });
  }, []);

  const commitStructural = useCallback((next: GraphDocument) => {
    remember(documentRef.current);
    setDocument(next);
    const currentRevision = ++revision.current;
    setStatus('Applying graph edits…');
    setRunningNodes(new Set(next.nodes.map((node) => node.id)));
    void runtime.current!.applyEdits(expandRepeatGroups(next), currentRevision)
      .then((editDiagnostics) => {
        setDiagnostics(editDiagnostics);
        return runtime.current!.setActiveSinks(next.ui.selectedOutput ? [next.ui.selectedOutput] : []);
      })
      .then(() => runtime.current!.evaluate(currentRevision, renderContext.current))
      .then((event) => acceptEvaluation(event, currentRevision))
      .catch((error: unknown) => {
        if (currentRevision !== revision.current) return;
        setRuntimeError(error instanceof Error ? error.message : String(error));
        setRunningNodes(new Set());
      });
  }, [acceptEvaluation, remember, setDocument]);

  const expandSelection = useCallback(() => {
    setSelectedNodeIds((current) => {
      const hidden = projectVisualGroups(documentRef.current).hidden;
      return new Set([...expandSelectionByConnections(documentRef.current, current)].filter((id) => !hidden.has(id)));
    });
    setSelectedEdgeIds(new Set());
  }, []);

  const changeRepeatMembership = useCallback((mode: 'create' | 'add') => {
    const current = documentRef.current;
    if (!selectedNodeIds.size) return;
    try {
      const next = mode === 'create'
        ? createRepeatGroup(current, selectedNodeIds)
        : extendRepeatGroup(current, selectedNodeIds);
      commitStructural(next);
      setRuntimeError('');
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  }, [commitStructural, selectedNodeIds]);

  const updateRepeatCount = useCallback((count: number) => {
    const current = documentRef.current;
    const group = current.repeatGroups?.[0];
    if (!group) return;
    const next = cloneGraph(current);
    next.repeatGroups = [{ ...group, count: Math.max(1, Math.min(MAX_REPEAT_COUNT, Math.round(count) || 1)) }];
    commitStructural(next);
  }, [commitStructural]);

  const clearRepeatGroup = useCallback(() => {
    const current = documentRef.current;
    if (!current.repeatGroups?.length) return;
    const next = cloneGraph(current);
    next.repeatGroups = [];
    commitStructural(next);
  }, [commitStructural]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (annotation) return;
      const target = event.target as HTMLElement | null;
      const editing = target?.matches('input, textarea, select, [contenteditable="true"]');
      if ((event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f')) && !editing) {
        event.preventDefault();
        setPaletteOpen(true);
        requestAnimationFrame(() => paletteSearch.current?.focus());
        return;
      }
      if (event.key.toLowerCase() === 'e' && !editing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        expandSelection();
        return;
      }
      if (editing || !(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === 'c' && selectedNodeIds.size) {
        const current = documentRef.current;
        copiedSubgraph.current = {
          nodes: cloneGraph(current).nodes.filter((node) => selectedNodeIds.has(node.id)),
          edges: cloneGraph(current).edges.filter((edge) =>
            selectedNodeIds.has(edge.from.node) && selectedNodeIds.has(edge.to.node)),
          visualGroups: (current.visualGroups ?? []).filter((group) => group.nodeIds.every((id) => selectedNodeIds.has(id))),
        };
      } else if (event.key.toLowerCase() === 'v' && copiedSubgraph.current) {
        event.preventDefault();
        const next = cloneGraph(documentRef.current);
        const ids = new Map<string, string>();
        for (const copied of copiedSubgraph.current.nodes) {
          const id = crypto.randomUUID();
          ids.set(copied.id, id);
          next.nodes.push({ ...structuredClone(copied), id,
            position: { x: copied.position.x + 32, y: copied.position.y + 32 } });
        }
        for (const copied of copiedSubgraph.current.edges) {
          next.edges.push({ ...structuredClone(copied), id: crypto.randomUUID(),
            from: { ...copied.from, node: ids.get(copied.from.node)! },
            to: { ...copied.to, node: ids.get(copied.to.node)! } });
        }
        next.visualGroups = [...(next.visualGroups ?? []), ...copiedSubgraph.current.visualGroups.map((group) => ({
          ...group, id: crypto.randomUUID(), nodeIds: group.nodeIds.map((id) => ids.get(id)!),
        }))];
        setSelectedNodeIds(new Set(ids.values()));
        commitStructural(next);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [annotation, commitStructural, expandSelection, selectedNodeIds]);

  const onMoveEnd = useCallback((_event: MouseEvent | TouchEvent | null, viewport: Viewport) => {
    const next = cloneGraph(documentRef.current);
    next.ui.viewport = viewport;
    setDocument(next);
  }, [setDocument]);

  const onNodeDragStart = useCallback(() => {
    dragStartDocument.current = cloneGraph(documentRef.current);
  }, []);

  const onNodeDragStop = useCallback(() => {
    if (!dragStartDocument.current) return;
    history.current.push(dragStartDocument.current);
    if (history.current.length > 100) history.current.shift();
    future.current = [];
    dragStartDocument.current = undefined;
  }, []);

  const onConnect = useCallback((connection: Connection) => {
    if (!connectionValid(connection) || !connection.sourceHandle || !connection.targetHandle) return;
    const next = cloneGraph(documentRef.current);
    next.edges = next.edges.filter((edge) =>
      edge.to.node !== connection.target || edge.to.port !== connection.targetHandle);
    next.edges.push({
      id: crypto.randomUUID(),
      from: { node: connection.source, port: connection.sourceHandle },
      to: { node: connection.target, port: connection.targetHandle },
    });
    commitStructural(next);
  }, [commitStructural, connectionValid]);

  const onReconnect = useCallback((oldEdge: Edge, connection: Connection) => {
    if (!connection.sourceHandle || !connection.targetHandle) return;
    const current = documentRef.current;
    const withoutOld = cloneGraph(current);
    withoutOld.edges = withoutOld.edges.filter((edge) => edge.id !== oldEdge.id);
    if (!connectionAllowed(withoutOld, {
      source: connection.source,
      sourceHandle: connection.sourceHandle,
      target: connection.target,
      targetHandle: connection.targetHandle,
    })) return;
    withoutOld.edges = withoutOld.edges.filter((edge) =>
      edge.to.node !== connection.target || edge.to.port !== connection.targetHandle);
    withoutOld.edges.push({
      id: oldEdge.id,
      from: { node: connection.source, port: connection.sourceHandle },
      to: { node: connection.target, port: connection.targetHandle },
    });
    reconnectSuccessful.current = true;
    commitStructural(withoutOld);
  }, [commitStructural]);

  const removeEdges = useCallback((edgeIds: Set<string>) => {
    if (!edgeIds.size) return;
    const current = documentRef.current;
    const protectedEdges = new Set(projectVisualGroups(current).edges.filter((item) => item.projected).map((item) => item.edge.id));
    const next = cloneGraph(current);
    next.edges = next.edges.filter((edge) => !edgeIds.has(edge.id) || protectedEdges.has(edge.id));
    setSelectedEdgeIds(new Set());
    if (next.edges.length !== current.edges.length) commitStructural(next);
  }, [commitStructural]);

  const onNodesChange = useCallback((changes: NodeChange<CanvasNode>[]) => {
    let next = cloneGraph(documentRef.current);
    const selections = changes.filter((change) => change.type === 'select');
    if (selections.length) {
      setSelectedNodeIds((current) => {
        const selected = new Set(current);
        for (const change of selections) {
          if (change.type !== 'select' || !documentRef.current.nodes.some((n) => n.id === change.id)) continue;
          if (change.selected) selected.add(change.id);
          else selected.delete(change.id);
        }
        return selected;
      });
    }
    let structural = false;
    let documentChanged = false;
    const dimensions = changes.filter((change) => change.type === 'dimensions' && change.dimensions);
    if (dimensions.length) {
      setNodeMeasurements((current) => {
        let changed = false;
        const measured = new Map(current);
        for (const change of dimensions) {
          if (change.type !== 'dimensions' || !change.dimensions) continue;
          const graphNode = documentRef.current.nodes.find((node) => node.id === change.id);
          if (!graphNode) continue;
          const previous = measured.get(change.id);
          if (previous?.type === graphNode.type && previous.width === change.dimensions.width &&
              previous.height === change.dimensions.height) continue;
          measured.set(change.id, { type: graphNode.type, ...change.dimensions });
          changed = true;
        }
        return changed ? measured : current;
      });
    }
    // React Flow can emit both a frame move and selected member moves in one
    // batch. Apply the frame translation once, ignoring duplicate member moves.
    const movedMembers = new Set<string>();
    for (const change of changes) {
      if (change.type !== 'position' || !change.position) continue;
      const group = next.visualGroups?.find((candidate) => groupNodeId(candidate.id) === change.id);
      if (!group) continue;
      next = moveVisualGroup(next, group, change.position, nodeMeasurements);
      group.nodeIds.forEach((id) => movedMembers.add(id));
      documentChanged = true;
    }
    for (const change of changes) {
      if (change.type === 'position' && change.position) {
        const target = next.nodes.find((node) => node.id === change.id);
        if (target && !movedMembers.has(target.id)) {
          target.position = change.position;
          documentChanged = true;
        }
      } else if (change.type === 'remove') {
        if (!next.nodes.some((node) => node.id === change.id)) continue;
        next = removeVisualMembers(next, new Set([change.id]));
        next.nodes = next.nodes.filter((node) => node.id !== change.id);
        next.edges = next.edges.filter((edge) => edge.from.node !== change.id && edge.to.node !== change.id);
        if (next.repeatGroups?.length) {
          next.repeatGroups = next.repeatGroups.map((group) => ({
            ...group, nodeIds: group.nodeIds.filter((id) => id !== change.id),
          })).filter((group) => group.nodeIds.length > 0);
        }
        if (next.ui.selectedOutput === change.id) next.ui.selectedOutput = '';
        structural = true;
      }
    }
    if (structural) {
      const existing = new Set(next.nodes.map((node) => node.id));
      setSelectedNodeIds((current) => new Set([...current].filter((id) => existing.has(id))));
      commitStructural(next);
    } else if (documentChanged) setDocument(next);
  }, [commitStructural, setDocument, nodeMeasurements]);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    const selected = changes.filter((change) => change.type === 'select');
    if (selected.length) {
      setSelectedEdgeIds((current) => {
        const next = new Set(current);
        for (const change of selected) {
          if (change.type !== 'select') continue;
          if (change.selected) next.add(change.id);
          else next.delete(change.id);
        }
        return next;
      });
    }
    const removed = new Set(changes.filter((change) => change.type === 'remove').map((change) => change.id));
    removeEdges(removed);
  }, [removeEdges]);

  const addNode = useCallback((type: string) => {
    const descriptor = catalogByType.get(type);
    if (!descriptor) return;
    const next = cloneGraph(documentRef.current);
    const id = crypto.randomUUID();
    const bounds = graphPanel.current?.getBoundingClientRect();
    const center = bounds && flowInstance.current
      ? flowInstance.current.screenToFlowPosition({
          x: bounds.left + bounds.width * 0.5,
          y: bounds.top + bounds.height * 0.5,
        })
      : { x: 285, y: 160 };
    next.nodes.push({
      id,
      type,
      typeVersion: descriptor.version,
      position: { x: center.x - 125, y: center.y - 40 },
      parameters: defaultParameters(type),
    });
    if (descriptor.sink && !next.ui.selectedOutput) next.ui.selectedOutput = id;
    commitStructural(next);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const instance = flowInstance.current;
      if (!instance) return;
      void instance.setCenter(center.x, center.y, {
        zoom: Math.max(0.5, instance.getZoom()),
        duration: 180,
      });
    }));
  }, [commitStructural]);

  const selectOutput = useCallback((nodeId: string) => {
    const next = cloneGraph(documentRef.current);
    next.ui.selectedOutput = nodeId;
    setDocument(next);
    const currentRevision = ++revision.current;
    setStatus('Switching preview…');
    void runtime.current!.setActiveSinks(nodeId ? [nodeId] : [])
      .then(() => runtime.current!.evaluate(currentRevision, renderContext.current))
      .then((event) => acceptEvaluation(event, currentRevision))
      .catch((error: unknown) => setRuntimeError(error instanceof Error ? error.message : String(error)));
  }, [acceptEvaluation, setDocument]);

  const undo = useCallback(() => {
    const previous = history.current.pop();
    if (!previous) return;
    const current = documentRef.current;
    future.current.push(cloneGraph(current));
    setDocument(previous);
    setSelectedNodeIds(new Set());
    setSelectedEdgeIds(new Set());
    if (!sameExecutionGraph(current, previous)) void runFullGraph(previous);
  }, [runFullGraph, setDocument]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    const current = documentRef.current;
    history.current.push(cloneGraph(current));
    setDocument(next);
    setSelectedNodeIds(new Set());
    setSelectedEdgeIds(new Set());
    if (!sameExecutionGraph(current, next)) void runFullGraph(next);
  }, [runFullGraph, setDocument]);

  const outputNodes = document.nodes.filter((node) => catalogByType.get(node.type)?.sink);
  const repeatGroup = document.repeatGroups?.[0];
  const selectedValues = evaluation?.sinks[document.ui.selectedOutput];
  const layers = useMemo(() => viewerLayers(selectedValues), [selectedValues]);
  const previewValue = selectedValues
    ? Object.values(selectedValues).find((value) => value.kind === 'geometry') ??
      Object.values(selectedValues).find((value) => value.kind === 'mesh') ??
      Object.values(selectedValues)[0]
    : undefined;

  const previewFrame = useCallback(async (nextFrame: number, nextVariation = variation) => {
    const boundedFrame = Math.max(0, Math.min(frameCount - 1, nextFrame));
    const context = {
      timeSeconds: boundedFrame / Math.max(1, fps),
      durationSeconds: frameCount / Math.max(1, fps),
      progress: frameCount > 1 ? boundedFrame / (frameCount - 1) : 0,
      frame: boundedFrame,
      frameCount,
      variationIndex: nextVariation,
      variationCount,
    };
    renderContext.current = context;
    setFrame(boundedFrame);
    setVariation(nextVariation);
    const currentRevision = ++revision.current;
    setStatus(`Rendering frame ${boundedFrame + 1}/${frameCount}…`);
    await runtime.current!.cancelBefore(currentRevision);
    const event = await runtime.current!.evaluate(currentRevision, context);
    acceptEvaluation(event, currentRevision);
  }, [acceptEvaluation, fps, frameCount, variation, variationCount]);

  useEffect(() => {
    if (!playing) return;
    let stopped = false;
    const play = async () => {
      while (!stopped) {
        const started = performance.now();
        const next = (renderContext.current.frame + 1) % frameCount;
        await previewFrame(next);
        const wait = Math.max(0, 1000 / Math.max(1, fps) - (performance.now() - started));
        if (wait > 0) {
          await new Promise((resolve) => setTimeout(resolve, wait));
        } else {
          // When rendering takes longer than a frame interval, immediately
          // starting the next worker request can keep the event loop busy
          // indefinitely. Yield through a paint before continuing so the
          // completed frame is visible while playback catches up.
          await new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        }
      }
    };
    void play().catch((error: unknown) => {
      if (!stopped) setRuntimeError(error instanceof Error ? error.message : String(error));
    });
    return () => { stopped = true; };
  }, [fps, frameCount, playing, previewFrame]);

  const exportSelected = useCallback(async () => {
    if (!document.ui.selectedOutput) return;
    const exportRevision = ++revision.current;
    setStatus('Exporting selected output…');
    try {
      const result = await runtime.current!.export(exportRevision, renderContext.current);
      if (exportRevision !== revision.current) return;
      for (const [port, value] of Object.entries(result.sinks[document.ui.selectedOutput] ?? {}))
        await downloadRuntimeValue(value, value.kind === 'mesh' && port !== 'mesh'
          ? document.ui.selectedOutput + '-' + port : document.ui.selectedOutput);
      const previewRevision = ++revision.current;
      const preview = await runtime.current!.evaluate(previewRevision, renderContext.current);
      acceptEvaluation(preview, previewRevision);
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  }, [acceptEvaluation, document.ui.selectedOutput]);

  const exportAll = useCallback(async () => {
    const sinks = documentRef.current.nodes.filter((node) => catalogByType.get(node.type)?.sink).map((node) => node.id);
    const currentRevision = ++revision.current;
    setStatus('Rendering all outputs…');
    setRunningNodes(new Set(documentRef.current.nodes.map((node) => node.id)));
    try {
      await runtime.current!.setActiveSinks(sinks);
      const result = await runtime.current!.export(currentRevision, renderContext.current);
      if (currentRevision !== revision.current) return;
      await downloadRuntimeArchive(Object.entries(result.sinks).flatMap(([sink, outputs]) =>
        Object.entries(outputs).map(([port, value]) => ({
          value, name: value.kind === 'mesh' && port !== 'mesh' ? sink + '-' + port : sink,
        }))), 'shade-outputs.zip');
      await runtime.current!.setActiveSinks(documentRef.current.ui.selectedOutput ? [documentRef.current.ui.selectedOutput] : []);
      const previewRevision = ++revision.current;
      const preview = await runtime.current!.evaluate(previewRevision, renderContext.current);
      acceptEvaluation(preview, previewRevision);
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
      setRunningNodes(new Set());
    }
  }, [acceptEvaluation]);

  const exportAnimation = useCallback(async () => {
    if (!documentRef.current.ui.selectedOutput) return;
    setPlaying(false);
    const original = { ...renderContext.current };
    const values: { value: RuntimeValue; name: string; path: string }[] = [];
    setStatus(`Exporting ${frameCount} animation frames…`);
    try {
      for (let item = 0; item < frameCount; item += 1) {
        const context = { ...original, frame: item, frameCount,
          timeSeconds: item / Math.max(1, fps), durationSeconds: frameCount / Math.max(1, fps),
          progress: frameCount > 1 ? item / (frameCount - 1) : 0 };
        const currentRevision = ++revision.current;
        const result = await runtime.current!.export(currentRevision, context);
        if (currentRevision !== revision.current) return;
        for (const [sink, outputs] of Object.entries(result.sinks)) {
          for (const [port, value] of Object.entries(outputs)) values.push({
            value, name: value.kind === 'mesh' && port !== 'mesh' ? sink + '-' + port : sink, path: `frame-${String(item).padStart(6, '0')}`,
          });
        }
      }
      await downloadRuntimeArchive(values, 'shade-animation.zip');
      renderContext.current = original;
      const previewRevision = ++revision.current;
      const preview = await runtime.current!.evaluate(previewRevision, original);
      acceptEvaluation(preview, previewRevision);
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  }, [acceptEvaluation, fps, frameCount]);

  const exportVariations = useCallback(async () => {
    if (!documentRef.current.ui.selectedOutput) return;
    setPlaying(false);
    const original = { ...renderContext.current };
    const values: { value: RuntimeValue; name: string; path: string }[] = [];
    setStatus(`Exporting ${variationCount} variations…`);
    try {
      for (let item = 0; item < variationCount; item += 1) {
        const context = { ...original, variationIndex: item, variationCount };
        const currentRevision = ++revision.current;
        const result = await runtime.current!.export(currentRevision, context);
        if (currentRevision !== revision.current) return;
        for (const [sink, outputs] of Object.entries(result.sinks)) {
          for (const [port, value] of Object.entries(outputs)) values.push({
            value, name: value.kind === 'mesh' && port !== 'mesh' ? sink + '-' + port : sink, path: `variation-${String(item).padStart(6, '0')}`,
          });
        }
      }
      await downloadRuntimeArchive(values, 'shade-variations.zip');
      renderContext.current = original;
      const previewRevision = ++revision.current;
      const preview = await runtime.current!.evaluate(previewRevision, original);
      acceptEvaluation(preview, previewRevision);
    } catch (error) {
      setRuntimeError(error instanceof Error ? error.message : String(error));
    }
  }, [acceptEvaluation, variationCount]);

  const filteredCatalog = catalog.filter((descriptor) => {
    if (descriptor.type === 'util/RepeatCollect') return false;
    const query = search.toLowerCase();
    return !query || descriptor.title.toLowerCase().includes(query) || descriptor.type.toLowerCase().includes(query);
  });
  const categories = new Map<string, typeof filteredCatalog>();
  for (const descriptor of filteredCatalog) {
    const values = categories.get(descriptor.category) ?? [];
    values.push(descriptor);
    categories.set(descriptor.category, values);
  }

  const resizePreview = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const panel = event.currentTarget.nextElementSibling;
    if (!(panel instanceof HTMLElement)) return;
    const startX = event.clientX;
    const startWidth = panel.getBoundingClientRect().width;
    const onMove = (moveEvent: PointerEvent) => {
      const paletteWidth = paletteOpen ? 230 : 0;
      const maximum = Math.max(260, window.innerWidth - paletteWidth - 330);
      setPreviewWidth(Math.min(maximum, Math.max(260, startWidth + startX - moveEvent.clientX)));
    };
    const onEnd = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd, { once: true });
  }, [paletteOpen]);

  return (
    <main className="app-shell">
      <header className="toolbar">
        <button className="brand" onClick={() => setPaletteOpen((open) => !open)}>SHADE / NODAL</button>
        <button onClick={undo} disabled={!history.current.length}>Undo</button>
        <button onClick={redo} disabled={!future.current.length}>Redo</button>
        <button onClick={() => fitGraph()}>Fit Graph</button>
        <button onClick={() => downloadGraph(JSON.stringify(document, null, 2))}>Save Flow</button>
        <button onClick={() => fileInput.current?.click()}>Load Flow</button>
        <button onClick={() => void exportSelected()} disabled={!previewValue}>Export Selected</button>
        <button onClick={expandSelection} title="Select every node directly connected to the current selection (E)">
          Expand Selection (E)
        </button>
        <button onClick={groupSelection} disabled={availableSelection.length < 2}
          title="Create a visual group from two or more ungrouped selected nodes">Group Selection</button>
        <button onClick={removeGroupSelection}
          disabled={!document.visualGroups?.some((group) => group.nodeIds.some((id) => selectedNodeIds.has(id)))}
          title="Remove selected nodes from their visual groups">Ungroup Selection</button>
        {!repeatGroup
          ? <button onClick={() => changeRepeatMembership('create')} disabled={!selectedNodeIds.size}
              title="Repeat selected nodes and combine their geometry outputs">
              Repeat Selection
            </button>
          : <>
            <button onClick={() => changeRepeatMembership('add')} disabled={!selectedNodeIds.size}
              title="Add selected nodes to the repeat group">
              Add to Repeat ({repeatGroup.nodeIds.length})
            </button>
            <label className="compact-control">Repeat
              <input type="number" min="1" max={MAX_REPEAT_COUNT} value={repeatGroup.count}
                aria-label="Repeat count" onChange={(event) => updateRepeatCount(Number(event.target.value))} />
            </label>
            <button onClick={clearRepeatGroup} title="Run the nodes once and remove repeat behavior">Clear Repeat</button>
          </>}
        <button onClick={() => void exportAll()} disabled={!outputNodes.length}>Export All</button>
        <button onClick={() => void exportAnimation()} disabled={!document.ui.selectedOutput}>Export Animation</button>
        <button onClick={() => void exportVariations()} disabled={!document.ui.selectedOutput}>Export Variations</button>
        <button onClick={() => setPlaying((value) => !value)}>{playing ? 'Pause' : 'Play'}</button>
        <label className="timeline-control">Frame
          <input type="range" min="0" max={Math.max(0, frameCount - 1)} value={frame}
            onChange={(event) => void previewFrame(Number(event.target.value))} />
          <span>{frame + 1}/{frameCount}</span>
        </label>
        <label className="compact-control">FPS
          <input type="number" min="1" max="120" value={fps} onChange={(event) => {
            const value = Math.max(1, Number(event.target.value));
            setFps(value);
            renderContext.current = { ...renderContext.current, timeSeconds: frame / value,
              durationSeconds: frameCount / value };
          }} />
        </label>
        <label className="compact-control">Frames
          <input type="number" min="1" max="10000" value={frameCount} onChange={(event) => {
            const value = Math.max(1, Number(event.target.value));
            setFrameCount(value);
            renderContext.current = { ...renderContext.current, frameCount: value,
              durationSeconds: value / fps, progress: value > 1 ? frame / (value - 1) : 0 };
          }} />
        </label>
        <label className="compact-control">Variation
          <input type="number" min="0" value={variation}
            onChange={(event) => void previewFrame(frame, Math.max(0, Number(event.target.value)))} />
        </label>
        <label className="compact-control">Variations
          <input type="number" min="1" max="10000" value={variationCount}
            onChange={(event) => {
              const value = Math.max(1, Number(event.target.value));
              setVariationCount(value);
              renderContext.current = { ...renderContext.current, variationCount: value };
            }} />
        </label>
        <label className="output-select">Preview
          <select value={document.ui.selectedOutput} onChange={(event) => selectOutput(event.target.value)}>
            <option value="">None</option>
            {outputNodes.map((node) => <option value={node.id} key={node.id}>
              {String(node.parameters.file_name ?? catalogByType.get(node.type)?.title ?? node.id)}
            </option>)}
          </select>
        </label>
        <input ref={fileInput} hidden type="file" accept=".json,.shade.json" onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          void graphFromFile(file).then((next) => {
            remember(documentRef.current);
            setDocument(next);
            setSelectedNodeIds(new Set());
            setSelectedEdgeIds(new Set());
            setNodeMeasurements(new Map());
            fitGraph();
            void runFullGraph(next);
          }).catch((error: unknown) => setRuntimeError(error instanceof Error ? error.message : String(error)));
          event.target.value = '';
        }} />
      </header>

      <div className="workspace">
        {paletteOpen && <aside className="node-palette">
          <input ref={paletteSearch} value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder="Search 68 nodes…" aria-label="Search nodes" />
          <div className="palette-results">
            {[...categories.entries()].map(([category, descriptors]) => (
              <section key={category}>
                <h3>{category}</h3>
                {descriptors.map((descriptor) => (
                  <button key={descriptor.type} onClick={() => addNode(descriptor.type)}>
                    {descriptor.title}
                  </button>
                ))}
              </section>
            ))}
          </div>
        </aside>}

        <section className="graph-panel" ref={graphPanel}>
          <ReactFlow<CanvasNode>
            key={document.graphId}
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={nodeTypes}
            onInit={(instance) => { flowInstance.current = instance; }}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onReconnect={onReconnect}
            onReconnectStart={() => { reconnectSuccessful.current = false; }}
            onReconnectEnd={(_event, edge) => {
              if (!reconnectSuccessful.current) removeEdges(new Set([edge.id]));
              reconnectSuccessful.current = true;
            }}
            onEdgeDoubleClick={(event, edge) => {
              event.preventDefault();
              if (!edge.data?.projected) removeEdges(new Set([edge.id]));
            }}
            onMoveEnd={onMoveEnd}
            onNodeDragStart={onNodeDragStart}
            onNodeDragStop={onNodeDragStop}
            isValidConnection={connectionValid}
            connectionLineType={ConnectionLineType.Bezier}
            multiSelectionKeyCode={['Meta', 'Control']}
            selectionKeyCode="Shift"
            selectNodesOnDrag={false}
            edgesReconnectable
            defaultViewport={document.ui.viewport}
            deleteKeyCode={['Backspace', 'Delete']}
            minZoom={0.1}
            maxZoom={2.5}
          >
            <Background color="#303440" gap={24} size={1} />
            <MiniMap nodeColor={(node) => {
              if (node.type === 'visualGroup') return '#485f80';
              const data = node.data as EditorNode['data'];
              return typeColors[data.descriptor.outputs[0]?.type ?? 'None'];
            }} />
            <Controls />
          </ReactFlow>
        </section>

        <div className="preview-resize-handle" role="separator" aria-label="Resize preview panel"
          aria-orientation="vertical" onPointerDown={resizePreview} />
        <Preview value={previewValue} layers={layers} viewerKey={document.ui.selectedOutput} running={runningNodes.size > 0} status={status}
          width={previewWidth} />
      </div>

      {annotation && <div className="annotation-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget) setAnnotation(undefined);
      }}>
        <form className="annotation-dialog" role="dialog" aria-modal="true"
          aria-label={annotation.kind === 'group' ? 'Edit group' : 'Edit node annotation'}
          onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setAnnotation(undefined); } }}
          onSubmit={(event) => { event.preventDefault(); saveAnnotation(); }}>
          <h2>{annotation.kind === 'group' ? 'Edit group' : 'Edit node annotation'}</h2>
          <label>Label<input autoFocus value={annotation.label} maxLength={100} placeholder={annotation.kind === 'node' ? 'Default node name' : 'Group'}
            onChange={(event) => setAnnotation({ ...annotation, label: event.target.value })} /></label>
          <label>Comment<textarea rows={4} value={annotation.comment} maxLength={2000}
            placeholder="Describe what this does…"
            onChange={(event) => setAnnotation({ ...annotation, comment: event.target.value })} /></label>
          <div className="annotation-actions">
            <button type="button" onClick={() => setAnnotation(undefined)}>Cancel</button>
            <button type="submit">Save</button>
          </div>
        </form>
      </div>}
      {(runtimeError || diagnostics.length > 0) && <footer className="diagnostic-bar">
        {runtimeError || diagnostics.map((diagnostic) => diagnostic.message).join(' · ')}
      </footer>}
    </main>
  );
}
