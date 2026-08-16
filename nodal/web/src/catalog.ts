import rawCatalog from './generated/catalog.json';
import type { NodeDescriptor, ValueType } from './types';

export const catalog = rawCatalog as NodeDescriptor[];
export const catalogByType = new Map(catalog.map((descriptor) => [descriptor.type, descriptor]));

export const typeColors: Record<ValueType, string> = {
  None: '#6f7788',
  Float64: '#62c7ff',
  Int32: '#4da8ff',
  Bool: '#e2a8ff',
  String: '#ffd166',
  Color: '#ff7e9d',
  Geometry2D: '#8ce99a',
  ScalarField2D: '#f9c74f',
  AttributeArray: '#90dbf4',
  Histogram: '#c77dff',
  FitnessPredicate: '#ffb4a2',
  Mesh3D: '#72efdd',
  ImageRGBA8: '#f28482',
  Artifact: '#c9ada7',
  Generic: '#adb5bd',
  FieldOrAttribute: '#b8c0ff',
};

export function typesCompatible(source: ValueType, target: ValueType): boolean {
  if (source === target || source === 'Generic' || target === 'Generic') return true;
  if (target === 'FieldOrAttribute') return source === 'ScalarField2D' || source === 'AttributeArray';
  if (source === 'FieldOrAttribute') return target === 'ScalarField2D' || target === 'AttributeArray';
  return (source === 'Int32' || source === 'Float64') &&
    (target === 'Int32' || target === 'Float64');
}

export function defaultParameters(type: string): Record<string, unknown> {
  const descriptor = catalogByType.get(type);
  return Object.fromEntries(descriptor?.parameters.map((parameter) => [parameter.key, parameter.default]) ?? []);
}
