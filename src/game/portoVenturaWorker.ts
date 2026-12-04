export interface PortoLayer {
  file: string;
  id: string;
  layer?: string;
  role?: string;
}

export interface PortoPackedGroup {
  geometry: ArrayBuffer;
  features: ArrayBuffer;
  index: ArrayBuffer;
  index32: boolean;
  inst?: ArrayBuffer;
  instances: number;
  n: number;
  center: [number, number, number];
  rad: number;
  detail: boolean;
  proxy: boolean;
  wide: boolean;
  sector: string;
  size: number;
  maxError: number;
  ranges: { band: number; start: number; count: number; maxError: number }[];
}

interface DecoderMessage {
  id: number;
  groups?: PortoPackedGroup[];
  decoded?: number;
  ms?: number;
  error?: string;
}

interface Job<T> {
  groups: PortoPackedGroup[];
  uploaded: T[];
  resolve: (groups: T[]) => void;
  reject: (reason: Error) => void;
  signal?: AbortSignal;
  abort: () => void;
}

function aborted(): DOMException {
  return new DOMException('Porto Ventura asset load cancelled', 'AbortError');
}

export class PortoVenturaWorker<T> {
  readonly stats = { workerMs: 0, decodedBytes: 0, prepareMs: 0, maxPrepareMs: 0, cancelled: 0, batches: 0 };
  private readonly worker: Worker;
  private readonly jobs = new Map<number, Job<T>>();
  private readonly queue: number[] = [];
  private nextId = 1;
  private frame = 0;
  private closed = false;
  private failure: Error | null = null;

  constructor(private readonly baseURL: URL, private readonly prepare: (group: PortoPackedGroup, asset: PortoLayer) => T,
    private readonly dispose: (groups: T[]) => void) {
    this.worker = new Worker(new URL('runtime/three-decoder-worker.js', baseURL), { name: 'Porto Ventura geometry' });
    this.worker.onmessage = ({ data }: MessageEvent<DecoderMessage>) => {
      const job = this.jobs.get(data.id);
      if (!job) return;
      if (data.error || !data.groups) {
        this.finish(data.id, new Error(data.error ?? 'Porto Ventura geometry is missing'));
        return;
      }
      this.stats.workerMs += data.ms ?? 0;
      this.stats.decodedBytes += data.decoded ?? 0;
      job.groups = data.groups;
      this.queue.push(data.id);
      this.wake();
    };
    this.worker.onerror = event => {
      this.failure = new Error(event.message || 'Porto Ventura decoder failed');
      for (const id of this.jobs.keys()) this.finish(id, this.failure);
    };
  }

  private readonly assets = new Map<number, PortoLayer>();

  load = (asset: PortoLayer, signal?: AbortSignal): Promise<T[]> => {
    if (this.closed || signal?.aborted) return Promise.reject(aborted());
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const abort = () => {
        this.stats.cancelled++;
        this.worker.postMessage({ cancel: true, id });
        this.finish(id, aborted());
      };
      this.jobs.set(id, { groups: [], uploaded: [], resolve, reject, signal, abort });
      this.assets.set(id, asset);
      signal?.addEventListener('abort', abort, { once: true });
      const tag = asset.role === 'proxy' ? 'overview' : asset.role === 'global' ? 'global' : asset.id;
      const file = asset.role === 'global' || asset.role === 'proxy' ? asset.file + '.gz' : asset.file;
      this.worker.postMessage({ id, tag, file: new URL(file, this.baseURL).href });
    });
  };

  private finish(id: number, error?: Error): void {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    this.assets.delete(id);
    job.signal?.removeEventListener('abort', job.abort);
    if (error) {
      this.dispose(job.uploaded);
      job.reject(error);
    } else job.resolve(job.uploaded);
  }

  private wake(): void {
    if (!this.frame && !this.closed) this.frame = requestAnimationFrame(this.pump);
  }

  private pump = (): void => {
    this.frame = 0;
    const started = performance.now();
    let bytes = 0;
    while (this.queue.length) {
      const id = this.queue[0];
      const job = this.jobs.get(id);
      const asset = this.assets.get(id);
      if (!job || !asset) {
        this.queue.shift();
        continue;
      }
      const group = job.groups[0];
      if (!group) {
        this.queue.shift();
        this.finish(id);
        continue;
      }
      if (bytes && bytes + group.size > 2 * 1024 * 1024) break;
      job.groups.shift();
      try {
        job.uploaded.push(this.prepare(group, asset));
        this.stats.batches++;
      } catch (error) {
        this.finish(id, error instanceof Error ? error : new Error(String(error)));
      }
      bytes += group.size;
      if (performance.now() - started > 1.6) break;
    }
    const elapsed = performance.now() - started;
    this.stats.prepareMs += elapsed;
    this.stats.maxPrepareMs = Math.max(this.stats.maxPrepareMs, elapsed);
    if (this.queue.length) this.wake();
  };

  close(): void {
    this.closed = true;
    this.worker.terminate();
    if (this.frame) cancelAnimationFrame(this.frame);
    for (const id of this.jobs.keys()) this.finish(id, aborted());
    this.queue.length = 0;
  }
}
