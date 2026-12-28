#!/usr/bin/env node
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMcpEngineRuntime } from './runtime.js';
import { createOcrMcpServer } from './server.js';

function parseAllowedDirsEnv(): string[] | undefined {
  const raw = process.env.OCR_MCP_ALLOWED_DIRS;
  if (!raw) return undefined;
  const dirs = raw
    .split(path.delimiter)
    .map((dir) => dir.trim())
    .filter((dir) => dir.length > 0);
  return dirs.length > 0 ? dirs : undefined;
}

async function main(): Promise<void> {
  const runtime = createMcpEngineRuntime();
  const server = createOcrMcpServer(runtime.engine, runtime.registry, {
    uploadsDir: runtime.uploadsDir,
    samplesDir: runtime.samplesDir,
    projectRoot: runtime.projectRoot,
    allowedDirs: parseAllowedDirsEnv(),
  });
  const transport = new StdioServerTransport();

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.error(`[ocr-mvp-mcp] Received ${signal}, shutting down...`);
    try {
      await server.close();
      await runtime.close();
    } catch (err) {
      console.error('[ocr-mvp-mcp] Error during shutdown:', err);
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  await server.connect(transport);
  console.error(
    `[ocr-mvp-mcp] Server started on stdio (db=${runtime.dbPath}, uploads=${runtime.uploadsDir})`,
  );
}

main().catch((err) => {
  console.error('[ocr-mvp-mcp] Fatal startup error:', err);
  process.exit(1);
});
