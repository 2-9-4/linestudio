import { catalogByType, typesCompatible } from './catalog';
import type { GraphDocument, ValueType } from './types';

export interface ConnectionCandidate {
  source: string | null;
  sourceHandle: string | null;
  target: string | null;
  targetHandle: string | null;
}

export function hasPath(document: GraphDocument, from: string, to: string): boolean {
  const adjacency = new Map<string, string[]>();
  for (const edge of document.edges) {
    const values = adjacency.get(edge.from.node) ?? [];
    values.push(edge.to.node);
    adjacency.set(edge.from.node, values);
  }
  const pending = [from];
  const visited = new Set<string>();
  while (pending.length) {
    const node = pending.pop()!;
    if (node === to) return true;
    if (!visited.add(node)) continue;
    pending.push(...(adjacency.get(node) ?? []));
  }
  return false;
}

function resolvedOutputType(
  document: GraphDocument,
  nodeId: string,
  portKey: string,
  visited = new Set<string>(),
): ValueType {
  const node = document.nodes.find((candidate) => candidate.id === nodeId);
  const descriptor = node && catalogByType.get(node.type);
  const declared = descriptor?.outputs.find((port) => port.key === portKey)?.type ?? 'None';
  if (declared !== 'Generic' || visited.has(nodeId)) return declared;
  visited.add(nodeId);
  for (const edge of document.edges) {
    if (edge.to.node !== nodeId) continue;
    const inferred = resolvedOutputType(document, edge.from.node, edge.from.port, visited);
    if (inferred !== 'Generic' && inferred !== 'None') return inferred;
  }
  return 'Generic';
}

function genericBinding(document: GraphDocument, nodeId: string): ValueType {
  for (const edge of document.edges) {
    if (edge.to.node !== nodeId) continue;
    const targetNode = document.nodes.find((node) => node.id === nodeId);
    const target = targetNode && catalogByType.get(targetNode.type)?.inputs.find(
      (port) => port.key === edge.to.port,
    );
    if (target?.type !== 'Generic') continue;
    const inferred = resolvedOutputType(document, edge.from.node, edge.from.port);
    if (inferred !== 'Generic' && inferred !== 'None') return inferred;
  }
  return 'Generic';
}

export function connectionAllowed(document: GraphDocument, connection: ConnectionCandidate): boolean {
  const { source, sourceHandle, target, targetHandle } = connection;
  if (!source || !target || !sourceHandle || !targetHandle || source === target) return false;
  const sourceDocument = document.nodes.find((node) => node.id === source);
  const targetDocument = document.nodes.find((node) => node.id === target);
  const sourcePort = sourceDocument && catalogByType.get(sourceDocument.type)?.outputs.find(
    (port) => port.key === sourceHandle,
  );
  const targetPort = targetDocument && catalogByType.get(targetDocument.type)?.inputs.find(
    (port) => port.key === targetHandle,
  );
  if (!sourcePort || !targetPort) return false;

  let sourceType = resolvedOutputType(document, source, sourceHandle);
  let targetType = targetPort.type;
  const sourceBinding = sourceType === 'Generic' ? genericBinding(document, source) : sourceType;
  const targetBinding = targetType === 'Generic' ? genericBinding(document, target) : targetType;
  if (sourceBinding !== 'Generic') sourceType = sourceBinding;
  if (targetBinding !== 'Generic') targetType = targetBinding;
  if (!typesCompatible(sourceType, targetType)) return false;
  if (document.edges.some((edge) => edge.to.node === target && edge.to.port === targetHandle)) return false;
  return !hasPath(document, target, source);
}
