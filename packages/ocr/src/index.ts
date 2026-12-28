import type { PluginRegistry } from '@ocr-mvp/core';
import { MockOCRProvider } from './providers/mock-ocr-provider.js';
import { PdfTextOCRProvider } from './providers/pdf-text-provider.js';
import { TesseractOCRProvider } from './providers/tesseract-provider.js';
import { VLMOCRProvider } from './providers/vlm-ocr-provider.js';

export { formatPagesAsMarkdown } from './formatting/markdown-formatter.js';
export { PdfTextOCRProvider } from './providers/pdf-text-provider.js';
export {
  TesseractOCRProvider,
  type TesseractOCRProviderOptions,
  type TesseractRunner,
  type TesseractRunnerOutput,
} from './providers/tesseract-provider.js';
export {
  MockOCRProvider,
  type MockOCRProviderOptions,
} from './providers/mock-ocr-provider.js';
export {
  VLMOCRProvider,
  type VLMOCRProviderOptions,
} from './providers/vlm-ocr-provider.js';
export {
  inspectDocumentForOcr,
  type DocumentOcrInspection,
} from './utils/document-inspector.js';
export {
  BUILTIN_WORKER_PROVIDER_IDS,
  createWorkerOcrExecutor,
  type WorkerOcrExecutorOptions,
} from './worker/worker-executor.js';
export {
  WORKER_PROVIDER_FACTORIES,
  type OCRWorkerPayload,
  type OCRWorkerResponse,
} from './worker/ocr-worker.js';

/**
 * Registers the default built-in OCR providers with a PluginRegistry.
 * Order ensures `pdf-text` is preferred for PDFs and `mock-ocr` is preferred
 * for images by default (keeping `vlm-ocr` and `tesseract` available via
 * capability routing or explicit selection without triggering local ML model downloads).
 */
export function registerDefaultOCRProviders(registry: PluginRegistry): PluginRegistry {
  registry.registerOCR(new PdfTextOCRProvider());
  registry.registerOCR(new MockOCRProvider());
  registry.registerOCR(new VLMOCRProvider());
  registry.registerOCR(new TesseractOCRProvider());
  return registry;
}
