import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  KeyRound,
  Loader2,
  Save,
  ShieldCheck,
  Sparkles,
  Terminal,
  Webhook,
} from 'lucide-react';
import type {
  AiMode,
  AppSettings,
  AppSettingsPatch,
  McpConfig,
  PluginsResponse,
} from '../types';

interface SettingsViewProps {
  settings: AppSettings | null;
  mcpConfig: McpConfig | null;
  plugins: PluginsResponse | null;
  onSaveSettings: (patch: AppSettingsPatch) => Promise<void>;
}

const AI_MODES: Array<{
  mode: AiMode;
  title: string;
  badge: string;
  description: string;
  accent: string;
}> = [
  {
    mode: 'mcp_harness',
    title: 'MCP Harness Mode',
    badge: 'Zero API Cost',
    description:
      'Your external AI harness (Claude Desktop, Cursor, Antigravity) reads OCR markdown via MCP resources and submits structured JSON directly.',
    accent: 'border-indigo-500 bg-indigo-50/60',
  },
  {
    mode: 'api',
    title: 'AI API Mode',
    badge: 'OpenAI-Compatible',
    description:
      'Calls an OpenAI-compatible chat completions endpoint automatically to structure extracted OCR markdown.',
    accent: 'border-sky-500 bg-sky-50/60',
  },
  {
    mode: 'heuristic',
    title: 'Offline Heuristic Mode',
    badge: '100% Local',
    description:
      'Deterministic local regex & layout parser for invoices, receipts, POs, and contacts with zero external network calls.',
    accent: 'border-emerald-500 bg-emerald-50/60',
  },
];

const MCP_TOOLS = [
  {
    name: 'ingest_document',
    desc: 'Ingests a local file path or base64 document and runs OCR in the background worker.',
  },
  {
    name: 'ocr_document',
    desc: 'Pulls uploaded document images/files for visual OCR or submits harness-generated OCR markdown back to the workbench.',
  },
  {
    name: 'extract_fields',
    desc: 'Submits harness-structured JSON fields/line items (or runs configured AI provider).',
  },
  {
    name: 'push_to_crm',
    desc: 'Previews (dryRun) or pushes an approved document to a registered ERP/CRM adapter.',
  },
  {
    name: 'get_job_status',
    desc: 'Returns current job status, confidence, extracted fields, and audit trail.',
  },
];

const MCP_RESOURCES = [
  {
    uri: 'ocr://jobs/{jobId}/markdown',
    desc: 'Clean markdown representation of the OCR output for a given document job.',
  },
  {
    uri: 'ocr://jobs/{jobId}/file',
    desc: 'Raw uploaded document file (image or PDF) for direct visual inspection by an MCP harness.',
  },
  {
    uri: 'ocr://schemas/{documentType}',
    desc: 'Strict JSON Schema for invoice, receipt, purchase_order, contact, or generic.',
  },
];

export function SettingsView({
  settings,
  mcpConfig,
  plugins,
  onSaveSettings,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<AppSettings | null>(settings);
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [hubspotKeyInput, setHubspotKeyInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [copiedMcp, setCopiedMcp] = useState(false);

  useEffect(() => {
    if (settings) {
      setDraft(structuredClone(settings));
    }
  }, [settings]);

  if (!draft) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-xs text-[#6B7078]">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading settings…
      </div>
    );
  }

  const mcpJson = mcpConfig ? JSON.stringify(mcpConfig, null, 2) : '{}';

  async function handleCopyMcp() {
    try {
      await navigator.clipboard.writeText(mcpJson);
      setCopiedMcp(true);
      setTimeout(() => setCopiedMcp(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleSave() {
    if (!draft) return;
    setSaving(true);
    try {
      const patch: AppSettingsPatch = {
        aiMode: draft.aiMode,
        defaultOcrProviderId: draft.defaultOcrProviderId,
        defaultAiProviderId: draft.defaultAiProviderId,
        defaultIntegrationId: draft.defaultIntegrationId,
        requireReview: draft.requireReview,
        autoApproveThreshold: draft.autoApproveThreshold,
        aiApi: {
          baseUrl: draft.aiApi.baseUrl,
          model: draft.aiApi.model,
          ...(aiApiKeyInput.trim() ? { apiKey: aiApiKeyInput.trim() } : {}),
        },
        webhook: {
          url: draft.webhook.url,
          ...(webhookSecretInput.trim() ? { secret: webhookSecretInput.trim() } : {}),
        },
        hubspot: {
          dryRun: draft.hubspot.dryRun,
          ...(hubspotKeyInput.trim() ? { apiKey: hubspotKeyInput.trim() } : {}),
        },
      };
      await onSaveSettings(patch);
      setAiApiKeyInput('');
      setWebhookSecretInput('');
      setHubspotKeyInput('');
    } finally {
      setSaving(false);
    }
  }

  function handleSelectAiMode(mode: AiMode) {
    if (!draft) return;
    const nextAiProviderId =
      mode === 'api'
        ? 'openai-compatible'
        : mode === 'heuristic'
          ? 'heuristic'
          : draft.defaultAiProviderId || 'heuristic';
    setDraft({
      ...draft,
      aiMode: mode,
      defaultAiProviderId: nextAiProviderId,
    });
  }

  function getActiveProviderLabel(mode: AiMode): string {
    if (mode === 'api') return 'openai-compatible';
    if (mode === 'heuristic') return 'heuristic';
    return `MCP harness (fallback: ${draft?.defaultAiProviderId || 'heuristic'})`;
  }

  return (
    <div className="animate-fade-in mx-auto max-w-[1360px] space-y-6 p-6 lg:p-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-[#6B7078]">
            Hybrid Architecture & Harness Connectivity
          </div>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-[#141517]">
            Settings & MCP Connect
          </h1>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="inline-flex items-center gap-2 rounded-lg bg-[#141517] px-4 py-2 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#1D4ED8] disabled:opacity-50"
        >
          {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
          Save Settings
        </button>
      </div>

      {/* Hybrid AI Mode Selector Cards */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-indigo-700" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#141517]">
            Hybrid AI Structuring Mode
          </h2>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {AI_MODES.map((item) => {
            const active = draft.aiMode === item.mode;
            return (
              <button
                key={item.mode}
                type="button"
                onClick={() => handleSelectAiMode(item.mode)}
                className={`flex flex-col rounded-xl border-2 p-4 text-left transition ${
                  active
                    ? `${item.accent} shadow-xs`
                    : 'border-[#E4E2DC] bg-white hover:border-[#C5C1B6]'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-sm font-extrabold text-[#141517]">{item.title}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                      active
                        ? 'bg-[#141517] text-white'
                        : 'bg-[#F0EFEA] text-[#5A5E66]'
                    }`}
                  >
                    {item.badge}
                  </span>
                </div>
                <p className="mt-2 flex-1 text-xs leading-relaxed text-[#5A5E66]">
                  {item.description}
                </p>
                <div className="mt-3 w-full border-t border-black/5 pt-2 font-mono-tabular text-[10px] font-semibold text-[#5A5E66]">
                  Active provider:{' '}
                  <span className="text-[#141517]">{getActiveProviderLabel(item.mode)}</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Pipeline Defaults + Provider Credentials */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Pipeline Defaults */}
        <section className="rounded-xl border border-[#E4E2DC] bg-white p-5 shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
          <div className="flex items-center gap-2 border-b border-[#EFECE4] pb-3">
            <ShieldCheck className="h-4 w-4 text-[#1D4ED8]" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#141517]">
              Pipeline Defaults & Review Policy
            </h2>
          </div>

          <div className="mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="block font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                  Default OCR
                </label>
                <select
                  value={draft.defaultOcrProviderId}
                  onChange={(e) =>
                    setDraft({ ...draft, defaultOcrProviderId: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-[#D8D5CC] bg-[#FAF9F6] px-2.5 py-2 text-xs font-semibold text-[#141517] focus:border-[#1D4ED8] focus:outline-none"
                >
                  <option value="auto">auto</option>
                  {(plugins?.ocr ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.id}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                  Default AI
                </label>
                <select
                  value={draft.defaultAiProviderId}
                  onChange={(e) =>
                    setDraft({ ...draft, defaultAiProviderId: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-[#D8D5CC] bg-[#FAF9F6] px-2.5 py-2 text-xs font-semibold text-[#141517] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {(plugins?.ai ?? [{ id: 'heuristic' }, { id: 'openai-compatible' }]).map(
                    (p) => (
                      <option key={p.id} value={p.id}>
                        {p.id}
                      </option>
                    ),
                  )}
                </select>
              </div>

              <div>
                <label className="block font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                  Default ERP/CRM
                </label>
                <select
                  value={draft.defaultIntegrationId}
                  onChange={(e) =>
                    setDraft({ ...draft, defaultIntegrationId: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-[#D8D5CC] bg-[#FAF9F6] px-2.5 py-2 text-xs font-semibold text-[#141517] focus:border-[#1D4ED8] focus:outline-none"
                >
                  {(plugins?.integrations ?? [{ id: 'mock-erp' }]).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Require Human Review Toggle */}
            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-3.5 py-3">
              <div>
                <div className="text-xs font-bold text-[#141517]">Require Human Review (HITL)</div>
                <div className="text-[11px] text-[#6B7078]">
                  Hold extracted documents in Pending Review until manually approved
                </div>
              </div>
              <input
                type="checkbox"
                checked={draft.requireReview}
                onChange={(e) => setDraft({ ...draft, requireReview: e.target.checked })}
                className="h-4 w-4 rounded accent-[#1D4ED8]"
              />
            </label>

            {/* Auto-Approve Threshold Slider */}
            <div className="rounded-lg border border-[#E4E2DC] bg-[#FAF9F6] px-3.5 py-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#141517]">
                  Auto-Approve Confidence Threshold
                </span>
                <span className="rounded bg-[#141517] px-2 py-0.5 font-mono-tabular text-xs font-semibold text-white">
                  {draft.autoApproveThreshold.toFixed(2)} (
                  {Math.round(draft.autoApproveThreshold * 100)}%)
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={1}
                step={0.01}
                value={draft.autoApproveThreshold}
                onChange={(e) =>
                  setDraft({ ...draft, autoApproveThreshold: Number(e.target.value) })
                }
                className="mt-2.5 w-full accent-[#1D4ED8]"
              />
              <div className="mt-1 flex justify-between font-mono-tabular text-[10px] text-[#8C8F96]">
                <span>0.50 (Lenient)</span>
                <span>0.85 (Balanced)</span>
                <span>1.00 (Strict)</span>
              </div>
            </div>
          </div>
        </section>

        {/* Provider Credentials */}
        <section className="space-y-4 rounded-xl border border-[#E4E2DC] bg-white p-5 shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
          <div className="flex items-center gap-2 border-b border-[#EFECE4] pb-3">
            <KeyRound className="h-4 w-4 text-[#1D4ED8]" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#141517]">
              Provider Credentials & Endpoints
            </h2>
          </div>

          {/* OpenAI-Compatible API */}
          <div className="space-y-2.5 rounded-lg border border-[#EFECE4] bg-[#FAF9F6] p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#141517]">
              <Cpu className="h-3.5 w-3.5 text-sky-700" />
              OpenAI-Compatible AI API
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block font-mono-tabular text-[10px] font-semibold uppercase text-[#6B7078]">
                  Base URL
                </label>
                <input
                  type="text"
                  value={draft.aiApi.baseUrl}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      aiApi: { ...draft.aiApi, baseUrl: e.target.value },
                    })
                  }
                  placeholder="https://api.openai.com/v1"
                  className="mt-1 w-full rounded-md border border-[#D8D5CC] bg-white px-2.5 py-1.5 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-mono-tabular text-[10px] font-semibold uppercase text-[#6B7078]">
                  API Key {draft.aiApi.apiKey ? `(Saved: ${draft.aiApi.apiKey})` : ''}
                </label>
                <input
                  type="password"
                  value={aiApiKeyInput}
                  onChange={(e) => setAiApiKeyInput(e.target.value)}
                  placeholder="Leave blank to keep current"
                  className="mt-1 w-full rounded-md border border-[#D8D5CC] bg-white px-2.5 py-1.5 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-mono-tabular text-[10px] font-semibold uppercase text-[#6B7078]">
                  Model
                </label>
                <input
                  type="text"
                  value={draft.aiApi.model}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      aiApi: { ...draft.aiApi, model: e.target.value },
                    })
                  }
                  placeholder="gpt-4o-mini"
                  className="mt-1 w-full rounded-md border border-[#D8D5CC] bg-white px-2.5 py-1.5 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Webhook */}
          <div className="space-y-2.5 rounded-lg border border-[#EFECE4] bg-[#FAF9F6] p-3.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-[#141517]">
              <Webhook className="h-3.5 w-3.5 text-indigo-700" />
              Outbound Webhook Adapter
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div>
                <label className="block font-mono-tabular text-[10px] font-semibold uppercase text-[#6B7078]">
                  Endpoint URL
                </label>
                <input
                  type="text"
                  value={draft.webhook.url}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      webhook: { ...draft.webhook, url: e.target.value },
                    })
                  }
                  placeholder="https://hooks.example.com/ocr"
                  className="mt-1 w-full rounded-md border border-[#D8D5CC] bg-white px-2.5 py-1.5 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-mono-tabular text-[10px] font-semibold uppercase text-[#6B7078]">
                  HMAC Secret {draft.webhook.secret ? `(${draft.webhook.secret})` : ''}
                </label>
                <input
                  type="password"
                  value={webhookSecretInput}
                  onChange={(e) => setWebhookSecretInput(e.target.value)}
                  placeholder="Optional signing secret"
                  className="mt-1 w-full rounded-md border border-[#D8D5CC] bg-white px-2.5 py-1.5 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* HubSpot */}
          <div className="space-y-2.5 rounded-lg border border-[#EFECE4] bg-[#FAF9F6] p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#141517]">HubSpot CRM Adapter</span>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-[#5A5E66]">
                <input
                  type="checkbox"
                  checked={draft.hubspot.dryRun}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      hubspot: { ...draft.hubspot, dryRun: e.target.checked },
                    })
                  }
                  className="h-3.5 w-3.5 accent-[#1D4ED8]"
                />
                Force Dry-Run Mode
              </label>
            </div>
            <div>
              <label className="block font-mono-tabular text-[10px] font-semibold uppercase text-[#6B7078]">
                Private App Token {draft.hubspot.apiKey ? `(${draft.hubspot.apiKey})` : ''}
              </label>
              <input
                type="password"
                value={hubspotKeyInput}
                onChange={(e) => setHubspotKeyInput(e.target.value)}
                placeholder="pat-na1-…"
                className="mt-1 w-full rounded-md border border-[#D8D5CC] bg-white px-2.5 py-1.5 font-mono-tabular text-xs focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>
        </section>
      </div>

      {/* Connect Your AI Harness (MCP) */}
      <section className="rounded-xl border border-indigo-200 bg-white p-5 shadow-[0_1px_2px_rgba(20,21,23,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFECE4] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <Terminal className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-[#141517]">
                Connect Your AI Harness (MCP)
              </h2>
              <p className="text-xs text-[#6B7078]">
                Paste this stdio server config into Claude Desktop, Cursor, or Antigravity to run
                zero-API-cost document intelligence.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyMcp()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-900 transition hover:bg-indigo-100"
          >
            {copiedMcp ? (
              <Check className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <Copy className="h-3.5 w-3.5" />
            )}
            {copiedMcp ? 'Copied MCP Config' : 'Copy JSON Config'}
          </button>
        </div>

        <div className="mt-4 grid gap-5 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <div className="mb-1.5 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
              Ready-to-Paste mcpServers Config
            </div>
            <pre className="overflow-x-auto rounded-lg border border-[#1E2024] bg-[#141517] p-4 font-mono-tabular text-[11px] leading-relaxed text-[#E7E5DF]">
              {mcpJson}
            </pre>
          </div>

          <div className="space-y-4">
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-950">
              <div className="font-bold text-indigo-900">MCP Harness-as-OCR</div>
              <p className="mt-1 text-[11px] leading-relaxed text-indigo-900/90">
                When connected to an AI harness like Claude Code, the harness can inspect available
                OCR providers, pull uploaded images directly via{' '}
                <code className="font-mono-tabular font-semibold">ocr_document</code>, perform
                visual OCR with its own vision model, and submit the OCR markdown back to the
                workbench.
              </p>
            </div>

            <div>
              <div className="mb-2 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                5 Lean MCP Tools
              </div>
              <div className="space-y-1.5">
                {MCP_TOOLS.map((t) => (
                  <div
                    key={t.name}
                    className="rounded-lg border border-[#EFECE4] bg-[#FAF9F6] px-3 py-2"
                  >
                    <div className="font-mono-tabular text-xs font-bold text-indigo-800">
                      {t.name}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#5A5E66]">{t.desc}</div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-2 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                3 Read-Only MCP Resources
              </div>
              <div className="space-y-1.5">
                {MCP_RESOURCES.map((r) => (
                  <div
                    key={r.uri}
                    className="rounded-lg border border-[#EFECE4] bg-[#FAF9F6] px-3 py-2"
                  >
                    <div className="font-mono-tabular text-xs font-bold text-emerald-800">
                      {r.uri}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#5A5E66]">{r.desc}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
