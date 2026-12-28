import { analyzePdfBuffer } from './pdf-parser.js';

export interface DocumentOcrInspection {
  category: 'text-pdf' | 'scanned-pdf' | 'image' | 'plain-text' | 'unknown';
  needsVisualOcr: boolean;
  hasTextLayer: boolean;
  hasEmbeddedImages: boolean;
  recommendedStrategy: 'pdf-text' | 'direct-text' | 'visual-ocr' | 'mcp-harness';
  reason: string;
}

const IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/tiff',
]);

const PLAIN_TEXT_MIME_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
]);

/**
 * Inspects a document buffer and MIME type to determine whether it has an
 * extractable text layer or requires visual OCR (e.g. scanned PDF or image).
 */
export function inspectDocumentForOcr(
  buffer: Uint8Array,
  mimeType: string,
  _filename?: string,
): DocumentOcrInspection {
  const normalizedMime = mimeType.split(';')[0].trim().toLowerCase();

  if (normalizedMime === 'application/pdf') {
    const { hasTextLayer, hasEmbeddedImages } = analyzePdfBuffer(buffer);

    if (hasTextLayer) {
      return {
        category: 'text-pdf',
        needsVisualOcr: false,
        hasTextLayer: true,
        hasEmbeddedImages,
        recommendedStrategy: 'pdf-text',
        reason:
          'Digital PDF with extractable text layer; direct PDF text extraction is fast and lossless.',
      };
    }

    return {
      category: 'scanned-pdf',
      needsVisualOcr: true,
      hasTextLayer: false,
      hasEmbeddedImages,
      recommendedStrategy: 'mcp-harness',
      reason: hasEmbeddedImages
        ? 'Scanned/image-based PDF detected (embedded images without a text layer); requires visual OCR (MCP harness or VLM OCR provider).'
        : 'PDF contains no extractable text layer; requires visual OCR (MCP harness or VLM OCR provider).',
    };
  }

  if (IMAGE_MIME_TYPES.has(normalizedMime)) {
    return {
      category: 'image',
      needsVisualOcr: true,
      hasTextLayer: false,
      hasEmbeddedImages: true,
      recommendedStrategy: 'mcp-harness',
      reason: 'Image document requires visual OCR (MCP harness, VLM OCR, or Tesseract).',
    };
  }

  if (PLAIN_TEXT_MIME_TYPES.has(normalizedMime)) {
    return {
      category: 'plain-text',
      needsVisualOcr: false,
      hasTextLayer: true,
      hasEmbeddedImages: false,
      recommendedStrategy: 'direct-text',
      reason: 'Plain text document; no visual OCR required.',
    };
  }

  return {
    category: 'unknown',
    needsVisualOcr: false,
    hasTextLayer: false,
    hasEmbeddedImages: false,
    recommendedStrategy: 'visual-ocr',
    reason: 'Unrecognized MIME type.',
  };
}
