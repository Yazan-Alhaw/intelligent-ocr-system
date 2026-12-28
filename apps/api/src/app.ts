import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';
import type {
  PluginRegistry,
  SqliteJobRepository,
  WorkflowEngine,
} from '@ocr-mvp/core';
import { registerErrorHandler } from './error-handler.js';
import { registerDocumentRoutes } from './routes/documents.js';
import { registerErpRoutes } from './routes/erp.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerSettingsRoutes } from './routes/settings.js';
import { createApiRuntime } from './runtime.js';

export interface BuildApiAppOptions {
  dbPath?: string;
  uploadsDir?: string;
  samplesDir?: string;
  useWorker?: boolean;
  logger?: boolean;
}

export interface ApiAppContext {
  app: FastifyInstance;
  engine: WorkflowEngine;
  repo: SqliteJobRepository;
  registry: PluginRegistry;
  close: () => Promise<void>;
}

/**
 * Builds and configures the Fastify API application with all routes,
 * middleware, error handling, and runtime dependencies.
 */
export async function buildApiApp(
  opts: BuildApiAppOptions = {},
): Promise<ApiAppContext> {
  const runtime = createApiRuntime(opts);

  const app = Fastify({
    logger: opts.logger ?? false,
  });

  await app.register(cors, { origin: true });
  await app.register(multipart, {
    limits: {
      fileSize: 25 * 1024 * 1024,
    },
  });

  registerErrorHandler(app);

  app.addHook('onClose', async () => {
    await runtime.engine.waitForIdle();
    await runtime.repo.close();
  });

  registerHealthRoutes(app, {
    engine: runtime.engine,
    registry: runtime.registry,
    samplesDir: runtime.samplesDir,
  });
  registerDocumentRoutes(app, {
    engine: runtime.engine,
    uploadsDir: runtime.uploadsDir,
    samplesDir: runtime.samplesDir,
  });
  registerErpRoutes(app, { engine: runtime.engine });
  registerSettingsRoutes(app, {
    engine: runtime.engine,
    dbPath: runtime.dbPath,
    mcpBinPath: runtime.mcpBinPath,
  });

  return {
    app,
    engine: runtime.engine,
    repo: runtime.repo,
    registry: runtime.registry,
    close: async () => {
      await app.close();
    },
  };
}
