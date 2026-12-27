import { catalogByType } from './catalog';
import type { GraphDocument, GraphEdgeDocument, GraphNodeDocument, ValueType, VisualGroupDocument } from './types';

export type NodeMeasurements = ReadonlyMap<string, { type: string; width: number; height: number }>;
export interface GroupBounds { x: number; y: number; width: number; height: number }
export interface GroupPort {
  id: string;
  label: string;
  type: ValueType;
  direction: 'input' | 'output';
}

export const groupNodeId = (id: string) => 'visual-group:' + id;
const boundaryId = (endpoint: GraphEdgeDocument['from']) =>
  encodeURIComponent(endpoint.node) + ':' + encodeURIComponent(endpoint.port);

/** Repair stale/duplicate memberships when loading a saved flow. First group wins. */
export function normalizeVisualGroups(document: GraphDocument): VisualGroupDocument[] {
  const used = new Set<string>();
  const ids = new Set<string>();
  const nodes = new Set(document.nodes.map((node) => node.id));
  const result: VisualGroupDocument[] = [];
  for (const group of Array.isArray(document.visualGroups) ? document.visualGroups : []) {
    if (!group || typeof group.id !== 'string' || ids.has(group.id) ||
        nodes.has(groupNodeId(group.id)) || !Array.isArray(group.nodeIds)) continue;
    const nodeIds = group.nodeIds.filter((id) => {
      if (!nodes.has(id) || used.has(id)) return false;
      used.add(id);
      return true;
    });
    if (!nodeIds.length) continue;
    ids.add(group.id);
    result.push({ id: group.id, label: typeof group.label === 'string' ? group.label : 'Group',
      comment: typeof group.comment === 'string' ? group.comment : undefined,
      nodeIds, collapsed: group.collapsed === true });
  }
  return result;
}

export function ungroupedSelection(document: GraphDocument, selected: ReadonlySet<string>): string[] {
  const grouped = new Set(document.visualGroups?.flatMap((group) => group.nodeIds));
  return document.nodes.filter((node) => selected.has(node.id) && !grouped.has(node.id)).map((n) => n.id);
}

export function createVisualGroup(document: GraphDocument, selected: ReadonlySet<string>, id: string): GraphDocument {
  const nodeIds = ungroupedSelection(document, selected);
  if (nodeIds.length < 2) return document;
  return { ...document, visualGroups: [...(document.visualGroups ?? []),
    { id, label: 'Group', nodeIds, collapsed: false }] };
}

export function addVisualMembers(document: GraphDocument, id: string, selected: ReadonlySet<string>): GraphDocument {
  const additions = ungroupedSelection(document, selected);
  if (!additions.length) return document;
  return { ...document, visualGroups: document.visualGroups?.map((group) =>
    group.id === id ? { ...group, nodeIds: [...group.nodeIds, ...additions] } : group) };
}

export function removeVisualMembers(document: GraphDocument, selected: ReadonlySet<string>): GraphDocument {
  return { ...document, visualGroups: document.visualGroups?.map((group) => ({
    ...group, nodeIds: group.nodeIds.filter((id) => !selected.has(id)),
  })).filter((group) => group.nodeIds.length > 0) };
}

export function groupBounds(group: VisualGroupDocument, nodes: GraphNodeDocument[], measurements: NodeMeasurements): GroupBounds {
  const members = nodes.filter((node) => group.nodeIds.includes(node.id));
  if (!members.length) return { x: 0, y: 0, width: 320, height: 100 };
  const padding = 24;
  const header = 80;
  const x = Math.min(...members.map((node) => node.position.x)) - padding;
  const y = Math.min(...members.map((node) => node.position.y)) - header;
  const right = Math.max(...members.map((node) => node.position.x + (measurements.get(node.id)?.width ?? 250)));
  const bottom = Math.max(...members.map((node) => {
    const descriptor = catalogByType.get(node.type);
    const fallback = 45 + 31 * (descriptor?.parameters.length ?? 0) +
      26 * ((descriptor?.inputs.filter((p) => !descriptor.parameters.some((param) => param.key === p.key)).length ?? 0) +
        (descriptor?.outputs.length ?? 0)) + (node.comment ? 55 : 0) + (node.label ? 15 : 0);
    return node.position.y + (measurements.get(node.id)?.height ?? fallback);
  }));
  return { x, y, width: Math.max(320, right - x + padding), height: bottom - y + padding };
}

export function moveVisualGroup(document: GraphDocument, group: VisualGroupDocument,
  position: { x: number; y: number }, measurements: NodeMeasurements): GraphDocument {
  const bounds = groupBounds(group, document.nodes, measurements);
  const dx = position.x - bounds.x, dy = position.y - bounds.y;
  const members = new Set(group.nodeIds);
  return { ...document, nodes: document.nodes.map((node) => members.has(node.id) ? {
    ...node, position: { x: node.position.x + dx, y: node.position.y + dy },
  } : node) };
}

export interface ProjectedEdge { edge: GraphEdgeDocument; projected: boolean }
export interface VisualProjection {
  hidden: Set<string>;
  ports: Map<string, GroupPort[]>;
  edges: ProjectedEdge[];
}

/** Fold only the display graph. Boundary handles refer to original endpoints;
 *  internal wires disappear visually but the saved/evaluated DAG never changes. */
export function projectVisualGroups(document: GraphDocument): VisualProjection {
  const collapsed = new Map<string, string>();
  const ports = new Map<string, Map<string, GroupPort>>();
  for (const group of document.visualGroups ?? []) {
    if (!group.collapsed) continue;
    ports.set(group.id, new Map());
    group.nodeIds.forEach((node) => collapsed.set(node, group.id));
  }
  const nodes = new Map(document.nodes.map((node) => [node.id, node]));
  const proxyEndpoint = (endpoint: GraphEdgeDocument['from'], groupId: string, direction: GroupPort['direction']) => {
    const n = nodes.get(endpoint.node);
    const descriptor = n && catalogByType.get(n.type);
    const port = (direction === 'input' ? descriptor?.inputs : descriptor?.outputs)?.find((p) => p.key === endpoint.port);
    const id = boundaryId(endpoint);
    ports.get(groupId)!.set(direction + id, {
      id, direction, label: (n?.label || descriptor?.title || endpoint.node) + ' · ' + (port?.label ?? endpoint.port),
      type: port?.type ?? 'Generic',
    });
    return { node: groupNodeId(groupId), port: id };
  };
  const edges: ProjectedEdge[] = [];
  for (const edge of document.edges) {
    const fromGroup = collapsed.get(edge.from.node);
    const toGroup = collapsed.get(edge.to.node);
    if (fromGroup && fromGroup === toGroup) continue;
    edges.push({ projected: !!(fromGroup || toGroup), edge: {
      ...edge,
      from: fromGroup ? proxyEndpoint(edge.from, fromGroup, 'output') : edge.from,
      to: toGroup ? proxyEndpoint(edge.to, toGroup, 'input') : edge.to,
    } });
  }
  return { hidden: new Set(collapsed.keys()), edges,
    ports: new Map([...ports].map(([id, list]) => [id, [...list.values()]])) };
}

/** Undo/redo of editor-only changes shouldn't launch another render. */
export function sameExecutionGraph(a: GraphDocument, b: GraphDocument): boolean {
  const execution = (d: GraphDocument) => ({
    nodes: d.nodes.map(({ id, type, typeVersion, parameters }) => ({ id, type, typeVersion, parameters })),
    edges: d.edges, repeatGroups: d.repeatGroups ?? [], selectedOutput: d.ui.selectedOutput,
  });
  return JSON.stringify(execution(a)) === JSON.stringify(execution(b));
}
