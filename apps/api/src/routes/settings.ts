import type { FastifyInstance } from 'fastify';
import {
  AppSettingsSchema,
  maskSensitiveSettings,
  type AppSettings,
  type WorkflowEngine,
} from '@ocr-mvp/core';

export interface SettingsRoutesDeps {
  engine: WorkflowEngine;
  dbPath: string;
  mcpBinPath: string;
}

const SettingsPatchSchema = AppSettingsSchema.deepPartial();

/**
 * Registers application settings and MCP configuration routes.
 */
export function registerSettingsRoutes(
  app: FastifyInstance,
  deps: SettingsRoutesDeps,
): void {
  const { engine, dbPath, mcpBinPath } = deps;

  app.get('/api/settings', async () => {
    const settings = await engine.getSettings({ maskSensitive: true });
    const mcpConfig = {
      mcpServers: {
        'ocr-system-mvp': {
          command: 'node',
          args: [mcpBinPath],
          env: {
            OCR_DB_PATH: dbPath,
          },
        },
      },
    };
    return { settings, mcpConfig };
  });

  app.put('/api/settings', async (request) => {
    const patch = SettingsPatchSchema.parse(
      request.body,
    ) as Partial<AppSettings>;
    const updated = await engine.updateSettings(patch);
    return { settings: maskSensitiveSettings(updated) };
  });
}
