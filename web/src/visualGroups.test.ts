import { describe, expect, it } from 'vitest';
import { addVisualMembers, createVisualGroup, groupBounds, groupNodeId, moveVisualGroup,
  normalizeVisualGroups, projectVisualGroups, removeVisualMembers, sameExecutionGraph } from './visualGroups';
import type { GraphDocument, GraphNodeDocument } from './types';

const node = (id: string, x: number, y: number): GraphNodeDocument => ({
  id, type: 'util/Reroute', typeVersion: 1, position: { x, y }, parameters: {}, label: id.toUpperCase(),
});
const example = (): GraphDocument => ({
  schemaVersion: 1, graphId: 'group-test',
  nodes: [node('a', 0, 0), node('b', 300, 0), node('c', 600, 100), node('d', 900, 100)],
  edges: [
    { id: 'a-b', from: { node: 'a', port: 'output' }, to: { node: 'b', port: 'input' } },
    { id: 'b-c', from: { node: 'b', port: 'output' }, to: { node: 'c', port: 'input' } },
    { id: 'b-d', from: { node: 'b', port: 'output' }, to: { node: 'd', port: 'input' } },
    { id: 'c-d', from: { node: 'c', port: 'output' }, to: { node: 'd', port: 'input' } },
  ],
  ui: { viewport: { x: 0, y: 0, zoom: 1 }, selectedOutput: 'd', pinnedPreviews: [] },
});

describe('visual groups', () => {
  it('keeps group operations separate from execution and ensures unique membership', () => {
    const d = example();
    const grouped = createVisualGroup(d, new Set(['a', 'b']), 'one');
    const added = addVisualMembers(grouped, 'one', new Set(['b', 'c']));
    expect(added.visualGroups?.[0].nodeIds).toEqual(['a', 'b', 'c']);
    expect(createVisualGroup(added, new Set(['a', 'd']), 'two')).toBe(added);
    const removed = removeVisualMembers(added, new Set(['a', 'b', 'c']));
    expect(removed.visualGroups).toEqual([]);
    expect(sameExecutionGraph(d, removed)).toBe(true);
    expect(sameExecutionGraph(d, { ...d, nodes: d.nodes.map(n => ({ ...n, comment: 'note' })) })).toBe(true);
  });

  it('projects boundaries once per endpoint while retaining all real edges', () => {
    const d = createVisualGroup(example(), new Set(['a', 'b']), 'one');
    d.visualGroups![0].collapsed = true;
    const before = structuredClone(d);
    const p = projectVisualGroups(d);
    expect(p.hidden).toEqual(new Set(['a', 'b']));
    expect(p.ports.get('one')).toEqual([{ id: 'b:output', direction: 'output', label: 'B · output', type: 'Generic' }]);
    expect(p.edges.map(({ edge }) => edge.id)).toEqual(['b-c', 'b-d', 'c-d']);
    expect(p.edges[0].edge.from).toEqual({ node: groupNodeId('one'), port: 'b:output' });
    expect(p.edges[1].edge.from).toEqual(p.edges[0].edge.from);
    expect(p.edges[2].projected).toBe(false);
    expect(d).toEqual(before);
    d.visualGroups![0].collapsed = false;
    expect(projectVisualGroups(d).edges.map(({ edge }) => edge)).toEqual(d.edges);
  });

  it('routes edges between two collapsed groups to both proxy endpoints', () => {
    const d = createVisualGroup(createVisualGroup(example(), new Set(['a', 'b']), 'one'),
      new Set(['c', 'd']), 'two');
    d.visualGroups!.forEach(g => g.collapsed = true);
    const p = projectVisualGroups(d);
    expect(p.edges.map(({edge}) => edge.id)).toEqual(['b-c', 'b-d']);
    expect(p.edges[0].edge.to).toEqual({ node: groupNodeId('two'), port: 'c:input' });
    expect(p.ports.get('two')).toHaveLength(2);
  });

  it('moves all members by the same delta without affecting other nodes', () => {
    const d = createVisualGroup(example(), new Set(['a', 'b']), 'one');
    const group = d.visualGroups![0];
    const bounds = groupBounds(group, d.nodes, new Map());
    const moved = moveVisualGroup(d, group, { x: bounds.x + 90, y: bounds.y - 20 }, new Map());
    expect(moved.nodes.map(n => n.position)).toEqual([
      { x: 90, y: -20 }, { x: 390, y: -20 }, { x: 600, y: 100 }, { x: 900, y: 100 },
    ]);
    expect(sameExecutionGraph(d, moved)).toBe(true);
  });

  it('normalizes stale and duplicated saved group memberships', () => {
    const d = example();
    d.visualGroups = [
      { id: 'one', label: 'One', nodeIds: ['a', 'a', 'missing', 'b'], collapsed: true },
      { id: 'two', label: 'Two', nodeIds: ['b', 'c'], collapsed: false },
      { id: 'three', label: 'Empty', nodeIds: ['missing'], collapsed: true },
    ];
    expect(normalizeVisualGroups(d).map(g => g.nodeIds)).toEqual([['a', 'b'], ['c']]);
  });
});
