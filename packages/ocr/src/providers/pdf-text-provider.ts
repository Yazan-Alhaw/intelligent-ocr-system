import fs from 'node:fs/promises';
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
import { analyzePdfBuffer, extractFallbackPrintableText } from '../utils/pdf-parser.js';

function buildBlocksFromText(text: string, confidence: number): OCRBlock[] {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return lines.map((line, idx) => ({
    text: line,
    confidence,
    blockType: idx === 0 && line.length <= 80 && !line.endsWith('.') ? 'heading' : 'line',
  }));
}

export class PdfTextOCRProvider implements OCRProvider {
  readonly id = 'pdf-text';
  readonly name = 'PDF Text Extractor';
  readonly version = '1.0.0';
  readonly supportedMimeTypes = ['application/pdf'] as const;
  readonly capabilities: readonly OCRCapability[] = ['fast-text'];

  async healthCheck(): Promise<HealthStatus> {
    return {
      ok: true,
      details: 'Pure Node.js PDF text extractor ready (FlateDecode + uncompressed streams)',
    };
  }

  async extract(input: OCRDocumentInput, _options?: OCROptions): Promise<OCRResult> {
    const start = Date.now();
    let buffer: Buffer;

    if (input.buffer) {
      buffer = Buffer.from(input.buffer);
    } else if (input.filePath) {
      buffer = await fs.readFile(input.filePath);
    } else {
      throw new Error('PdfTextOCRProvider requires either input.buffer or input.filePath');
    }

    const analysis = analyzePdfBuffer(buffer);
    const pageTexts = [...analysis.pageTexts];

    let extractionMode: 'stream' | 'fallback' | 'empty' = 'stream';
    let confidence = 0.98;

    if (pageTexts.length === 0) {
      const fallback = extractFallbackPrintableText(buffer);
      if (fallback) {
        pageTexts.push(fallback);
        extractionMode = 'fallback';
        confidence = 0.65;
      } else {
        extractionMode = 'empty';
        confidence = 0;
      }
    }

    const isLikelyScanned = extractionMode !== 'stream';
    const needsVisualOcr = isLikelyScanned;

    const pages: OCRPage[] = pageTexts.map((text, idx) => ({
      pageNumber: idx + 1,
      text,
      blocks: buildBlocksFromText(text, confidence),
      confidence,
    }));

    const rawText = pages.map((p) => p.text).join('\n\n').trim();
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
        pageCount: pages.length,
        extractionMode,
        byteLength: buffer.byteLength,
        hasEmbeddedImages: analysis.hasEmbeddedImages,
        isLikelyScanned,
        needsVisualOcr,
      },
    };
  }
}
