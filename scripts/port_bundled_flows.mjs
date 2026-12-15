#!/usr/bin/env node

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(readFileSync(join(root, 'web/src/generated/catalog.json'), 'utf8'));
const catalogByType = new Map(catalog.map((node) => [node.type, node]));
const outputRoot = join(root, 'flows');

// LiteGraph persists widgets as a positional array. Several nodes accumulated
// standalone widgets (which do not appear in `inputs`) or were renamed over
// the years, so descriptor order alone is not a safe migration strategy.
const legacyLayouts = new Map(Object.entries({
  'util/BucketFilter': ['minimum', 'maximum'],
  'generate/CirclePacking': ['width', 'height', 'margin', 'min_radius', 'max_radius', 'attempts', 'stroke', 'stroke_width', 'seed'],
  'deform/Extrude3D': ['height', 'angle', null, 'stroke', 'stroke_width'],
  '3d/Extrude3D': ['max_height', 'base_height', 'color'],
  'color/FillColor': [null, 'opacity', null, null],
  'deform/FilletCorners': ['max_radius', 'resolution', 'mode'],
  'util/FilterMergeSegments': ['minimum'],
  'deform/Fisheye': ['strength', 'cx', 'cy', 'radius'],
  'fitness/MinArea': ['minimum'],
  'fitness/MinAspect': ['minimum'],
  'util/Math': ['a', 'b', 'operation'],
  'gradient/Math': ['operation', 'value'],
  'gradient/Offset': ['offset_x', 'offset_y'],
  'gradient/Remap': ['output_min', 'output_max', 'input_min', 'input_max', 'sample_x', 'sample_y', 'sample_width', 'sample_height'],
  'generate/SquareGrid': ['width', 'height', 'cols', 'rows', 'stroke', 'stroke_width'],
  'generate/HalftoneDither': ['width', 'height', 'spacing', null, 'max_radius', null, null, null, 'color'],
  'deform/HatchFill': ['angle', null, 'spacing', null],
  'deform/InscribedSquare': [null, null, null],
  'deform/Rotate': ['angle', 'cx', 'cy'],
  'util/SeedVariations': ['base', 'count', 'step', null],
  'util/Switch': ['which'],
  'generate/TriSubdiv': ['width', 'height', 'base_size', 'max_level', 'stroke', 'stroke_width', 'cx', 'cy', 'pattern'],
  'deform/LineCrackle': [null, null, null],
  'color/CellColors': ['colors', 'seed', 'mode'],
  'deform/Offset': ['mode', 'clamp', 'round', 'resolution', 'distance'],
  'deform/TopoRound': ['mode', 'resolution', 'radius'],
}));

function translateLegacyValue(type, key, value) {
  if (type === 'util/Math' && key === 'operation') {
    return ({ '+': 'add', '-': 'subtract', '*': 'multiply', '/': 'divide', '%': 'modulo',
      '^': 'power', min: 'min', max: 'max' })[value] ?? 'add';
  }
  if (type === 'util/Switch' && key === 'which') return value === 'B' ? 1 : 0;
  if (type === '3d/Boolean3D' && key === 'operation') {
    return ({ subtract: 'difference', intersect: 'intersection' })[value] ?? value;
  }
  if (type === 'deform/Offset' && (key === 'clamp' || key === 'round')) return Boolean(value);
  return value;
}

function candidateKeys(name, direction) {
  const normalized = name.toLowerCase();
  const keys = [];
  if (/^(cells|elements|svg_element)$/.test(normalized)) keys.push('geometry');
  if (normalized === 'shells') keys.push('shells', 'geometry');
  if (/^svg_[1-4]$/.test(normalized)) keys.push(`geometry_${normalized.at(-1)}`);
  if (/^mesh3d_[1-4]$/.test(normalized)) keys.push(`mesh_${normalized.at(-1)}`);
  if (normalized === 'mesh3d') keys.push('mesh');
  if (normalized === 'gradient') {
    if (direction === 'output') keys.push('field', 'output', 'gradient');
    else keys.push('gradient', 'input', 'field');
  }
  if (normalized === 'gradient_a') keys.push('a');
  if (normalized === 'gradient_b') keys.push('b');
  if (normalized === 'gradient/attribute') keys.push(direction === 'output' ? 'output' : 'input');
  if (normalized === 'angle_grad') keys.push('angle_field');
  if (normalized === 'spacing_grad') keys.push('spacing_field');
  if (normalized === 'amplitude') keys.push('amplitude_field');
  if (normalized === 'noise') keys.push('noise_field');
  if (normalized === 'mesh3d_a') keys.push('a');
  if (normalized === 'mesh3d_b') keys.push('b');
  if (normalized === 'out') keys.push('output');
  if (normalized === 'in') keys.push('input');
  keys.push(name);
  return [...new Set(keys)];
}

function compatible(source, target) {
  if (!source || source === target || source === 'Generic' || target === 'Generic') return true;
  if (target === 'FieldOrAttribute') return source === 'ScalarField2D' || source === 'AttributeArray';
  if (source === 'FieldOrAttribute') return target === 'ScalarField2D' || target === 'AttributeArray';
  return (source === 'Int32' || source === 'Float64') && (target === 'Int32' || target === 'Float64');
}

function matchPort(descriptor, legacyName, legacySlot, direction, sourceType) {
  const ports = descriptor[direction === 'input' ? 'inputs' : 'outputs'];
  for (const key of candidateKeys(legacyName, direction)) {
    const port = ports.find((candidate) => candidate.key === key && compatible(sourceType, candidate.type));
    if (port) return port.key;
  }
  const positional = ports[legacySlot];
  if (positional && compatible(sourceType, positional.type)) return positional.key;
  return ports.find((port) => compatible(sourceType, port.type))?.key;
}

function portFlow(input, relativeName) {
  const nodes = [];
  const legacyById = new Map(input.nodes.map((node) => [node.id, node]));
  for (const legacy of input.nodes) {
    const descriptor = catalogByType.get(legacy.type);
    if (!descriptor) continue;
    const parameters = Object.fromEntries(descriptor.parameters.map((parameter) =>
      [parameter.key, parameter.default]));
    const values = legacy.widgets_values ?? [];
    let layout = legacyLayouts.get(legacy.type) ?? descriptor.parameters.map((parameter) => parameter.key);

    // The original Spiral gained angular_res after the bundled examples were
    // first authored. Nine-value documents omit it.
    if (legacy.type === 'generate/Spiral' && values.length === 9) {
      layout = ['cx', 'cy', 'starts', 'turns', 'r_start', 'r_end', 'resolution', 'stroke', 'stroke_width'];
    } else if (legacy.type === 'generate/Spiral') {
      layout = ['cx', 'cy', 'starts', 'turns', 'r_start', 'r_end', 'resolution', 'angular_res', 'stroke', 'stroke_width'];
    }
    if (legacy.type === 'deform/Offset' && values.length < 5) {
      layout = values.length === 2
        ? ['mode', 'distance']
        : ['mode', 'clamp', 'distance'];
    }
    // Legacy Line Crackle stored [jitter_min, jitter_max, segment]. The C++
    // schema expresses sampling density as samples per 100 coordinate units,
    // uses jitter_max as amplitude, and adds an independent procedural seed.
    if (legacy.type === 'deform/LineCrackle') {
      parameters.frequency = 100 / Math.max(0.01, Number(values[2] ?? 6));
      parameters.amplitude = values[1] ?? parameters.amplitude;
      parameters.seed = 42;
    }
    layout.forEach((key, index) => {
      const value = values[index];
      if (key && Object.hasOwn(parameters, key) && value !== undefined && value !== null)
        parameters[key] = translateLegacyValue(legacy.type, key, value);
    });

    // SVG Output existed in three layouts. Infer them from the persisted input
    // names, which are stable even though older widget arrays are not.
    if (legacy.type === 'svg/SVGOutput') {
      const inputNames = (legacy.inputs ?? []).map((input) => input.name);
      parameters.file_name = descriptor.parameters.find((parameter) => parameter.key === 'file_name').default;
      parameters.background_color = descriptor.parameters.find((parameter) => parameter.key === 'background_color').default;
      if (inputNames[0] === 'file_name') {
        [parameters.file_name, parameters.width, parameters.height,
          parameters.background_color, parameters.background] = values;
      } else if (values.length === 4) {
        [parameters.width, parameters.height, parameters.background_color,
          parameters.background] = values;
      } else {
        // An older preview-size widget occupied slot zero.
        parameters.width = values[1] ?? parameters.width;
        parameters.height = values[2] ?? parameters.height;
        if (typeof values[3] === 'string') parameters.background_color = values[3];
        parameters.background = values[4] ?? parameters.background;
      }
    }
    // Bundled Remap graphs predate the manual input-range controls added to
    // the legacy node. Their six values are outMin, outMax, x, y, width,
    // height; preserve that layout while emitting the current schema.
    if (legacy.type === 'gradient/Remap' && values.length === 6) {
      parameters.output_min = values[0];
      parameters.output_max = values[1];
      parameters.input_min = 0;
      parameters.input_max = 0;
      parameters.sample_x = values[2];
      parameters.sample_y = values[3];
      parameters.sample_width = values[4];
      parameters.sample_height = values[5];
    }
    nodes.push({
      id: `n${legacy.id}`,
      type: legacy.type,
      typeVersion: descriptor.version,
      position: { x: Number(legacy.pos?.[0] ?? 0), y: Number(legacy.pos?.[1] ?? 0) },
      parameters,
    });
  }

  const edges = [];
  for (const legacyLink of input.links ?? []) {
    if (!legacyLink) continue;
    const [linkId, sourceId, sourceSlot, targetId, targetSlot] = legacyLink;
    const source = legacyById.get(sourceId);
    const target = legacyById.get(targetId);
    const sourceDescriptor = source && catalogByType.get(source.type);
    const targetDescriptor = target && catalogByType.get(target.type);
    if (!sourceDescriptor || !targetDescriptor) continue;
    // LiteGraph files sometimes retain stale entries in the global links
    // array. The target slot's link ID is authoritative.
    if (target.inputs?.[targetSlot]?.link !== linkId) continue;
    const sourceName = source.outputs?.[sourceSlot]?.name ?? '';
    const targetName = target.inputs?.[targetSlot]?.name ?? '';
    const sourcePort = matchPort(sourceDescriptor, sourceName, sourceSlot, 'output');
    const sourceType = sourceDescriptor.outputs.find((port) => port.key === sourcePort)?.type;
    const targetPort = matchPort(targetDescriptor, targetName, targetSlot, 'input', sourceType);
    if (!sourcePort || !targetPort) continue;
    edges.push({
      id: `e${linkId}`,
      from: { node: `n${sourceId}`, port: sourcePort },
      to: { node: `n${targetId}`, port: targetPort },
    });
  }

  const outputs = nodes.filter((node) => catalogByType.get(node.type)?.sink);
  // LiteGraph's viewport was stored outside the bundled JSON documents. Give
  // the ported examples a deterministic initial viewport that contains their
  // full graph instead of emitting {0,0,1}, which leaves some examples wholly
  // off-screen in React Flow.
  const minX = Math.min(...nodes.map((node) => node.position.x), 0);
  const minY = Math.min(...nodes.map((node) => node.position.y), 0);
  const maxX = Math.max(...nodes.map((node) => node.position.x + 250), 1000);
  const maxY = Math.max(...nodes.map((node) => node.position.y + 260), 650);
  const zoom = Math.max(0.1, Math.min(1, 900 / Math.max(1, maxX - minX),
    570 / Math.max(1, maxY - minY)));
  const viewport = {
    x: (1000 - (maxX - minX) * zoom) * 0.5 - minX * zoom,
    y: (650 - (maxY - minY) * zoom) * 0.5 - minY * zoom,
    zoom,
  };
  return {
    schemaVersion: 1,
    graphId: relativeName.replaceAll('/', '-').replace(/\.json$/, ''),
    nodes,
    edges,
    ui: {
      viewport,
      selectedOutput: outputs[0]?.id ?? '',
      pinnedPreviews: [],
    },
  };
}

const inputs = ['default-flow.json'];
for (const directory of ['examples', 'post-card', 'videos']) {
  for (const file of readdirSync(join(root, directory))) {
    if (extname(file) === '.json') inputs.push(join(directory, file));
  }
}

mkdirSync(outputRoot, { recursive: true });
for (const relativeName of inputs) {
  const source = JSON.parse(readFileSync(join(root, relativeName), 'utf8'));
  const output = portFlow(source, relativeName);
  const outputName = relativeName === 'default-flow.json'
    ? 'default.shade.json'
    : `${dirname(relativeName) === '.' ? '' : `${dirname(relativeName)}-`}${basename(relativeName, '.json')}.shade.json`;
  writeFileSync(join(outputRoot, outputName), `${JSON.stringify(output, null, 2)}\n`);
  console.log(`${relativeName} -> flows/${outputName} (${output.nodes.length} nodes, ${output.edges.length} edges)`);
}
