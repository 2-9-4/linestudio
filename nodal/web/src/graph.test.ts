import { describe, expect, it } from 'vitest';
import { connectionAllowed } from './graph';
import type { GraphDocument, GraphNodeDocument } from './types';

const node = (id: string, type: string): GraphNodeDocument => ({
  id, type, typeVersion: 1, position: { x: 0, y: 0 }, parameters: {},
});

function graph(nodes: GraphNodeDocument[], edges: GraphDocument['edges'] = []): GraphDocument {
  return {
    schemaVersion: 1, graphId: 'test', nodes, edges,
    ui: { viewport: { x: 0, y: 0, zoom: 1 }, selectedOutput: '', pinnedPreviews: [] },
  };
}

describe('typed graph connections', () => {
  it('rejects incompatible ports', () => {
    const document = graph([node('float', 'util/Float'), node('output', 'svg/SVGOutput')]);
    expect(connectionAllowed(document, {
      source: 'float', sourceHandle: 'value', target: 'output', targetHandle: 'geometry',
    })).toBe(false);
  });

  it('rejects cycles', () => {
    const document = graph([node('a', 'util/Reroute'), node('b', 'util/Reroute')], [{
      id: 'a-b', from: { node: 'a', port: 'output' }, to: { node: 'b', port: 'input' },
    }]);
    expect(connectionAllowed(document, {
      source: 'b', sourceHandle: 'output', target: 'a', targetHandle: 'input',
    })).toBe(false);
  });

  it('allows a compatible wire to replace an occupied input', () => {
    const document = graph([
      node('line-a', 'generate/Line'), node('line-b', 'generate/Line'),
      node('rotate', 'deform/Rotate'),
    ], [{
      id: 'a-rotate', from: { node: 'line-a', port: 'geometry' },
      to: { node: 'rotate', port: 'geometry' },
    }]);
    expect(connectionAllowed(document, {
      source: 'line-b', sourceHandle: 'geometry', target: 'rotate', targetHandle: 'geometry',
    })).toBe(true);
  });

  it('unifies generic switch inputs to one concrete type', () => {
    const document = graph([
      node('line', 'generate/Line'), node('float', 'util/Float'), node('switch', 'util/Switch'),
    ], [{
      id: 'line-a', from: { node: 'line', port: 'geometry' }, to: { node: 'switch', port: 'a' },
    }]);
    expect(connectionAllowed(document, {
      source: 'float', sourceHandle: 'value', target: 'switch', targetHandle: 'b',
    })).toBe(false);
  });
});
