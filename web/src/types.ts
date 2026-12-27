export type ValueType =
  | 'None' | 'Float64' | 'Int32' | 'Bool' | 'String' | 'Color'
  | 'Geometry2D' | 'ScalarField2D' | 'AttributeArray' | 'Histogram'
  | 'FitnessPredicate' | 'Mesh3D' | 'ImageRGBA8' | 'Artifact'
  | 'Generic' | 'FieldOrAttribute';

export type ParameterKind = 'float' | 'integer' | 'boolean' | 'string' | 'color' | 'choice';

export interface ParameterDescriptor {
  key: string;
  label: string;
  kind: ParameterKind;
  default: unknown;
  minimum?: number;
  maximum?: number;
  step: number;
  choices?: string[];
}

export interface PortDescriptor {
  key: string;
  label: string;
  type: ValueType;
  optional: boolean;
}

export interface NodeDescriptor {
  type: string;
  title: string;
  category: string;
  version: number;
  sink: boolean;
  shardable: boolean;
  parameters: ParameterDescriptor[];
  inputs: PortDescriptor[];
  outputs: PortDescriptor[];
}

export interface GraphNodeDocument {
  id: string;
  type: string;
  typeVersion: number;
  position: { x: number; y: number };
  parameters: Record<string, unknown>;
  label?: string;
  comment?: string;
}

export interface GraphEdgeDocument {
  id: string;
  from: { node: string; port: string };
  to: { node: string; port: string };
}

export interface GraphDocument {
  schemaVersion: 1;
  graphId: string;
  nodes: GraphNodeDocument[];
  edges: GraphEdgeDocument[];
  repeatGroups?: RepeatGroupDocument[];
  visualGroups?: VisualGroupDocument[];
  ui: {
    viewport: { x: number; y: number; zoom: number };
    selectedOutput: string;
    pinnedPreviews: string[];
  };
}

/** Editor-only grouping; never changes the execution graph. */
export interface VisualGroupDocument {
  id: string;
  label: string;
  comment?: string;
  nodeIds: string[];
  collapsed: boolean;
}

/** A canvas selection evaluated once per repeat index. */
export interface RepeatGroupDocument {
  id: string;
  nodeIds: string[];
  count: number;
}

export interface Diagnostic {
  severity: 'info' | 'warning' | 'error';
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface NodeTiming {
  nodeId: string;
  startedMilliseconds: number;
  milliseconds: number;
  cacheHit: boolean;
}

export interface SurfacePreviewDomain {
  width: number;
  height: number;
  axialLength: number;
  radiusStart: number;
  radiusEnd: number;
}

export interface ArtifactValue {
  kind: 'artifact';
  mimeType: string;
  fileName: string;
  text: string;
  surface?: SurfacePreviewDomain;
}

export interface ImageValue {
  kind: 'image';
  width: number;
  height: number;
  pixels: number[];
}

export interface MeshValue {
  kind: 'mesh';
  positions: number[];
  normals: number[];
  indices: number[];
  materialIds: number[];
  materials: string[];
  spinOrigin?: [number, number, number];
}

export interface GeometryStyleValue {
  stroke: string;
  fill: string;
  strokeWidth: number;
  fillOpacity: number;
  hasStroke: boolean;
  hasFill: boolean;
}

export interface GeometryValue {
  kind: 'geometry';
  commands: number[];
  coordinates: number[];
  pathCommandOffsets: number[];
  pathCoordinateOffsets: number[];
  pathStyleIds: number[];
  styles: GeometryStyleValue[];
}

export type RuntimeValue = ArtifactValue | ImageValue | MeshValue | GeometryValue | { kind: string; value?: unknown };

export interface EvaluationEvent {
  operation: 'evaluate';
  revision: number;
  cancelled: boolean;
  diagnostics: Diagnostic[];
  executedNodes: string[];
  timings: NodeTiming[];
  sinks: Record<string, Record<string, RuntimeValue>>;
}
