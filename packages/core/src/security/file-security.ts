import fs from 'node:fs/promises';
import path from 'node:path';
import { BadInputError } from '../errors.js';

export const ALLOWED_DOCUMENT_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.tif',
  '.tiff',
  '.txt',
  '.md',
  '.csv',
]);

export const EXTENSION_MIME_MAP: Readonly<Record<string, string>> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
};

export const DISALLOWED_MIME_TYPES: ReadonlySet<string> = new Set<string>([
  'text/html',
  'image/svg+xml',
  'application/xhtml+xml',
  'application/javascript',
  'text/javascript',
]);

export const DANGEROUS_EXTENSIONS: ReadonlySet<string> = new Set<string>([
  '.html',
  '.htm',
  '.svg',
  '.xhtml',
  '.js',
  '.mjs',
]);

export const SAFE_INLINE_MIME_TYPES: ReadonlySet<string> = new Set<string>([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'text/plain',
]);

export const MCP_INLINE_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set<string>([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export const MAX_INLINE_MCP_IMAGE_BYTES = 15 * 1024 * 1024;

export interface OcrCatalogEntry {
  id: string;
  name: string;
  capabilities: string[];
  supportedMimeTypes: string[];
  healthy: boolean;
  details: string;
}

export const MCP_HARNESS_OCR_CATALOG_ENTRY: Readonly<OcrCatalogEntry> = {
  id: 'mcp-harness',
  name: 'MCP Harness Self-OCR (e.g. Claude Code)',
  capabilities: ['image-ocr', 'complex-layout', 'vlm', 'multilingual'],
  supportedMimeTypes: [
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'application/pdf',
  ],
  healthy: true,
  details:
    'Pass document/image directly to the connected MCP AI harness via ocr_document({ jobId, returnDocumentForHarness: true }), perform OCR with the harness vision model, and submit markdown via ocr_document({ jobId, markdown }).',
};

export function inferMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return EXTENSION_MIME_MAP[ext] ?? 'application/octet-stream';
}

export function sanitizeDispositionFilename(filename: string): string {
  const base = path.basename(filename);
  const cleaned = base
    .replace(/[\x00-\x1f\x7f"\\/\r\n]/g, '_')
    .trim();
  return cleaned || 'download';
}

export function assertSafeUpload(
  filename: string,
  mimeType: string,
  byteLength: number,
  opts?: { requireAllowedExtension?: boolean },
): void {
  if (byteLength <= 0) {
    throw new BadInputError('Uploaded file cannot be empty');
  }

  const normalizedMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  const ext = path.extname(filename).toLowerCase();

  if (DISALLOWED_MIME_TYPES.has(normalizedMime)) {
    throw new BadInputError(`Disallowed MIME type "${normalizedMime}"`);
  }
  if (DANGEROUS_EXTENSIONS.has(ext)) {
    throw new BadInputError(`Disallowed file extension "${ext}"`);
  }
  if (opts?.requireAllowedExtension && (!ext || !ALLOWED_DOCUMENT_EXTENSIONS.has(ext))) {
    throw new BadInputError(
      `Disallowed file extension "${ext || '(none)'}" for "${path.basename(filename)}". Allowed document extensions: ${Array.from(ALLOWED_DOCUMENT_EXTENSIONS).join(', ')}.`,
    );
  }
}

export async function resolveCanonicalDir(dir: string): Promise<string> {
  const resolved = path.resolve(dir);
  try {
    return await fs.realpath(resolved);
  } catch {
    return resolved;
  }
}

export function isPathStrictlyInsideDir(
  targetPath: string,
  allowedDir: string,
): boolean {
  const normalizedTarget =
    process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
  const normalizedAllowed =
    process.platform === 'win32' ? allowedDir.toLowerCase() : allowedDir;
  const rel = path.relative(normalizedAllowed, normalizedTarget);
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(rel)
  );
}
