import fs from 'node:fs/promises';
import type {
  HealthStatus,
  OCRBlock,
  OCRCapability,
  OCRDocumentInput,
  OCROptions,
  OCRPage,
  OCRProvider,
  OCRResult,
} from '@ocr-mvp/core';
import { formatPagesAsMarkdown } from '../formatting/markdown-formatter.js';

export interface VLMOCRProviderOptions {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  fetchImpl?: typeof fetch;
}

interface ResolvedVLMConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function extractMessageContent(payload: unknown): string {
  const root = asRecord(payload);
  const choices = Array.isArray(root?.choices) ? root.choices : [];
  const firstChoice = asRecord(choices[0]);
  const message = asRecord(firstChoice?.message);
  const content = message?.content;

  if (typeof content === 'string') {
    return content.trim();
  }

  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      const partObj = asRecord(part);
      if (partObj?.type === 'text' && typeof partObj.text === 'string') {
        parts.push(partObj.text);
      }
    }
    return parts.join('\n').trim();
  }

  return '';
}

export class VLMOCRProvider implements OCRProvider {
  readonly id = 'vlm-ocr';
  readonly name = 'Vision LLM OCR (API)';
  readonly version = '1.0.0';
  readonly supportedMimeTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
  readonly capabilities: readonly OCRCapability[] = [
    'image-ocr',
    'complex-layout',
    'vlm',
    'multilingual',
  ];

  private readonly options: VLMOCRProviderOptions;

  constructor(options: VLMOCRProviderOptions = {}) {
    this.options = options;
  }

  private resolveConfig(
    apiConfig?: OCROptions['apiConfig'],
    override?: Record<string, unknown>,
  ): ResolvedVLMConfig {
    const nestedApiConfig = asRecord(override?.apiConfig);

    const baseUrl =
      readNonEmptyString(apiConfig?.baseUrl) ??
      readNonEmptyString(nestedApiConfig?.baseUrl) ??
      readNonEmptyString(override?.baseUrl) ??
      readNonEmptyString(this.options.baseUrl) ??
      readNonEmptyString(process.env.OCR_VLM_BASE_URL) ??
      DEFAULT_BASE_URL;

    const apiKey =
      readNonEmptyString(apiConfig?.apiKey) ??
      readNonEmptyString(nestedApiConfig?.apiKey) ??
      readNonEmptyString(override?.apiKey) ??
      readNonEmptyString(this.options.apiKey) ??
      readNonEmptyString(process.env.OCR_VLM_API_KEY) ??
      '';

    const model =
      readNonEmptyString(apiConfig?.model) ??
      readNonEmptyString(nestedApiConfig?.model) ??
      readNonEmptyString(override?.model) ??
      readNonEmptyString(this.options.model) ??
      readNonEmptyString(process.env.OCR_VLM_MODEL) ??
      DEFAULT_MODEL;

    return { baseUrl, apiKey, model };
  }

  async healthCheck(config?: Record<string, unknown>): Promise<HealthStatus> {
    const resolved = this.resolveConfig(undefined, config);
    if (resolved.apiKey) {
      return {
        ok: true,
        details: `Vision LLM OCR API configured (model: ${resolved.model})`,
      };
    }

    return {
      ok: false,
      details:
        'No Vision API key configured (set AI API key in Settings or OCR_VLM_API_KEY), or use MCP Harness-as-OCR.',
    };
  }

  async extract(input: OCRDocumentInput, options?: OCROptions): Promise<OCRResult> {
    const start = Date.now();
    const resolved = this.resolveConfig(options?.apiConfig, asRecord(options?.extra));

    if (!resolved.apiKey) {
      throw new Error(
        'VLMOCRProvider requires a Vision API key. Configure it via Settings (options.apiConfig.apiKey), constructor options, or OCR_VLM_API_KEY, or use MCP Harness-as-OCR.',
      );
    }

    let buffer: Buffer;
    if (input.buffer) {
      buffer = Buffer.from(input.buffer);
    } else if (input.filePath) {
      buffer = await fs.readFile(input.filePath);
    } else {
      throw new Error('VLMOCRProvider requires either input.buffer or input.filePath');
    }

    const mimeType = input.mimeType.split(';')[0].trim().toLowerCase() || 'image/png';
    const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;

    const fetchFn = this.options.fetchImpl ?? fetch;
    const endpoint = `${resolved.baseUrl.replace(/\/+$/, '')}/chat/completions`;

    const userPrompt = options?.language
      ? `Transcribe all text from this document image (filename: ${input.filename}, language hint: ${options.language}) into clean Markdown.`
      : `Transcribe all text from this document image (filename: ${input.filename}) into clean Markdown.`;

    const response = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resolved.apiKey}`,
      },
      body: JSON.stringify({
        model: resolved.model,
        temperature: 0,
        messages: [
          {
            role: 'system',
            content:
              'You are a high-precision OCR transcription engine. Transcribe all visible text faithfully into clean Markdown, preserving headings, key-value pairs, numbers, tables, and original languages (English, Arabic, etc.) without inventing or hallucinating missing data.',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: userPrompt },
              {
                type: 'image_url',
                image_url: { url: dataUrl },
              },
            ],
          },
        ],
      }),
    });

    if (!response.ok) {
      let bodySnippet = '';
      try {
        bodySnippet = (await response.text()).slice(0, 300);
      } catch {
        // ignore body read errors
      }
      throw new Error(
        `VLMOCRProvider API request failed (${response.status} ${response.statusText})${bodySnippet ? `: ${bodySnippet}` : ''}`,
      );
    }

    const payload: unknown = await response.json();
    const rawText = extractMessageContent(payload);
    const confidence = 0.94;

    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const blocks: OCRBlock[] = lines.map((line) => ({
      text: line,
      confidence,
      blockType: 'line',
    }));

    const pages: OCRPage[] = [
      {
        pageNumber: 1,
        text: rawText,
        blocks,
        confidence,
      },
    ];

    const markdown = rawText || formatPagesAsMarkdown(pages);

    return {
      providerId: this.id,
      rawText,
      markdown,
      pages,
      averageConfidence: confidence,
      durationMs: Math.max(0, Date.now() - start),
      metadata: {
        model: resolved.model,
        filename: input.filename,
      },
    };
  }
}
