import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BackgroundJobRunner,
  LocalFileStorage,
  PluginRegistry,
  SqliteJobRepository,
  WorkflowEngine,
} from '@ocr-mvp/core';
import {
  createWorkerOcrExecutor,
  registerDefaultOCRProviders,
} from '@ocr-mvp/ocr';
import { registerDefaultAIProviders } from '@ocr-mvp/ai';
import { registerDefaultIntegrations } from '@ocr-mvp/integrations';

export interface McpEngineRuntimeOptions {
  dbPath?: string;
  uploadsDir?: string;
  samplesDir?: string;
  useWorker?: boolean;
}

export interface McpEngineRuntime {
  engine: WorkflowEngine;
  repo: SqliteJobRepository;
  registry: PluginRegistry;
  dbPath: string;
  uploadsDir: string;
  samplesDir: string;
  projectRoot: string;
  close(): Promise<void>;
}

function resolveWorkspaceRoot(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  // packages/mcp-server/{src|dist} -> workspace root is 3 levels up
  return path.resolve(currentDir, '..', '..', '..');
}

export function createMcpEngineRuntime(
  opts?: McpEngineRuntimeOptions,
): McpEngineRuntime {
  const workspaceRoot = resolveWorkspaceRoot();
  const dbPath =
    opts?.dbPath ??
    process.env.OCR_DB_PATH ??
    path.join(workspaceRoot, 'data', 'ocr-mvp.sqlite');
  const uploadsDir =
    opts?.uploadsDir ??
    process.env.OCR_UPLOADS_DIR ??
    path.join(workspaceRoot, 'data', 'uploads');
  const samplesDir =
    opts?.samplesDir ??
    process.env.OCR_SAMPLES_DIR ??
    path.join(workspaceRoot, 'samples');

  const repo = new SqliteJobRepository(dbPath);
  const registry = new PluginRegistry();
  registerDefaultOCRProviders(registry);
  registerDefaultAIProviders(registry);
  registerDefaultIntegrations(registry, { sandboxStore: repo });

  const jobRunner = new BackgroundJobRunner({ concurrency: 2 });
  const ocrExecutor =
    opts?.useWorker === false ? undefined : createWorkerOcrExecutor();

  const engine = new WorkflowEngine({
    repo,
    registry,
    jobRunner,
    ocrExecutor,
    uploadsDir,
    fileStorage: new LocalFileStorage(uploadsDir),
    sandboxStore: repo,
  });

  return {
    engine,
    repo,
    registry,
    dbPath,
    uploadsDir,
    samplesDir,
    projectRoot: workspaceRoot,
    async close(): Promise<void> {
      await engine.waitForIdle();
      await repo.close();
    },
  };
}
