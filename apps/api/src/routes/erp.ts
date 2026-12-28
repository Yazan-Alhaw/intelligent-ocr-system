import type { FastifyInstance } from 'fastify';
import type { WorkflowEngine } from '@ocr-mvp/core';

export interface ErpRoutesDeps {
  engine: WorkflowEngine;
}

/**
 * Registers sandbox ERP inspection routes.
 */
export function registerErpRoutes(
  app: FastifyInstance,
  deps: ErpRoutesDeps,
): void {
  const { engine } = deps;

  app.get('/api/sandbox-erp/records', async () => {
    const records = await engine.listSandboxErpRecords();
    return { records };
  });
}
