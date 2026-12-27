import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { typeColors } from '../catalog';
import type { Diagnostic, GraphNodeDocument, NodeDescriptor, NodeTiming, ParameterDescriptor } from '../types';

export interface EditorNodeData extends Record<string, unknown> {
  document: GraphNodeDocument;
  descriptor: NodeDescriptor;
  diagnostics: Diagnostic[];
  timing?: NodeTiming;
  running: boolean;
  repeating: boolean;
  connectedInputKeys: ReadonlySet<string>;
  onParameterChange: (nodeId: string, key: string, value: unknown) => void;
  onEditAnnotation: (nodeId: string) => void;
}

export type EditorNode = Node<EditorNodeData, 'shade'>;

function ParameterEditor({
  nodeType,
  nodeId,
  parameter,
  value,
  onChange,
}: {
  nodeType: string;
  nodeId: string;
  parameter: ParameterDescriptor;
  value: unknown;
  onChange: EditorNodeData['onParameterChange'];
}) {
  const common = {
    className: 'nodrag node-parameter-input',
    'aria-label': parameter.label,
  };
  if (nodeType === 'gradient/PNG' && parameter.key === 'png_data') {
    const hasImage = typeof value === 'string' && value.length > 0;
    const hasColor = typeof value === 'string' && /^\d+x\d+x4:/.test(value);
    return <div className="png-parameter-editor">
      <input {...common} type="file" accept="image/png,.png"
        aria-label="Choose PNG image"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          try {
            const bitmap = await createImageBitmap(file);
            const scale = Math.min(1, 512 / bitmap.width, 512 / bitmap.height);
            const width = Math.max(1, Math.round(bitmap.width * scale));
            const height = Math.max(1, Math.round(bitmap.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d', { willReadFrequently: true });
            if (!context) throw new Error('Canvas image decoding is unavailable');
            context.drawImage(bitmap, 0, 0, width, height);
            bitmap.close();
            const rgba = context.getImageData(0, 0, width, height).data;
            let binary = '';
            for (let offset = 0; offset < rgba.length; offset += 0x8000)
              binary += String.fromCharCode(...rgba.subarray(offset, offset + 0x8000));
            onChange(nodeId, parameter.key, `${width}x${height}x4:${btoa(binary)}`);
          } catch (error) {
            console.error('Could not read PNG image', error);
          }
        }} />
      <small>{hasImage ? hasColor ? 'PNG loaded' : 'Re-upload PNG for RGB' : 'Choose a PNG'}</small>
    </div>;
  }
  if (nodeType === 'gradient/PNG' && parameter.key === 'scale') {
    const scale = Number(value ?? parameter.default);
    return <div className="png-scale-editor">
      <input className="nodrag" type="range" aria-label="Proportional image scale"
        min={parameter.minimum} max={parameter.maximum} step={parameter.step} value={scale}
        onChange={(event) => onChange(nodeId, parameter.key, event.target.valueAsNumber)} />
      <input {...common} type="number" min={parameter.minimum} max={parameter.maximum}
        step={parameter.step} value={scale}
        onChange={(event) => onChange(nodeId, parameter.key, event.target.valueAsNumber)} />
    </div>;
  }
  if (parameter.kind === 'boolean') {
    return <input {...common} type="checkbox" checked={Boolean(value)}
      onChange={(event) => onChange(nodeId, parameter.key, event.target.checked)} />;
  }
  if (parameter.kind === 'choice') {
    return (
      <select {...common} value={String(value ?? '')}
        onChange={(event) => onChange(nodeId, parameter.key, event.target.value)}>
        {parameter.choices?.map((choice) => <option value={choice} key={choice}>
          {parameter.key === 'first_layer' || (nodeType === 'gradient/Math' && parameter.key === 'operation') ? choice.replaceAll('_', ' ') : choice}
        </option>)}
      </select>
    );
  }
  if (parameter.kind === 'color') {
    return <input {...common} type="color" value={String(value ?? '#000000').slice(0, 7)}
      onChange={(event) => onChange(nodeId, parameter.key, event.target.value)} />;
  }
  if (parameter.kind === 'float' || parameter.kind === 'integer') {
    return <input {...common} type="number" value={Number(value ?? 0)} min={parameter.minimum}
      max={parameter.maximum} step={parameter.step}
      onChange={(event) => onChange(nodeId, parameter.key,
        parameter.kind === 'integer' ? Math.round(event.target.valueAsNumber) : event.target.valueAsNumber)} />;
  }
  return <input {...common} type="text" value={String(value ?? '')}
    onChange={(event) => onChange(nodeId, parameter.key, event.target.value)} />;
}

// Operand conventions for operations whose argument order is not obvious.
const gradientMathHints: Record<string, string> = {
  multiply_add: 'A × B + C',
  logarithm: 'Log of A in base B.',
  atan2: 'Angle of (x=B, y=A), in radians.',
  smooth_min: 'Smooth minimum of A and B; C is smoothing radius.',
  smooth_max: 'Smooth maximum of A and B; C is smoothing radius.',
  compare: '1 if A and B differ by at most |C|, otherwise 0.',
  step: '1 when A ≥ B, otherwise 0.',
  smoothstep: 'Ease A between edges B and C.',
  clamp: 'Bound A between B and C.',
  lerp: 'Interpolate A toward B with factor C.',
  wrap: 'Repeat A between bounds B and C.',
  ping_pong: 'Reflect A between 0 and |B|.',
  snap: 'Round A down to a multiple of |B|.',
  scale: 'A × B scalar (ignores B field).',
  'add scalar': 'A + B scalar (ignores B field).',
};

function NodeCardComponent({ data, selected }: NodeProps<EditorNode>) {
  const supportsSizeOverride = data.descriptor.parameters.some((parameter) => parameter.key === 'override_size');
  const hasShapeInput = data.descriptor.inputs.some((port) =>
    ['Geometry2D', 'ScalarField2D', 'FieldOrAttribute', 'Generic', 'Histogram'].includes(port.type) &&
    data.connectedInputKeys.has(port.key));
  const inheritsSize = supportsSizeOverride && hasShapeInput &&
    !data.document.parameters.override_size && !data.connectedInputKeys.has('override_size');
  const visibleParameters = data.descriptor.type === 'util/RepeatIndex' ? []
    : data.descriptor.parameters.filter((parameter) => {
      if (parameter.key === 'override_size') return hasShapeInput;
      if (inheritsSize && (parameter.key === 'width' || parameter.key === 'height'))
        return data.connectedInputKeys.has(parameter.key);
      return true;
    });
  const legacyPattern = data.descriptor.type === 'output/RotaryToolpath' &&
    !('first_layer' in data.document.parameters) && !('other_layers' in data.document.parameters)
    ? data.document.parameters.layer_pattern : undefined;
  const legacyFirst = legacyPattern === 'all' ? 'both' : 'theta_rings';
  const legacyOther = legacyPattern === 'alternate_theta_axial' ? 'alternate' : 'both';
  const parameterKeys = new Set(data.descriptor.parameters.map((parameter) => parameter.key));
  const dataInputs = data.descriptor.type === 'util/RepeatIndex' ? []
    : data.descriptor.inputs.filter((port) => !parameterKeys.has(port.key));
  const error = data.diagnostics.some((diagnostic) => diagnostic.severity === 'error');
  const warning = data.diagnostics.some((diagnostic) => diagnostic.severity === 'warning');
  return (
    <article className={`node-card ${selected ? 'selected' : ''} ${error ? 'error' : warning ? 'warning' : ''}`}>
      <header className="node-card-header">
        <div className="node-title">
          <span title={data.document.label || data.descriptor.title}>{data.document.label || data.descriptor.title}</span>
          {data.document.label && <small className="node-type-subtitle">{data.descriptor.title}</small>}
          {data.repeating && <small className="repeat-badge">× repeat</small>}
        </div>
        <div className="node-header-actions">
          <span className={`node-state ${data.running ? 'running' : ''}`}>
            {data.running ? 'running' : data.timing ? `${data.timing.milliseconds.toFixed(1)} ms` : 'idle'}
          </span>
          <button type="button" className="nodrag node-annotation-button" title="Edit label and comment"
            aria-label={`Edit annotation for ${data.document.label || data.descriptor.title}`}
            onClick={(event) => { event.stopPropagation(); data.onEditAnnotation(data.document.id); }}>✎</button>
        </div>
      </header>

      {data.document.comment && <div className="node-comment" title={data.document.comment}>{data.document.comment}</div>}

      {dataInputs.map((port) => (
        <div className="node-port-row input-row" key={`input-${port.key}`}>
          <Handle id={port.key} type="target" position={Position.Left}
            style={{ backgroundColor: typeColors[port.type] }} />
          <span>{port.label}</span><small>{port.type}</small>
        </div>
      ))}

      <div className="node-parameters">
        {inheritsSize && <div className="node-size-note">Size from input</div>}
        {data.document.type === 'gradient/Math' && <div className="node-size-note">
          Scalars are used when their field input is unconnected. Trig uses radians.
          {!data.connectedInputKeys.has('operation') && gradientMathHints[String(data.document.parameters.operation)] &&
            <div>{gradientMathHints[String(data.document.parameters.operation)]}</div>}
        </div>}
        {legacyPattern === 'alternate_theta_full' && <div className="node-size-note">
          Legacy theta/full alternation is active. Change a layer setting to replace it.
          <button type="button" onClick={() => data.onParameterChange(data.document.id, 'first_layer', 'theta_rings')}>
            Use new settings
          </button>
        </div>}
        {visibleParameters.map((parameter) => {
          const port = data.descriptor.inputs.find((input) => input.key === parameter.key);
          const connected = port && data.connectedInputKeys.has(port.key);
          return (
            <label className="node-parameter-row" key={parameter.key}>
              {port && <Handle id={parameter.key} type="target" position={Position.Left}
                style={{ backgroundColor: typeColors[port.type] }} />}
              <span>{parameter.label}</span>
              {connected
                ? <small>{port.type}</small>
                : <ParameterEditor nodeId={data.document.id} parameter={parameter}
                    nodeType={data.document.type}
                    value={data.document.parameters[parameter.key] ??
                      (legacyPattern && parameter.key === 'first_layer' ? legacyFirst :
                       legacyPattern && parameter.key === 'other_layers' ? legacyOther : parameter.default)}
                    onChange={data.onParameterChange} />}
            </label>
          );
        })}
      </div>

      {data.descriptor.outputs.map((port) => (
        <div className="node-port-row output-row" key={`output-${port.key}`}>
          <small>{port.type}</small><span>{port.label}</span>
          <Handle id={port.key} type="source" position={Position.Right}
            style={{ backgroundColor: typeColors[port.type] }} />
        </div>
      ))}

      {data.diagnostics.length > 0 && (
        <div className="node-diagnostics" title={data.diagnostics.map((item) => item.message).join('\n')}>
          {data.diagnostics[0].message}
        </div>
      )}
    </article>
  );
}

export const NodeCard = memo(NodeCardComponent);
