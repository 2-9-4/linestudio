import type { GraphDocument } from './types';

export const defaultGraph: GraphDocument = {
  schemaVersion: 1,
  graphId: crypto.randomUUID(),
  nodes: [
    {
      id: 'line',
      type: 'generate/Line',
      typeVersion: 1,
      position: { x: 80, y: 160 },
      parameters: {
        x1: 80, y1: 350, x2: 820, y2: 350,
        stroke: '#15171e', stroke_width: 3,
      },
    },
    {
      id: 'rotate',
      type: 'deform/Rotate',
      typeVersion: 1,
      position: { x: 430, y: 160 },
      parameters: { angle: -8, cx: 450, cy: 350 },
    },
    {
      id: 'output',
      type: 'svg/SVGOutput',
      typeVersion: 1,
      position: { x: 780, y: 160 },
      parameters: {
        file_name: 'output', width: 900, height: 700,
        background_color: '#f6f2e8', background: true,
      },
    },
  ],
  edges: [
    { id: 'line-rotate', from: { node: 'line', port: 'geometry' }, to: { node: 'rotate', port: 'geometry' } },
    { id: 'rotate-output', from: { node: 'rotate', port: 'geometry' }, to: { node: 'output', port: 'geometry' } },
  ],
  ui: {
    viewport: { x: 0, y: 0, zoom: 1 },
    selectedOutput: 'output',
    pinnedPreviews: [],
  },
};
