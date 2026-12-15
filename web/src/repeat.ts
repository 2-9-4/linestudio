import { catalogByType, defaultParameters } from './catalog';
import type { GraphDocument, GraphEdgeDocument, GraphNodeDocument, RepeatGroupDocument } from './types';

export const MAX_REPEAT_COUNT = 64;
export const REPEAT_INDEX_TYPE = 'util/RepeatIndex';
export const REPEAT_COLLECT_TYPE = 'util/RepeatCollect';

function repeatNodeId(groupId: string, nodeId: string, index: number): string {
  return `${nodeId}__${groupId}__${index}`;
}

function cloneEdge(edge: GraphEdgeDocument, id: string,
                   fromNode: string, toNode: string, toPort = edge.to.port): GraphEdgeDocument {
  return { id, from: { ...edge.from, node: fromNode }, to: { ...edge.to, node: toNode, port: toPort } };
}

function validateMembers(document: GraphDocument, selected: ReadonlySet<string>): GraphNodeDocument[] {
  const members = document.nodes.filter((node) => selected.has(node.id));
  if (!members.length) throw new Error('Select one or more nodes to repeat.');
  if (members.some((node) => catalogByType.get(node.type)?.sink))
    throw new Error('Move output nodes outside the repeat group.');
  for (const edge of document.edges) {
    if (!selected.has(edge.from.node) || selected.has(edge.to.node)) continue;
    const source = document.nodes.find((node) => node.id === edge.from.node);
    const outputType = source && catalogByType.get(source.type)?.outputs.find((port) => port.key === edge.from.port)?.type;
    if (outputType !== 'Geometry2D')
      throw new Error('Repeat group outputs must be geometry so their iterations can be combined.');
  }
  return members;
}

/** Create one repeat group from the selection, including its per-iteration index source. */
export function createRepeatGroup(
  document: GraphDocument,
  selected: ReadonlySet<string>,
  count = 3,
): GraphDocument {
  if (document.repeatGroups?.length) throw new Error('Only one repeat group is supported per graph right now.');
  const members = validateMembers(document, selected);
  const boundedCount = Math.max(1, Math.min(MAX_REPEAT_COUNT, Math.round(count)));
  const groupId = crypto.randomUUID();
  const minX = Math.min(...members.map((node) => node.position.x));
  const minY = Math.min(...members.map((node) => node.position.y));
  const indexNode: GraphNodeDocument = {
    id: `repeat-index-${groupId}`,
    type: REPEAT_INDEX_TYPE,
    typeVersion: catalogByType.get(REPEAT_INDEX_TYPE)?.version ?? 1,
    position: { x: minX - 235, y: minY },
    parameters: defaultParameters(REPEAT_INDEX_TYPE),
  };
  return {
    ...document,
    nodes: [...document.nodes, indexNode],
    repeatGroups: [{ id: groupId, nodeIds: [...selected, indexNode.id], count: boundedCount }],
  };
}

export function extendRepeatGroup(document: GraphDocument, selected: ReadonlySet<string>): GraphDocument {
  const group = document.repeatGroups?.[0];
  if (!group) throw new Error('Create a repeat group first.');
  const members = new Set([...group.nodeIds, ...selected]);
  validateMembers(document, members);
  return { ...document, repeatGroups: [{ ...group, nodeIds: [...members] }] };
}

/** Expand the editor's repeat group into an ordinary DAG for the native/WASM runtime. */
export function expandRepeatGroups(document: GraphDocument): GraphDocument {
  const group = document.repeatGroups?.[0];
  if (!group) return document;
  const count = Math.max(1, Math.min(MAX_REPEAT_COUNT, Math.round(group.count)));
  const memberIds = new Set(group.nodeIds);
  const members = document.nodes.filter((node) => memberIds.has(node.id));
  if (!members.length) return { ...document, repeatGroups: [] };
  const remainingNodes = document.nodes.filter((node) => !memberIds.has(node.id));
  const remainingEdges = document.edges.filter((edge) =>
    !memberIds.has(edge.from.node) && !memberIds.has(edge.to.node));
  const copies: GraphNodeDocument[] = [];
  const copiedEdges: GraphEdgeDocument[] = [];
  const collectors = new Map<string, { id: string; sourceNode: string; sourcePort: string }>();

  for (const edge of document.edges) {
    const fromInside = memberIds.has(edge.from.node);
    const toInside = memberIds.has(edge.to.node);
    if (fromInside && !toInside) {
      const key = `${edge.from.node}\u0000${edge.from.port}`;
      if (!collectors.has(key)) collectors.set(key, {
        id: `repeat-collect-${group.id}-${collectors.size}`,
        sourceNode: edge.from.node,
        sourcePort: edge.from.port,
      });
    }
  }

  for (let index = 0; index < count; index += 1) {
    for (const original of members) {
      const id = repeatNodeId(group.id, original.id, index);
      const clone = structuredClone(original);
      clone.id = id;
      if (clone.type === REPEAT_INDEX_TYPE) {
        clone.parameters.index = index;
        clone.parameters.count = count;
      }
      copies.push(clone);
    }
    for (const edge of document.edges) {
      const fromInside = memberIds.has(edge.from.node);
      const toInside = memberIds.has(edge.to.node);
      if (!fromInside && !toInside) continue;
      if (fromInside && toInside) {
        copiedEdges.push(cloneEdge(edge, `${edge.id}__repeat_${index}`,
          repeatNodeId(group.id, edge.from.node, index), repeatNodeId(group.id, edge.to.node, index)));
      } else if (!fromInside && toInside) {
        copiedEdges.push(cloneEdge(edge, `${edge.id}__repeat_${index}`,
          edge.from.node, repeatNodeId(group.id, edge.to.node, index)));
      } else if (fromInside && !toInside) {
        const key = `${edge.from.node}\u0000${edge.from.port}`;
        const collector = collectors.get(key)!;
        copiedEdges.push(cloneEdge(edge, `${edge.id}__repeat_${index}`,
          repeatNodeId(group.id, edge.from.node, index), collector.id, `iteration_${index}`));
      }
    }
  }

  const collectorNodes: GraphNodeDocument[] = [];
  const collectorEdges: GraphEdgeDocument[] = [];
  for (const collector of collectors.values()) {
    const source = members.find((node) => node.id === collector.sourceNode)!;
    const sourcePortType = catalogByType.get(source.type)?.outputs.find((port) => port.key === collector.sourcePort)?.type;
    if (sourcePortType !== 'Geometry2D')
      throw new Error('Repeat group outputs must be geometry so their iterations can be combined.');
    collectorNodes.push({
      id: collector.id,
      type: REPEAT_COLLECT_TYPE,
      typeVersion: catalogByType.get(REPEAT_COLLECT_TYPE)?.version ?? 1,
      position: { x: source.position.x + 250, y: source.position.y },
      parameters: defaultParameters(REPEAT_COLLECT_TYPE),
    });
    const outgoing = document.edges.filter((edge) => memberIds.has(edge.from.node) &&
      edge.from.node === collector.sourceNode && edge.from.port === collector.sourcePort &&
      !memberIds.has(edge.to.node));
    for (const edge of outgoing) {
      collectorEdges.push({ id: `${edge.id}__repeat_join`,
        from: { node: collector.id, port: 'geometry' }, to: structuredClone(edge.to) });
    }
  }

  return {
    ...document,
    nodes: [...remainingNodes, ...copies, ...collectorNodes],
    edges: [...remainingEdges, ...copiedEdges, ...collectorEdges],
    repeatGroups: [],
  };
}

export function repeatGroupForNode(document: GraphDocument, nodeId: string): RepeatGroupDocument | undefined {
  return document.repeatGroups?.find((group) => group.nodeIds.includes(nodeId));
}
