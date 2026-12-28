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

export interface MockOCRProviderOptions {
  simulatedDelayMs?: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function extractPngTextChunk(buffer: Buffer): string | null {
  if (buffer.length < 16 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return null;
  }

  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const chunkType = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) break;

    if (chunkType === 'tEXt') {
      const chunkData = buffer.subarray(dataStart, dataEnd);
      const nulIndex = chunkData.indexOf(0x00);
      if (nulIndex > 0) {
        const keyword = chunkData.subarray(0, nulIndex).toString('latin1').trim().toLowerCase();
        const value = chunkData.subarray(nulIndex + 1).toString('utf8').trim();
        if (
          value &&
          (keyword === 'ocr_text' ||
            keyword === 'description' ||
            keyword === 'comment' ||
            value.startsWith('OCR_TEXT:'))
        ) {
          return value.replace(/^OCR_TEXT:\s*/i, '').trim();
        }
      }
    }

    if (chunkType === 'IEND') break;
    offset = dataEnd + 4;
  }

  return null;
}

function isLikelyPlainText(buffer: Buffer): boolean {
  if (buffer.length === 0) return false;
  if (buffer.subarray(0, 5).toString('ascii') === '%PDF-') return false;
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  // JPEG magic bytes
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return false;
  }
  // WEBP RIFF header
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return false;
  }

  const sampleLen = Math.min(buffer.length, 4096);
  let printable = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = buffer[i];
    if (b === 0x00) return false;
    if (b === 0x09 || b === 0x0a || b === 0x0d || (b >= 0x20 && b <= 0x7e) || b >= 0x80) {
      printable++;
    }
  }
  return printable / sampleLen >= 0.9;
}

function buildSampleTextForFilename(filename: string, mimeType: string): string {
  const lower = filename.toLowerCase();

  if (lower.includes('invoice') || /\binv[-_]?\d*/.test(lower)) {
    return [
      'INVOICE #INV-2026-0418',
      'Vendor: Acme Cloud Supplies LLC',
      'Vendor Email: billing@acmecloud.example',
      'Invoice Date: 2026-03-15',
      'Due Date: 2026-04-14',
      'Bill To: Northwind Operations Inc.',
      'Currency: USD',
      '',
      'Line Items:',
      '1. Enterprise OCR API License (12 months) | Qty: 1 | Unit Price: 1200.00 | Total: 1200.00',
      '2. Priority Support & Onboarding | Qty: 2 | Unit Price: 250.00 | Total: 500.00',
      '',
      'Subtotal: 1700.00',
      'Tax (8%): 136.00',
      'Total Due: 1836.00',
    ].join('\n');
  }

  if (lower.includes('receipt') || lower.includes('rcpt')) {
    return [
      'PAYMENT RECEIPT',
      'Merchant: Blue Bottle Coffee Roasters',
      'Receipt Number: RCPT-88421',
      'Date: 2026-03-22',
      'Payment Method: Corporate Visa ****4242',
      'Currency: USD',
      '',
      'Items:',
      '- Espresso Roast Beans (2x 18.00): 36.00',
      '- Team Catering Box (1x 42.00): 42.00',
      '',
      'Subtotal: 78.00',
      'Tax: 6.24',
      'Total Paid: 84.24',
    ].join('\n');
  }

  if (/\bpo[-_\s]?/.test(lower) || lower.includes('purchase')) {
    return [
      'PURCHASE ORDER #PO-2026-9012',
      'Buyer: Northwind Operations Inc.',
      'Vendor: Global Hardware Distributors',
      'Order Date: 2026-03-18',
      'Expected Delivery: 2026-04-02',
      'Currency: USD',
      '',
      'Items:',
      '1. High-Speed Document Scanner Pro | Qty: 3 | Unit Price: 450.00 | Total: 1350.00',
      '2. Replacement Roller Maintenance Kit | Qty: 5 | Unit Price: 30.00 | Total: 150.00',
      '',
      'Subtotal: 1500.00',
      'Shipping: 45.00',
      'Total: 1545.00',
    ].join('\n');
  }

  if (lower.includes('contact') || lower.includes('card') || lower.includes('lead')) {
    return [
      'CONTACT CARD',
      'Full Name: Jordan Rivera',
      'Title: VP of Operations',
      'Company: Meridian Logistics Group',
      'Email: jordan.rivera@meridianlogistics.example',
      'Phone: +1 (415) 555-0194',
      'Address: 500 Market Street, Suite 1400, San Francisco, CA 94105',
    ].join('\n');
  }

  return [
    `Document: ${filename}`,
    `MIME Type: ${mimeType}`,
    'Extracted Summary: Sample document processed by MockOCRProvider.',
    'Date: 2026-03-20',
  ].join('\n');
}

function buildBlocks(text: string, confidence: number): OCRBlock[] {
  const lines = text.split(/\r?\n/);
  const blocks: OCRBlock[] = [];
  let y = 40;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      y += 16;
      continue;
    }

    const isHeading = i === 0 && trimmed.length <= 72;
    blocks.push({
      text: trimmed,
      confidence,
      blockType: isHeading ? 'heading' : 'line',
      bbox: {
        x: 40,
        y,
        width: Math.min(720, Math.max(80, trimmed.length * 8)),
        height: isHeading ? 28 : 20,
      },
    });
    y += isHeading ? 36 : 26;
  }

  return blocks;
}

function runBusyWork(ms: number): void {
  const end = Date.now() + ms;
  let acc = 0;
  while (Date.now() < end) {
    acc += Math.sqrt(12345.6789);
  }
  // Prevent dead-code elimination
  if (acc < 0) {
    throw new Error('Unreachable');
  }
}

export class MockOCRProvider implements OCRProvider {
  readonly id = 'mock-ocr';
  readonly name = 'Mock / Fast Local OCR';
  readonly version = '1.0.0';
  readonly supportedMimeTypes = [
    'image/png',
    'image/jpeg',
    'image/webp',
    'application/pdf',
    'text/plain',
    'text/markdown',
  ] as const;
  readonly capabilities: readonly OCRCapability[] = ['fast-text', 'image-ocr'];

  private readonly simulatedDelayMs: number;

  constructor(opts: MockOCRProviderOptions = {}) {
    this.simulatedDelayMs = Math.max(0, opts.simulatedDelayMs ?? 0);
  }

  async healthCheck(): Promise<HealthStatus> {
    return {
      ok: true,
      details: 'Fast deterministic local OCR provider ready (zero ML models required)',
    };
  }

  async extract(input: OCRDocumentInput, options?: OCROptions): Promise<OCRResult> {
    const start = Date.now();

    const extraDelay = options?.extra?.simulatedDelayMs;
    const delayMs =
      typeof extraDelay === 'number' && Number.isFinite(extraDelay) && extraDelay > 0
        ? extraDelay
        : this.simulatedDelayMs;

    const extraBusyWork = options?.extra?.busyWorkMs;
    const busyWorkMs =
      typeof extraBusyWork === 'number' && Number.isFinite(extraBusyWork) && extraBusyWork > 0
        ? extraBusyWork
        : 0;

    if (busyWorkMs > 0) {
      runBusyWork(busyWorkMs);
    }

    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    let buffer: Buffer | undefined;
    if (input.buffer) {
      buffer = Buffer.from(input.buffer);
    } else if (input.filePath) {
      buffer = await fs.readFile(input.filePath);
    }

    let rawText = '';
    let source: 'png-text-chunk' | 'embedded-marker' | 'plain-text' | 'filename-fixture' =
      'filename-fixture';
    let confidence = 0.94;

    if (buffer) {
      const pngText = extractPngTextChunk(buffer);
      if (pngText) {
        rawText = pngText;
        source = 'png-text-chunk';
        confidence = 0.96;
      } else if (
        input.mimeType === 'text/plain' ||
        input.mimeType === 'text/markdown' ||
        isLikelyPlainText(buffer)
      ) {
        rawText = buffer.toString('utf8').replace(/\r\n/g, '\n').trim();
        source = 'plain-text';
        confidence = 0.99;
      } else {
        // Check for embedded OCR_TEXT: marker inside binary fixtures
        const latin1 = buffer.toString('latin1');
        const markerIdx = latin1.indexOf('OCR_TEXT:');
        if (markerIdx !== -1) {
          const slice = latin1.slice(markerIdx + 'OCR_TEXT:'.length);
          const nulIdx = slice.indexOf('\0');
          const extracted = (nulIdx !== -1 ? slice.slice(0, nulIdx) : slice).trim();
          if (extracted) {
            rawText = extracted;
            source = 'embedded-marker';
            confidence = 0.95;
          }
        }
      }
    }

    if (!rawText) {
      rawText = buildSampleTextForFilename(input.filename, input.mimeType);
      source = 'filename-fixture';
      confidence = 0.93;
    }

    const blocks = buildBlocks(rawText, confidence);
    const pages: OCRPage[] = [
      {
        pageNumber: 1,
        text: rawText,
        blocks,
        confidence,
        width: 800,
        height: 1100,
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
        mimeType: input.mimeType,
        source,
      },
    };
  }
}
