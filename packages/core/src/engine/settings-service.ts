import {
  AppSettings,
  AppSettingsSchema,
  isMaskedSecret,
  maskSensitiveSettings,
  SENSITIVE_KEY_PATTERN,
} from '../contracts/common.js';
import type { SettingsStore } from '../storage/repository.js';

function resolveSecret(incoming: string | undefined, existing: string): string {
  if (incoming === undefined) return existing;
  if (incoming === '') return '';
  if (isMaskedSecret(incoming)) return existing;
  return incoming;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mergePluginConfigRecord(
  incoming: Record<string, unknown>,
  existing: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...existing };
  for (const [key, val] of Object.entries(incoming)) {
    const prev = existing[key];
    if (SENSITIVE_KEY_PATTERN.test(key) && (typeof val === 'string' || val === undefined)) {
      result[key] = resolveSecret(val, typeof prev === 'string' ? prev : '');
    } else if (isPlainRecord(val) && isPlainRecord(prev)) {
      result[key] = mergePluginConfigRecord(val, prev);
    } else {
      result[key] = val;
    }
  }
  return result;
}

export function resolvePluginConfig(
  pluginId: string,
  settings?: AppSettings,
): Record<string, unknown> | undefined {
  if (!settings) return undefined;

  let legacy: Record<string, unknown> | undefined;
  if (pluginId === 'webhook') {
    legacy = { ...settings.webhook };
  } else if (pluginId === 'hubspot') {
    legacy = { ...settings.hubspot };
  } else if (pluginId === 'aiApi') {
    legacy = { ...settings.aiApi };
  }

  const dynamic = settings.pluginConfigs?.[pluginId];
  if (!legacy && !dynamic) {
    return undefined;
  }
  return {
    ...(legacy ?? {}),
    ...(dynamic ?? {}),
  };
}

export class SettingsService {
  constructor(private readonly store: SettingsStore) {}

  async getSettings(opts?: { maskSensitive?: boolean }): Promise<AppSettings> {
    const settings = await this.store.getSettings();
    return opts?.maskSensitive ? maskSensitiveSettings(settings) : settings;
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.store.getSettings();
    let defaultAiProviderId = patch.defaultAiProviderId ?? current.defaultAiProviderId;
    if (patch.aiMode !== undefined && patch.defaultAiProviderId === undefined) {
      if (patch.aiMode === 'api' && current.defaultAiProviderId === 'heuristic') {
        defaultAiProviderId = 'openai-compatible';
      } else if (patch.aiMode === 'heuristic') {
        defaultAiProviderId = 'heuristic';
      }
    }

    let mergedPluginConfigs: Record<string, Record<string, unknown>> = {
      ...current.pluginConfigs,
    };
    if (patch.pluginConfigs) {
      mergedPluginConfigs = { ...current.pluginConfigs };
      for (const [pluginId, incomingCfg] of Object.entries(patch.pluginConfigs)) {
        const existingCfg = current.pluginConfigs[pluginId] ?? {};
        mergedPluginConfigs[pluginId] = mergePluginConfigRecord(incomingCfg, existingCfg);
      }
    }

    const merged = AppSettingsSchema.parse({
      ...current,
      ...patch,
      defaultAiProviderId,
      aiApi: patch.aiApi
        ? {
            ...current.aiApi,
            ...patch.aiApi,
            apiKey: resolveSecret(patch.aiApi.apiKey, current.aiApi.apiKey),
          }
        : current.aiApi,
      webhook: patch.webhook
        ? {
            ...current.webhook,
            ...patch.webhook,
            secret: resolveSecret(patch.webhook.secret, current.webhook.secret),
            headers: patch.webhook.headers ?? current.webhook.headers,
          }
        : current.webhook,
      hubspot: patch.hubspot
        ? {
            ...current.hubspot,
            ...patch.hubspot,
            apiKey: resolveSecret(patch.hubspot.apiKey, current.hubspot.apiKey),
          }
        : current.hubspot,
      pluginConfigs: mergedPluginConfigs,
    });

    return this.store.saveSettings(merged);
  }

  resolvePluginConfig(
    pluginId: string,
    settings: AppSettings,
  ): Record<string, unknown> | undefined {
    return resolvePluginConfig(pluginId, settings);
  }
}
