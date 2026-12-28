import { parentPort, workerData } from 'node:worker_threads';
import type { OCRDocumentInput, OCROptions, OCRProvider, OCRResult } from '@ocr-mvp/core';
import { MockOCRProvider } from '../providers/mock-ocr-provider.js';
import { PdfTextOCRProvider } from '../providers/pdf-text-provider.js';
import { TesseractOCRProvider } from '../providers/tesseract-provider.js';

export interface OCRWorkerPayload {
  providerId: string;
  input: OCRDocumentInput;
  options?: OCROptions;
}

export type OCRWorkerResponse =
  | { ok: true; result: OCRResult }
  | { ok: false; error: string };

export const WORKER_PROVIDER_FACTORIES = new Map<string, () => OCRProvider>([
  ['pdf-text', () => new PdfTextOCRProvider()],
  ['tesseract', () => new TesseractOCRProvider()],
  ['mock-ocr', () => new MockOCRProvider()],
]);

function createBuiltinProvider(providerId: string): OCRProvider {
  const factory = WORKER_PROVIDER_FACTORIES.get(providerId);
  if (!factory) {
    throw new Error(`Unsupported built-in worker OCR provider "${providerId}"`);
  }
  return factory();
}

async function handlePayload(payload: OCRWorkerPayload): Promise<void> {
  if (!parentPort) {
    throw new Error('ocr-worker must be executed inside a Node.js worker_threads Worker');
  }

  try {
    const provider = createBuiltinProvider(payload.providerId);
    const input: OCRDocumentInput = {
      ...payload.input,
      buffer: payload.input.buffer ? new Uint8Array(payload.input.buffer) : undefined,
    };
    const result = await provider.extract(input, payload.options);
    const response: OCRWorkerResponse = { ok: true, result };
    parentPort.postMessage(response);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    const response: OCRWorkerResponse = { ok: false, error };
    parentPort.postMessage(response);
  }
}

if (parentPort) {
  if (workerData && typeof workerData === 'object' && 'providerId' in workerData) {
    void handlePayload(workerData as OCRWorkerPayload);
  } else {
    parentPort.once('message', (msg: OCRWorkerPayload) => {
      void handlePayload(msg);
    });
  }
}
