import { memo, useEffect } from 'react';
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react';
import { typeColors } from '../catalog';
import type { GroupBounds, GroupPort } from '../visualGroups';
import type { VisualGroupDocument } from '../types';

export interface VisualGroupData extends Record<string, unknown> {
  group: VisualGroupDocument;
  bounds: GroupBounds;
  ports: GroupPort[];
  canAdd: boolean;
  warnings: number;
  onToggle: (id: string) => void;
  onEdit: (id: string) => void;
  onUngroup: (id: string) => void;
  onAdd: (id: string) => void;
  onSelect: (id: string) => void;
}
export type VisualGroupNode = Node<VisualGroupData, 'visualGroup'>;

function VisualGroupCardComponent({ id, data }: NodeProps<VisualGroupNode>) {
  const { group } = data;
  const updateInternals = useUpdateNodeInternals();
  const handles = data.ports.map((p) => p.direction + p.id).join(',');
  useEffect(() => { updateInternals(id); }, [id, group.collapsed, handles, updateInternals]);
  return <section className={`visual-group-card ${group.collapsed ? 'collapsed' : 'expanded'}`}
    style={group.collapsed ? undefined : { width: data.bounds.width, height: data.bounds.height }}>
    <header className="visual-group-header">
      <div className="visual-group-title-row">
        <button className="nodrag group-toggle" type="button" aria-expanded={!group.collapsed}
          aria-label={(group.collapsed ? 'Expand ' : 'Collapse ') + group.label}
          onClick={() => data.onToggle(group.id)}>{group.collapsed ? '▸' : '▾'}</button>
        <strong title={group.label}>{group.label}</strong>
        <span className="group-count">{group.nodeIds.length} nodes{data.warnings ? ` · ${data.warnings} issues` : ''}</span>
      </div>
      {group.comment && <div className="group-comment" title={group.comment}>{group.comment}</div>}
      <div className="group-actions nodrag">
        <button type="button" onClick={() => data.onEdit(group.id)}>Edit</button>
        <button type="button" onClick={() => data.onSelect(group.id)} disabled={group.collapsed}>Select</button>
        <button type="button" onClick={() => data.onAdd(group.id)} disabled={!data.canAdd}>Add selection</button>
        <button type="button" onClick={() => data.onUngroup(group.id)}>Ungroup</button>
      </div>
    </header>
    {group.collapsed && <div className="group-boundary-ports" title="Expand the group to edit its connections">
      {data.ports.map((port) => <div key={port.direction + port.id}
        className={`node-port-row ${port.direction === 'output' ? 'output-row' : 'input-row'}`}>
        {port.direction === 'input' && <Handle id={port.id} type="target" position={Position.Left}
          isConnectable={false} style={{ backgroundColor: typeColors[port.type] }} />}
        <span title={port.label}>{port.label}</span>
        {port.direction === 'output' && <Handle id={port.id} type="source" position={Position.Right}
          isConnectable={false} style={{ backgroundColor: typeColors[port.type] }} />}
      </div>)}
    </div>}
  </section>;
}

export const VisualGroupCard = memo(VisualGroupCardComponent);
