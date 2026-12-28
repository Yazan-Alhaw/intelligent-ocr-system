import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BackgroundJobRunner,
  LocalFileStorage,
  PluginRegistry,
  SqliteJobRepository,
  WorkflowEngine,
} from '@ocr-mvp/core';
import { registerDefaultAIProviders } from '@ocr-mvp/ai';
import { registerDefaultIntegrations } from '@ocr-mvp/integrations';
import {
  createWorkerOcrExecutor,
  registerDefaultOCRProviders,
} from '@ocr-mvp/ocr';

export interface CreateApiRuntimeOptions {
  dbPath?: string;
  uploadsDir?: string;
  samplesDir?: string;
  useWorker?: boolean;
}

export interface ApiRuntime {
  engine: WorkflowEngine;
  repo: SqliteJobRepository;
  registry: PluginRegistry;
  dbPath: string;
  uploadsDir: string;
  samplesDir: string;
  mcpBinPath: string;
}

function getWorkspaceRoot(): string {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(__dirname, '..', '..', '..');
}

/**
 * Composition root for the API server: instantiates storage, plugin registry,
 * background job runner, optional worker OCR executor, and WorkflowEngine.
 */
export function createApiRuntime(
  opts: CreateApiRuntimeOptions = {},
): ApiRuntime {
  const workspaceRoot = getWorkspaceRoot();

  const dbPath = path.resolve(
    opts.dbPath ??
      process.env.OCR_DB_PATH ??
      path.join(workspaceRoot, 'data', 'ocr-mvp.sqlite'),
  );
  const uploadsDir = path.resolve(
    opts.uploadsDir ??
      process.env.OCR_UPLOADS_DIR ??
      path.join(workspaceRoot, 'data', 'uploads'),
  );
  const samplesDir = path.resolve(
    opts.samplesDir ??
      process.env.OCR_SAMPLES_DIR ??
      path.join(workspaceRoot, 'samples'),
  );
  const mcpBinPath = path.resolve(
    workspaceRoot,
    'packages',
    'mcp-server',
    'dist',
    'bin.js',
  );

  const repo = new SqliteJobRepository(dbPath);
  const fileStorage = new LocalFileStorage(uploadsDir);
  const registry = new PluginRegistry();
  registerDefaultOCRProviders(registry);
  registerDefaultAIProviders(registry);
  registerDefaultIntegrations(registry, { sandboxStore: repo });

  const jobRunner = new BackgroundJobRunner({ concurrency: 2 });
  const ocrExecutor =
    opts.useWorker === false ? undefined : createWorkerOcrExecutor();

  const engine = new WorkflowEngine({
    repo,
    sandboxStore: repo,
    fileStorage,
    registry,
    jobRunner,
    ocrExecutor,
    uploadsDir,
  });

  return {
    engine,
    repo,
    registry,
    dbPath,
    uploadsDir,
    samplesDir,
    mcpBinPath,
  };
}
