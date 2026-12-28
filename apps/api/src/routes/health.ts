import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  MCP_HARNESS_OCR_CATALOG_ENTRY,
  inferMimeType,
  type PluginRegistry,
  type WorkflowEngine,
} from '@ocr-mvp/core';

export const SAMPLE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.pdf',
  '.txt',
  '.md',
]);

export interface HealthRoutesDeps {
  engine: WorkflowEngine;
  registry: PluginRegistry;
  samplesDir: string;
}

/**
 * Registers health, plugin catalog, and sample discovery routes.
 */
export function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthRoutesDeps,
): void {
  const { engine, registry, samplesDir } = deps;

  app.get('/api/health', async () => {
    return {
      ok: true,
      status: await engine.getSystemStatus(),
    };
  });

  app.get('/api/plugins', async () => {
    const status = await engine.getSystemStatus();
    return {
      ocr: registry.listOCR().map((p) => ({
        id: p.id,
        name: p.name,
        version: p.version,
        supportedMimeTypes: [...p.supportedMimeTypes],
        capabilities: [...p.capabilities],
      })),
      ai: registry.listAI().map((p) => ({
        id: p.id,
        name: p.name,
        mode: p.mode,
      })),
      integrations: registry.listIntegrations().map((a) => ({
        id: a.id,
        name: a.name,
        category: a.category,
        supportedEntities: [...a.supportedEntities],
      })),
      mcpHarnessOcr: {
        ...MCP_HARNESS_OCR_CATALOG_ENTRY,
        supported: true,
      },
      health: status.plugins,
    };
  });

  app.get('/api/samples', async () => {
    try {
      const entries = await fs.readdir(samplesDir, { withFileTypes: true });
      const samples = await Promise.all(
        entries
          .filter(
            (entry) =>
              entry.isFile() &&
              !entry.name.startsWith('.') &&
              SAMPLE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()),
          )
          .map(async (entry) => {
            const fullPath = path.join(samplesDir, entry.name);
            const stat = await fs.stat(fullPath);
            return {
              name: entry.name,
              filename: entry.name,
              mimeType: inferMimeType(entry.name),
              size: stat.size,
            };
          }),
      );
      samples.sort((a, b) => a.name.localeCompare(b.name));
      return { samples };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return { samples: [] };
      }
      throw err;
    }
  });
}
