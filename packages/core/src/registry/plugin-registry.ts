import type { AppSettings, HealthStatus } from '../contracts/common.js';
import type { OCRCapability, OCRProvider } from '../contracts/ocr.js';
import type { AIProvider, AIProviderConfig } from '../contracts/ai.js';
import type { IntegrationAdapter } from '../contracts/integration.js';
import { BadInputError } from '../errors.js';
import { resolvePluginConfig } from '../engine/settings-service.js';

export interface PluginHealthEntry {
  id: string;
  name: string;
  health: HealthStatus;
  meta?: Record<string, unknown>;
}

export interface AllPluginsHealth {
  ocr: PluginHealthEntry[];
  ai: PluginHealthEntry[];
  integrations: PluginHealthEntry[];
}

function normalizeMime(mimeType: string): string {
  return mimeType.split(';')[0].trim().toLowerCase();
}

function mimeMatchScore(supported: readonly string[], targetMime: string): number {
  const normalizedTarget = normalizeMime(targetMime);
  const targetType = normalizedTarget.split('/')[0];
  let best = 0;

  for (const raw of supported) {
    const pattern = normalizeMime(raw);
    if (pattern === normalizedTarget) {
      best = Math.max(best, 3); // exact match
    } else if (pattern.endsWith('/*') && pattern.slice(0, -2) === targetType) {
      best = Math.max(best, 2); // category wildcard, e.g. image/*
    } else if (pattern === '*/*') {
      best = Math.max(best, 1); // catch-all wildcard
    }
  }
  return best;
}

export class PluginRegistry {
  private readonly ocrProviders = new Map<string, OCRProvider>();
  private readonly aiProviders = new Map<string, AIProvider>();
  private readonly integrations = new Map<string, IntegrationAdapter>();

  registerOCR(provider: OCRProvider): this {
    this.ocrProviders.set(provider.id, provider);
    return this;
  }

  registerAI(provider: AIProvider): this {
    this.aiProviders.set(provider.id, provider);
    return this;
  }

  registerIntegration(adapter: IntegrationAdapter): this {
    this.integrations.set(adapter.id, adapter);
    return this;
  }

  getOCR(id: string): OCRProvider | undefined {
    return this.ocrProviders.get(id);
  }

  getAI(id: string): AIProvider | undefined {
    return this.aiProviders.get(id);
  }

  getIntegration(id: string): IntegrationAdapter | undefined {
    return this.integrations.get(id);
  }

  listOCR(): OCRProvider[] {
    return Array.from(this.ocrProviders.values());
  }

  listAI(): AIProvider[] {
    return Array.from(this.aiProviders.values());
  }

  listIntegrations(): IntegrationAdapter[] {
    return Array.from(this.integrations.values());
  }

  resolveOCR(
    mimeType: string,
    opts?: { providerId?: string; preferCapability?: OCRCapability },
  ): OCRProvider {
    if (opts?.providerId && opts.providerId !== 'auto') {
      const explicit = this.ocrProviders.get(opts.providerId);
      if (!explicit) {
        const available = this.listOCR()
          .map((p) => p.id)
          .join(', ');
        throw new BadInputError(
          `OCR provider "${opts.providerId}" not found. Available: [${available}]`,
        );
      }
      return explicit;
    }

    const candidates = this.listOCR()
      .map((provider) => ({
        provider,
        mimeScore: mimeMatchScore(provider.supportedMimeTypes, mimeType),
        hasCapability: opts?.preferCapability
          ? provider.capabilities.includes(opts.preferCapability)
          : false,
      }))
      .filter((entry) => entry.mimeScore > 0);

    if (candidates.length === 0) {
      const available = this.listOCR()
        .map((p) => `${p.id} (${p.supportedMimeTypes.join(',')})`)
        .join(', ');
      throw new BadInputError(
        `No OCR provider supports MIME type "${mimeType}". Registered: [${available}]`,
      );
    }

    candidates.sort((a, b) => {
      if (opts?.preferCapability && a.hasCapability !== b.hasCapability) {
        return a.hasCapability ? -1 : 1;
      }
      if (a.mimeScore !== b.mimeScore) {
        return b.mimeScore - a.mimeScore;
      }
      return 0;
    });

    return candidates[0].provider;
  }

  async healthCheckAll(settings?: AppSettings): Promise<AllPluginsHealth> {
    const aiConfig: AIProviderConfig | undefined = settings
      ? {
          baseUrl: settings.aiApi.baseUrl,
          apiKey: settings.aiApi.apiKey,
          model: settings.aiApi.model,
        }
      : undefined;

    const safeHealth = async (fn: () => Promise<HealthStatus>): Promise<HealthStatus> => {
      const start = Date.now();
      try {
        const res = await fn();
        return {
          ...res,
          latencyMs: res.latencyMs ?? Date.now() - start,
        };
      } catch (err) {
        return {
          ok: false,
          details: err instanceof Error ? err.message : String(err),
          latencyMs: Date.now() - start,
        };
      }
    };

    const [ocr, ai, integrations] = await Promise.all([
      Promise.all(
        this.listOCR().map(async (p) => {
          const pluginCfg = resolvePluginConfig(p.id, settings);
          const mergedConfig =
            aiConfig || pluginCfg
              ? { ...(aiConfig ?? {}), ...(pluginCfg ?? {}) }
              : undefined;
          return {
            id: p.id,
            name: p.name,
            health: await safeHealth(() => p.healthCheck(mergedConfig)),
            meta: {
              version: p.version,
              supportedMimeTypes: [...p.supportedMimeTypes],
              capabilities: [...p.capabilities],
            },
          };
        }),
      ),
      Promise.all(
        this.listAI().map(async (p) => {
          const pluginCfg = resolvePluginConfig(p.id, settings);
          const mergedConfig: AIProviderConfig | undefined =
            aiConfig || pluginCfg
              ? { ...(aiConfig ?? {}), ...(pluginCfg ?? {}) }
              : undefined;
          return {
            id: p.id,
            name: p.name,
            health: await safeHealth(() => p.healthCheck(mergedConfig)),
            meta: { mode: p.mode },
          };
        }),
      ),
      Promise.all(
        this.listIntegrations().map(async (adapter) => {
          const config = resolvePluginConfig(adapter.id, settings);
          return {
            id: adapter.id,
            name: adapter.name,
            health: await safeHealth(() => adapter.healthCheck(config)),
            meta: {
              category: adapter.category,
              supportedEntities: [...adapter.supportedEntities],
            },
          };
        }),
      ),
    ]);

    return { ocr, ai, integrations };
  }
}
