export interface BackgroundJobRunnerOptions {
  concurrency?: number;
  onError?: (label: string, error: unknown) => void;
}

export interface JobRunnerStats {
  concurrency: number;
  running: number;
  queued: number;
  completed: number;
  failed: number;
}

interface QueuedTask {
  label: string;
  run: () => Promise<void>;
}

export class BackgroundJobRunner {
  private readonly concurrency: number;
  private readonly onError?: (label: string, error: unknown) => void;
  private readonly queue: QueuedTask[] = [];
  private running = 0;
  private completed = 0;
  private failed = 0;
  private idleResolvers: Array<() => void> = [];

  constructor(opts?: BackgroundJobRunnerOptions) {
    this.concurrency = Math.max(1, opts?.concurrency ?? 2);
    this.onError = opts?.onError;
  }

  enqueue<T>(label: string, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        label,
        run: async () => {
          try {
            const result = await fn();
            this.completed += 1;
            resolve(result);
          } catch (err) {
            this.failed += 1;
            this.onError?.(label, err);
            reject(err);
          }
        },
      });
      this.pump();
    });
  }

  enqueueBackground(label: string, fn: () => Promise<unknown>): void {
    this.enqueue(label, fn).catch(() => {
      // Already handled by onError callback; prevent unhandled rejection.
    });
  }

  private pump(): void {
    while (this.running < this.concurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.running += 1;
      void task
        .run()
        .finally(() => {
          this.running -= 1;
          this.pump();
          if (this.running === 0 && this.queue.length === 0) {
            const resolvers = this.idleResolvers.splice(0);
            for (const resolve of resolvers) {
              resolve();
            }
          }
        });
    }
  }

  waitForIdle(): Promise<void> {
    if (this.running === 0 && this.queue.length === 0) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleResolvers.push(resolve);
    });
  }

  getStats(): JobRunnerStats {
    return {
      concurrency: this.concurrency,
      running: this.running,
      queued: this.queue.length,
      completed: this.completed,
      failed: this.failed,
    };
  }
}
