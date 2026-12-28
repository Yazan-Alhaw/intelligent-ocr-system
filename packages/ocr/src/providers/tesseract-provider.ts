import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import type {
  HealthStatus,
  OCRBlock,
  OCRCapability,
  OCRDocumentInput,
  OCROptions,
  OCRPage,
  OCRProvider,
  OCRResult,
} from '@ocr-mvp/core';
import { formatPagesAsMarkdown } from '../formatting/markdown-formatter.js';

export interface TesseractRunnerOutput {
  text: string;
  confidence?: number;
  blocks?: OCRBlock[];
}

export type TesseractRunner = (
  image: Uint8Array | string,
  language: string,
  options?: OCROptions,
) => Promise<TesseractRunnerOutput>;

export interface TesseractOCRProviderOptions {
  disabled?: boolean;
  defaultLanguage?: string;
  runner?: TesseractRunner;
}

interface TesseractRecognizeData {
  text?: string;
  confidence?: number;
  lines?: Array<{
    text?: string;
    confidence?: number;
    bbox?: { x0: number; y0: number; x1: number; y1: number };
  }>;
}

interface TesseractModule {
  recognize?: (
    image: Uint8Array | string,
    lang: string,
  ) => Promise<{ data?: TesseractRecognizeData }>;
  default?: {
    recognize?: (
      image: Uint8Array | string,
      lang: string,
    ) => Promise<{ data?: TesseractRecognizeData }>;
  };
}

function normalizeConfidence(raw: number | undefined): number {
  if (typeof raw !== 'number' || Number.isNaN(raw)) return 0.85;
  if (raw > 1) return Math.min(1, Math.max(0, raw / 100));
  return Math.min(1, Math.max(0, raw));
}

function isTesseractDisabled(optionDisabled?: boolean): boolean {
  if (optionDisabled) return true;
  const envVal = process.env.OCR_DISABLE_TESSERACT?.toLowerCase();
  return envVal === '1' || envVal === 'true';
}

export class TesseractOCRProvider implements OCRProvider {
  readonly id = 'tesseract';
  readonly name = 'Tesseract OCR (Lazy WASM)';
  readonly version = '1.0.0';
  readonly supportedMimeTypes = ['image/png', 'image/jpeg', 'image/webp'] as const;
  readonly capabilities: readonly OCRCapability[] = ['image-ocr'];

  private readonly disabled: boolean;
  private readonly defaultLanguage: string;
  private readonly runner?: TesseractRunner;

  constructor(opts: TesseractOCRProviderOptions = {}) {
    this.disabled = Boolean(opts.disabled);
    this.defaultLanguage = opts.defaultLanguage ?? 'eng';
    this.runner = opts.runner;
  }

  async healthCheck(): Promise<HealthStatus> {
    if (isTesseractDisabled(this.disabled)) {
      return {
        ok: false,
        details: 'Tesseract OCR provider is disabled by configuration',
      };
    }

    if (this.runner) {
      return {
        ok: true,
        details: 'Tesseract OCR ready (custom runner configured; no model downloads)',
      };
    }

    try {
      const require = createRequire(import.meta.url);
      require.resolve('tesseract.js');
      return {
        ok: true,
        details: 'tesseract.js installed (lazy-loaded only when extract() is called)',
      };
    } catch {
      return {
        ok: false,
        details:
          'Optional dependency "tesseract.js" is not installed (no local models downloaded). Use mock-ocr or install tesseract.js.',
      };
    }
  }

  async extract(input: OCRDocumentInput, options?: OCROptions): Promise<OCRResult> {
    const start = Date.now();

    if (isTesseractDisabled(this.disabled)) {
      throw new Error('TesseractOCRProvider is disabled by configuration');
    }

    let imageInput: Uint8Array | string;
    if (input.buffer) {
      imageInput = input.buffer;
    } else if (input.filePath) {
      imageInput = await fs.readFile(input.filePath);
    } else {
      throw new Error('TesseractOCRProvider requires either input.buffer or input.filePath');
    }

    const language = options?.language ?? this.defaultLanguage;
    let runnerOutput: TesseractRunnerOutput;

    if (this.runner) {
      runnerOutput = await this.runner(imageInput, language, options);
    } else {
      const pkgName = 'tesseract.js';
      let mod: TesseractModule;
      try {
        mod = (await import(pkgName)) as TesseractModule;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(
          `Failed to lazy-load optional dependency "tesseract.js": ${message}. Install tesseract.js or switch to mock-ocr.`,
        );
      }

      const recognize = mod.recognize ?? mod.default?.recognize;
      if (typeof recognize !== 'function') {
        throw new Error('Loaded "tesseract.js" module does not expose a recognize() function');
      }

      const response = await recognize(imageInput, language);
      const data = response?.data ?? {};
      const blocks: OCRBlock[] = (data.lines ?? [])
        .filter((line) => Boolean(line.text?.trim()))
        .map((line) => ({
          text: (line.text ?? '').trim(),
          confidence: normalizeConfidence(line.confidence),
          blockType: 'line' as const,
          bbox: line.bbox
            ? {
                x: line.bbox.x0,
                y: line.bbox.y0,
                width: Math.max(0, line.bbox.x1 - line.bbox.x0),
                height: Math.max(0, line.bbox.y1 - line.bbox.y0),
              }
            : undefined,
        }));

      runnerOutput = {
        text: (data.text ?? '').trim(),
        confidence: data.confidence,
        blocks,
      };
    }

    const confidence = normalizeConfidence(runnerOutput.confidence);
    const rawText = runnerOutput.text.trim();
    const blocks: OCRBlock[] =
      runnerOutput.blocks && runnerOutput.blocks.length > 0
        ? runnerOutput.blocks
        : rawText
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => ({
              text: line,
              confidence,
              blockType: 'line' as const,
            }));

    const pages: OCRPage[] = [
      {
        pageNumber: 1,
        text: rawText,
        blocks,
        confidence,
      },
    ];

    const markdown = formatPagesAsMarkdown(pages);

    return {
      providerId: this.id,
      rawText,
      markdown,
      pages,
      averageConfidence: confidence,
      durationMs: Math.max(0, Date.now() - start),
      metadata: {
        filename: input.filename,
        language,
        usedCustomRunner: Boolean(this.runner),
      },
    };
  }
}
