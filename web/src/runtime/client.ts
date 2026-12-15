import type { Diagnostic, EvaluationEvent, GraphDocument } from '../types';

interface WorkerResponse {
  id?: number;
  type?: 'runtimeEvent';
  event?: RuntimeProgressEvent;
  result?: unknown;
  error?: string;
}

export interface RuntimeProgressEvent {
  operation: 'progress';
  revision: number;
  nodeId: string;
  completed: number;
  total: number;
}

export class RuntimeClient {
  private readonly worker: Worker;
  private requestId = 0;
  private readonly forceSingle = new URLSearchParams(window.location.search).has('single');
  private progressHandler?: (event: RuntimeProgressEvent) => void;
  private pending = new Map<number, {
    resolve: (value: unknown) => void;
    reject: (reason: Error) => void;
  }>();

  constructor() {
    this.worker = new Worker(new URL('./runtime.worker.ts', import.meta.url), { type: 'module' });
    this.worker.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
      if (event.data.type === 'runtimeEvent' && event.data.event) {
        this.progressHandler?.(event.data.event);
        return;
      }
      if (event.data.id === undefined) return;
      const request = this.pending.get(event.data.id);
      if (!request) return;
      this.pending.delete(event.data.id);
      if (event.data.error) request.reject(new Error(event.data.error));
      else request.resolve(event.data.result);
    });
    this.worker.addEventListener('error', (event) => {
      const error = new Error(event.message || 'Runtime worker failed');
      for (const request of this.pending.values()) request.reject(error);
      this.pending.clear();
    });
  }

  setProgressHandler(handler?: (event: RuntimeProgressEvent) => void): void {
    this.progressHandler = handler;
  }

  private send<T>(command: Record<string, unknown>): Promise<T> {
    const id = ++this.requestId;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
      });
      this.worker.postMessage({ id, command, forceSingle: this.forceSingle });
    });
  }

  async loadGraph(graph: GraphDocument): Promise<Diagnostic[]> {
    const event = await this.send<{ diagnostics?: Diagnostic[] }>({ operation: 'loadGraph', graph });
    return event.diagnostics ?? [];
  }

  async applyParameter(nodeId: string, key: string, value: unknown, revision: number): Promise<Diagnostic[]> {
    const event = await this.send<{ diagnostics?: Diagnostic[] }>({
      operation: 'applyParameter', nodeId, key, value, revision,
    });
    return event.diagnostics ?? [];
  }

  async applyEdits(graph: GraphDocument, revision: number): Promise<Diagnostic[]> {
    const event = await this.send<{ diagnostics?: Diagnostic[] }>({
      operation: 'applyEdits', graph, revision,
    });
    return event.diagnostics ?? [];
  }

  async setActiveSinks(sinks: string[]): Promise<void> {
    await this.send({ operation: 'setActiveSinks', sinks });
  }

  async cancelBefore(revision: number): Promise<void> {
    await this.send({ operation: 'cancelBefore', revision });
  }

  evaluate(revision: number, context: Partial<{
    timeSeconds: number;
    durationSeconds: number;
    progress: number;
    frame: number;
    frameCount: number;
    variationIndex: number;
    variationCount: number;
  }> = {}): Promise<EvaluationEvent> {
    return this.send<EvaluationEvent>({ operation: 'evaluate', revision, ...context });
  }

  export(revision: number, context: Partial<{
    timeSeconds: number;
    durationSeconds: number;
    progress: number;
    frame: number;
    frameCount: number;
    variationIndex: number;
    variationCount: number;
  }> = {}): Promise<EvaluationEvent> {
    return this.send<EvaluationEvent>({ operation: 'export', revision, ...context });
  }

  dispose(): void {
    this.worker.terminate();
    const error = new Error('Runtime disposed');
    for (const request of this.pending.values()) request.reject(error);
    this.pending.clear();
  }
}
