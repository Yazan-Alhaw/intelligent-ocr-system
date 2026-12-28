import {
  getDocumentJsonSchema,
  type AIProvider,
  type AIProviderConfig,
  type DocumentType,
  type ExtractedDocument,
  type HealthStatus,
  type StructureInput,
} from '@ocr-mvp/core';
import { extractAndValidateJson } from '../utils/json-repair.js';

export interface OpenAICompatibleProviderOptions {
  fetchImpl?: typeof fetch;
  defaultBaseUrl?: string;
  defaultModel?: string;
  defaultTimeoutMs?: number;
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';
const DEFAULT_TIMEOUT_MS = 30_000;

export class OpenAICompatibleAIProvider implements AIProvider {
  readonly id = 'openai-compatible';
  readonly name = 'OpenAI-Compatible API';
  readonly mode = 'api' as const;

  private readonly fetchImpl: typeof fetch;
  private readonly defaultBaseUrl: string;
  private readonly defaultModel: string;
  private readonly defaultTimeoutMs: number;

  constructor(options: OpenAICompatibleProviderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.defaultBaseUrl = options.defaultBaseUrl ?? DEFAULT_BASE_URL;
    this.defaultModel = options.defaultModel ?? DEFAULT_MODEL;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async healthCheck(config?: AIProviderConfig): Promise<HealthStatus> {
    const apiKey = config?.apiKey?.trim();
    if (!apiKey) {
      return {
        ok: false,
        details: 'API key not configured',
      };
    }

    const baseUrl = (config?.baseUrl?.trim() || this.defaultBaseUrl).replace(/\/+$/, '');
    const model = config?.model?.trim() || this.defaultModel;

    return {
      ok: true,
      details: `Configured for ${model} at ${baseUrl}`,
    };
  }

  async structureDocument(
    input: StructureInput,
    config?: AIProviderConfig,
  ): Promise<ExtractedDocument> {
    const apiKey = config?.apiKey?.trim();
    if (!apiKey) {
      throw new Error('OpenAI-Compatible API key is not configured');
    }

    const baseUrl = (config?.baseUrl?.trim() || this.defaultBaseUrl).replace(/\/+$/, '');
    const model = config?.model?.trim() || this.defaultModel;
    const timeoutMs = config?.timeoutMs ?? this.defaultTimeoutMs;

    const targetType: DocumentType = input.documentTypeHint ?? 'generic';
    const jsonSchema = input.schema ?? getDocumentJsonSchema(targetType);

    const systemPrompt = [
      'You are a strict document extraction engine.',
      'Return ONLY a single valid JSON object matching the ExtractedDocument schema below. Do not include commentary.',
      `Target documentType hint: "${targetType}" (choose the best match from: invoice, receipt, purchase_order, contact, generic).`,
      `JSON Schema:\n${JSON.stringify(jsonSchema, null, 2)}`,
    ].join('\n\n');

    const userParts = [
      input.filename ? `Filename: ${input.filename}` : null,
      'OCR Markdown Content:',
      input.ocrResult.markdown || input.ocrResult.rawText,
    ].filter(Boolean);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await this.fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userParts.join('\n\n') },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw new Error(
          `OpenAI-compatible API error (${response.status} ${response.statusText})${errorText ? `: ${errorText.slice(0, 300)}` : ''}`,
        );
      }

      const payload = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) {
        throw new Error('OpenAI-compatible API returned an empty completion');
      }

      const extracted = extractAndValidateJson(content, {
        fallbackExtractedBy: { mode: 'api', actor: model },
      });

      return {
        ...extracted,
        extractedBy: {
          mode: 'api',
          actor: model,
        },
      };
    } finally {
      clearTimeout(timer);
    }
  }
}
