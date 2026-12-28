import type { PluginRegistry } from '@ocr-mvp/core';
import { HeuristicRuleAIProvider } from './providers/heuristic-provider.js';
import { OpenAICompatibleAIProvider } from './providers/openai-compatible-provider.js';

export { HeuristicRuleAIProvider } from './providers/heuristic-provider.js';
export {
  OpenAICompatibleAIProvider,
  type OpenAICompatibleProviderOptions,
} from './providers/openai-compatible-provider.js';
export { extractAndValidateJson, type ExtractJsonOptions } from './utils/json-repair.js';

export function registerDefaultAIProviders(registry: PluginRegistry): PluginRegistry {
  registry.registerAI(new HeuristicRuleAIProvider());
  registry.registerAI(new OpenAICompatibleAIProvider());
  return registry;
}
