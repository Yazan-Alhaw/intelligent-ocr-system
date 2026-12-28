import type { PluginRegistry, SandboxErpStore } from '@ocr-mvp/core';
import { MockERPAdapter } from './adapters/mock-erp-adapter.js';
import { WebhookAdapter } from './adapters/webhook-adapter.js';
import { HubSpotAdapter } from './adapters/hubspot-adapter.js';

export * from './mappers/payload-mappers.js';
export * from './adapters/mock-erp-adapter.js';
export * from './adapters/webhook-adapter.js';
export * from './adapters/hubspot-adapter.js';

/**
 * Registers all built-in integration adapters (`mock-erp`, `webhook`, `hubspot`) into the registry.
 */
export function registerDefaultIntegrations(
  registry: PluginRegistry,
  opts?: { sandboxStore?: SandboxErpStore },
): PluginRegistry {
  registry.registerIntegration(new MockERPAdapter(opts?.sandboxStore));
  registry.registerIntegration(new WebhookAdapter());
  registry.registerIntegration(new HubSpotAdapter());
  return registry;
}
