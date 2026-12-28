import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Actor,
  DocumentJob,
  MAX_INLINE_MCP_IMAGE_BYTES,
  MCP_HARNESS_OCR_CATALOG_ENTRY,
  MCP_INLINE_IMAGE_MIME_TYPES,
  OcrCatalogEntry,
  PluginRegistry,
  WorkflowEngine,
} from '@ocr-mvp/core';
import { DocumentOcrInspection, inspectDocumentForOcr } from '@ocr-mvp/ocr';

export type { OcrCatalogEntry };

export const MCP_ACTOR: Actor = { type: 'mcp_harness', id: 'mcp-client' };

export interface OcrMcpServerOptions {
  /**
   * Directories from which `ingest_document({ filePath })` is permitted to read files.
   * Defaults to `process.env.OCR_MCP_ALLOWED_DIRS` (split by `path.delimiter`) if set,
   * otherwise `[uploadsDir, samplesDir, path.join(projectRoot, 'data')]`.
   */
  allowedDirs?: string[];
  uploadsDir?: string;
  samplesDir?: string;
  projectRoot?: string;
}

export interface McpToolContext {
  engine: WorkflowEngine;
  registry: PluginRegistry;
  allowedDirs: string[];
}

export type InlineImageBlock = {
  type: 'image';
  data: string;
  mimeType: string;
};

export function resolveDefaultProjectRoot(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  // packages/mcp-server/{src|dist} -> project root is 3 levels up
  return path.resolve(currentDir, '..', '..', '..');
}

export function resolveAllowedDirs(options?: OcrMcpServerOptions): string[] {
  if (options?.allowedDirs !== undefined) {
    return options.allowedDirs
      .map((dir) => dir.trim())
      .filter((dir) => dir.length > 0);
  }

  const envRaw = process.env.OCR_MCP_ALLOWED_DIRS;
  if (envRaw) {
    const parsed = envRaw
      .split(path.delimiter)
      .map((dir) => dir.trim())
      .filter((dir) => dir.length > 0);
    if (parsed.length > 0) {
      return parsed;
    }
  }

  const projectRoot = options?.projectRoot ?? resolveDefaultProjectRoot();
  const uploadsDir =
    options?.uploadsDir ??
    process.env.OCR_UPLOADS_DIR ??
    path.join(projectRoot, 'data', 'uploads');
  const samplesDir =
    options?.samplesDir ??
    process.env.OCR_SAMPLES_DIR ??
    path.join(projectRoot, 'samples');

  return [uploadsDir, samplesDir, path.join(projectRoot, 'data')];
}

export async function buildOcrCatalog(
  engine: WorkflowEngine,
  registry: PluginRegistry,
): Promise<OcrCatalogEntry[]> {
  const settings = await engine.getSettings();
  const aiConfig = {
    baseUrl: settings.aiApi.baseUrl,
    apiKey: settings.aiApi.apiKey,
    model: settings.aiApi.model,
  };

  const registeredEntries = await Promise.all(
    registry.listOCR().map(async (provider): Promise<OcrCatalogEntry> => {
      try {
        const health = await provider.healthCheck(aiConfig);
        return {
          id: provider.id,
          name: provider.name,
          capabilities: [...provider.capabilities],
          supportedMimeTypes: [...provider.supportedMimeTypes],
          healthy: health.ok,
          details: health.details ?? (health.ok ? 'Healthy' : 'Unavailable'),
        };
      } catch (err) {
        return {
          id: provider.id,
          name: provider.name,
          capabilities: [...provider.capabilities],
          supportedMimeTypes: [...provider.supportedMimeTypes],
          healthy: false,
          details: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  return [
    ...registeredEntries,
    {
      ...MCP_HARNESS_OCR_CATALOG_ENTRY,
      capabilities: [...MCP_HARNESS_OCR_CATALOG_ENTRY.capabilities],
      supportedMimeTypes: [...MCP_HARNESS_OCR_CATALOG_ENTRY.supportedMimeTypes],
    },
  ];
}

export async function inspectJobFile(
  job: DocumentJob,
): Promise<{ inspection: DocumentOcrInspection; buffer: Buffer } | null> {
  try {
    const buffer = await fs.readFile(job.filePath);
    const inspection = inspectDocumentForOcr(buffer, job.mimeType, job.filename);
    return { inspection, buffer };
  } catch {
    return null;
  }
}

export function buildInlineImageContentIfSupported(
  buffer: Buffer,
  mimeType: string,
): InlineImageBlock | null {
  const normalizedMime = mimeType.split(';')[0].trim().toLowerCase();
  if (
    !MCP_INLINE_IMAGE_MIME_TYPES.has(normalizedMime) ||
    buffer.byteLength > MAX_INLINE_MCP_IMAGE_BYTES
  ) {
    return null;
  }
  return {
    type: 'image',
    data: buffer.toString('base64'),
    mimeType: normalizedMime,
  };
}

export function okJson(data: unknown, imageBlock?: InlineImageBlock | null) {
  const content: Array<{ type: 'text'; text: string } | InlineImageBlock> = [
    {
      type: 'text',
      text: JSON.stringify(data, null, 2),
    },
  ];
  if (imageBlock) {
    content.push(imageBlock);
  }
  return { content };
}

export function errResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ error: message }, null, 2),
      },
    ],
  };
}
