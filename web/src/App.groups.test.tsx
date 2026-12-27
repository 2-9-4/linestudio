import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GraphDocument } from './types';

const mock = vi.hoisted(() => ({
  loadGraph: vi.fn(async () => []),
  applyEdits: vi.fn(async () => []),
  evaluate: vi.fn(async (revision: number) => ({
    operation: 'evaluate', revision, cancelled: false, diagnostics: [], executedNodes: [], timings: [], sinks: {},
  })),
  save: vi.fn(),
  props: undefined as any,
}));
vi.mock('./runtime/client', () => ({
  RuntimeClient: class {
    loadGraph = mock.loadGraph;
    applyEdits = mock.applyEdits;
    evaluate = mock.evaluate;
    setActiveSinks = vi.fn(async () => {});
    setProgressHandler = vi.fn();
    dispose = vi.fn();
  },
}));
vi.mock('./export', () => ({
  downloadGraph: mock.save,
  downloadRuntimeArchive: vi.fn(),
  downloadRuntimeValue: vi.fn(),
}));
vi.mock('./components/Preview', () => ({ Preview: () => null }));
// Exercise the real node/group cards and App document callbacks without canvas
// layout or WASM. The browser regression separately covers React Flow itself.
vi.mock('@xyflow/react', () => ({
  ReactFlow: (props: any) => {
    mock.props = props;
    return <div>{props.nodes.filter((node: any) => !node.hidden).map((node: any) => {
      const Card = props.nodeTypes[node.type];
      return <div key={node.id} data-testid={node.id}><Card {...node} /></div>;
    })}</div>;
  },
  Background: () => null,
  Controls: () => null,
  MiniMap: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right' },
  ConnectionLineType: { Bezier: 'bezier' },
  addEdge: vi.fn(),
  useUpdateNodeInternals: () => vi.fn(),
}));
import App from './App';
import { defaultGraph } from './defaultGraph';

afterEach(() => { cleanup(); vi.clearAllMocks(); });

function savedGraph(): GraphDocument {
  fireEvent.click(screen.getByRole('button', { name: 'Save Flow' }));
  return JSON.parse(mock.save.mock.lastCall![0]);
}

describe('editor groups and annotations', () => {
  it('edits, groups, collapses, moves, undoes, and ungroups without evaluating', async () => {
    render(<App />);
    await waitFor(() => expect(mock.evaluate).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'Edit annotation for Line' }));
    let dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'Base pattern' } });
    fireEvent.change(within(dialog).getByLabelText('Comment'), { target: { value: 'Before rotation.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Base pattern')).toBeVisible();
    expect(screen.getByText('Before rotation.')).toBeVisible();
    act(() => mock.props.onNodesChange([
      { type: 'select', id: 'line', selected: true },
      { type: 'select', id: 'rotate', selected: true },
    ]));
    fireEvent.click(screen.getByRole('button', { name: 'Group Selection' }));
    dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Label'), { target: { value: 'Pattern' } });
    fireEvent.change(within(dialog).getByLabelText('Comment'), { target: { value: 'Pattern operations' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(screen.getByText('Pattern operations')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Pattern' }));
    expect(screen.queryByTestId('line')).not.toBeInTheDocument();
    expect(screen.getByText('Rotate · geometry')).toBeVisible();
    expect(mock.props.edges).toHaveLength(1);
    expect(mock.props.edges[0].reconnectable).toBe(false);
    const frame = mock.props.nodes.find((n: any) => n.type === 'visualGroup');
    act(() => {
      mock.props.onNodeDragStart();
      mock.props.onNodesChange([{ type: 'position', id: frame.id,
        position: { x: frame.position.x + 100, y: frame.position.y + 50 } }]);
      mock.props.onNodeDragStop();
    });
    let saved = savedGraph();
    expect(saved.nodes[0].position.x).toBe(defaultGraph.nodes[0].position.x + 100);
    expect(saved.nodes[1].position.y).toBe(defaultGraph.nodes[1].position.y + 50);
    expect(saved.nodes[2].position).toEqual(defaultGraph.nodes[2].position);
    expect(saved.edges).toEqual(defaultGraph.edges);
    expect(saved.visualGroups![0]).toMatchObject({ label: 'Pattern', comment: 'Pattern operations', collapsed: true });
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(savedGraph().nodes[0].position).toEqual(defaultGraph.nodes[0].position);
    fireEvent.click(screen.getByRole('button', { name: 'Redo' }));
    expect(savedGraph().nodes[0].position.x).toBe(defaultGraph.nodes[0].position.x + 100);
    fireEvent.click(screen.getByRole('button', { name: 'Expand Pattern' }));
    expect(screen.getByTestId('line')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Ungroup' }));
    saved = savedGraph();
    expect(saved.visualGroups).toEqual([]);
    expect(saved.edges).toEqual(defaultGraph.edges);
    expect(saved.nodes[0]).toMatchObject({ label: 'Base pattern', comment: 'Before rotation.' });
    expect(mock.loadGraph).toHaveBeenCalledTimes(1);
    expect(mock.evaluate).toHaveBeenCalledTimes(1);
    expect(mock.applyEdits).not.toHaveBeenCalled();
  });
});
