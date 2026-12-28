import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type {
  DocumentJob,
  OCRDocumentInput,
  OCROptions,
  OCRProvider,
  OCRResult,
  OcrTaskExecutor,
} from '@ocr-mvp/core';
import {
  WORKER_PROVIDER_FACTORIES,
  type OCRWorkerPayload,
  type OCRWorkerResponse,
} from './ocr-worker.js';

export const BUILTIN_WORKER_PROVIDER_IDS: readonly string[] = Array.from(
  WORKER_PROVIDER_FACTORIES.keys(),
);

export interface WorkerOcrExecutorOptions {
  /** Maximum time in ms to wait for the worker before terminating it (default: 60000). */
  timeoutMs?: number;
  /** Explicit URL or file path to compiled ocr-worker.js. */
  workerUrl?: URL | string;
  /** Provider IDs that should be executed inside the worker thread. */
  builtinProviderIds?: readonly string[];
}

function resolveWorkerUrl(explicitUrl?: URL | string): URL {
  if (explicitUrl) {
    return typeof explicitUrl === 'string'
      ? explicitUrl.startsWith('file://')
        ? new URL(explicitUrl)
        : new URL(`file:///${explicitUrl.replace(/\\/g, '/')}`)
      : explicitUrl;
  }

  // 1. Running from compiled dist/worker/worker-executor.js
  const siblingCompiled = new URL('./ocr-worker.js', import.meta.url);
  if (fsSync.existsSync(fileURLToPath(siblingCompiled))) {
    return siblingCompiled;
  }

  // 2. Running from src/worker/worker-executor.ts via tsx
  const distCompiled = new URL('../../dist/worker/ocr-worker.js', import.meta.url);
  if (fsSync.existsSync(fileURLToPath(distCompiled))) {
    return distCompiled;
  }

  throw new Error(
    `Compiled OCR worker script not found at "${fileURLToPath(siblingCompiled)}" or "${fileURLToPath(distCompiled)}". Build @ocr-mvp/ocr first.`,
  );
}

function runInWorkerThread(
  workerUrl: URL,
  payload: OCRWorkerPayload,
  timeoutMs: number,
): Promise<OCRResult> {
  return new Promise<OCRResult>((resolve, reject) => {
    const worker = new Worker(workerUrl, {
      workerData: payload,
    });

    let settled = false;

    const cleanup = (): void => {
      clearTimeout(timer);
      worker.removeAllListeners('message');
      worker.removeAllListeners('error');
      worker.removeAllListeners('exit');
      void worker.terminate();
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          `OCR worker for provider "${payload.providerId}" timed out after ${timeoutMs}ms`,
        ),
      );
    }, timeoutMs);

    worker.once('message', (response: OCRWorkerResponse) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (response.ok) {
        resolve(response.result);
      } else {
        reject(new Error(response.error));
      }
    });

    worker.once('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    worker.once('exit', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`OCR worker exited unexpectedly with code ${code}`));
    });
  });
}

/**
 * Creates an OcrTaskExecutor compatible with WorkflowEngine that executes
 * built-in OCR providers inside a dedicated Node.js Worker Thread so OCR
 * never blocks the main event loop. Custom third-party providers fall back
 * to in-process execution.
 */
export function createWorkerOcrExecutor(opts: WorkerOcrExecutorOptions = {}): OcrTaskExecutor {
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const builtinSet = new Set(opts.builtinProviderIds ?? BUILTIN_WORKER_PROVIDER_IDS);

  return async (
    job: DocumentJob,
    provider: OCRProvider,
    options?: OCROptions,
  ): Promise<OCRResult> => {
    const buffer = await fs.readFile(job.filePath);
    const input: OCRDocumentInput = {
      documentId: job.id,
      filename: job.filename,
      mimeType: job.mimeType,
      filePath: job.filePath,
      buffer,
    };

    if (!builtinSet.has(provider.id)) {
      return provider.extract(input, options);
    }

    const workerUrl = resolveWorkerUrl(opts.workerUrl);
    return runInWorkerThread(
      workerUrl,
      {
        providerId: provider.id,
        input,
        options,
      },
      timeoutMs,
    );
  };
}
