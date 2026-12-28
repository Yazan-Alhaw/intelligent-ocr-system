import { useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  Plug,
  RefreshCw,
  ScanText,
  XCircle,
} from 'lucide-react';
import type { PluginHealthEntry, PluginsResponse, SandboxErpRecord } from '../types';
import { formatShortId, formatTimestamp } from '../utils/format';

interface IntegrationsViewProps {
  plugins: PluginsResponse | null;
  erpRecords: SandboxErpRecord[];
  isRefreshing: boolean;
  onRefresh: () => void;
  onOpenDocument: (docId: string) => void;
}

function findHealth(
  entries: PluginHealthEntry[] | undefined,
  id: string,
): PluginHealthEntry | undefined {
  return entries?.find((e) => e.id === id);
}

export function IntegrationsView({
  plugins,
  erpRecords,
  isRefreshing,
  onRefresh,
  onOpenDocument,
}: IntegrationsViewProps) {
  const [expandedRecordId, setExpandedRecordId] = useState<string | null>(null);

  return (
    <div className="animate-fade-in mx-auto max-w-[1440px] space-y-6 p-6 lg:p-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="font-mono-tabular text-[11px] font-semibold uppercase tracking-widest text-[#6B7078]">
            Plugin Registry & Downstream Sync Ledger
          </div>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-[#141517]">
            Integrations & Sandbox ERP Ledger
          </h1>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D2CFC6] bg-white px-3 py-1.5 text-xs font-semibold text-[#141517] shadow-2xs transition hover:bg-[#FAF9F6] disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
          Refresh Registry
        </button>
      </div>

      {/* Integration Adapters */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Plug className="h-4 w-4 text-[#1D4ED8]" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#141517]">
            Registered CRM / ERP / Webhook Adapters
          </h2>
          <span className="rounded-full bg-[#EFECE4] px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-[#5A5E66]">
            {plugins?.integrations.length ?? 0}
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {(plugins?.integrations ?? []).map((adapter) => {
            const healthEntry = findHealth(plugins?.health.integrations, adapter.id);
            const ok = healthEntry?.health.ok ?? true;
            return (
              <div
                key={adapter.id}
                className="flex flex-col justify-between rounded-xl border border-[#E4E2DC] bg-white p-4 shadow-[0_1px_2px_rgba(20,21,23,0.03)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-[#141517]">{adapter.name}</div>
                      <div className="mt-0.5 font-mono-tabular text-[11px] text-[#6B7078]">
                        id: {adapter.id} · {adapter.category.toUpperCase()}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        ok
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      }`}
                    >
                      {ok ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <XCircle className="h-3 w-3" />
                      )}
                      {ok ? 'Healthy' : 'Needs Config'}
                    </span>
                  </div>

                  {healthEntry?.health.details && (
                    <p className="mt-2.5 text-xs text-[#5A5E66]">{healthEntry.health.details}</p>
                  )}
                </div>

                <div className="mt-4 border-t border-[#F0EFEA] pt-3">
                  <div className="font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#8C8F96]">
                    Supported Entities
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {adapter.supportedEntities.map((entity) => (
                      <span
                        key={entity}
                        className="rounded-md border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-0.5 font-mono-tabular text-[11px] font-medium text-[#141517]"
                      >
                        {entity}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* OCR & AI Plugin Health Summary */}
      <section className="grid gap-4 lg:grid-cols-2">
        {/* OCR Providers */}
        <div className="rounded-xl border border-[#E4E2DC] bg-white p-4">
          <div className="flex items-center gap-2 border-b border-[#EFECE4] pb-3">
            <ScanText className="h-4 w-4 text-[#1D4ED8]" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#141517]">
              OCR Providers
            </h3>
            <span className="ml-auto font-mono-tabular text-[11px] text-[#6B7078]">
              {plugins?.ocr.length ?? 0} registered
            </span>
          </div>
          <div className="mt-3 divide-y divide-[#F2F0EA]">
            {(plugins?.ocr ?? []).map((p) => {
              const healthEntry = findHealth(plugins?.health.ocr, p.id);
              const ok = healthEntry?.health.ok ?? true;
              return (
                <div
                  key={p.id}
                  className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#141517]">{p.name}</span>
                      <span className="font-mono-tabular text-[10px] text-[#8C8F96]">
                        v{p.version}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {p.capabilities.map((cap) => (
                        <span
                          key={cap}
                          className="rounded bg-[#F4F2EC] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#5A5E66]"
                        >
                          {cap}
                        </span>
                      ))}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                      ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}
                  >
                    {ok ? 'OK' : 'ERR'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* AI Structuring Providers */}
        <div className="rounded-xl border border-[#E4E2DC] bg-white p-4">
          <div className="flex items-center gap-2 border-b border-[#EFECE4] pb-3">
            <Cpu className="h-4 w-4 text-indigo-700" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#141517]">
              AI Structuring Providers
            </h3>
            <span className="ml-auto font-mono-tabular text-[11px] text-[#6B7078]">
              {plugins?.ai.length ?? 0} registered
            </span>
          </div>
          <div className="mt-3 divide-y divide-[#F2F0EA]">
            {(plugins?.ai ?? []).map((p) => {
              const healthEntry = findHealth(plugins?.health.ai, p.id);
              const ok = healthEntry?.health.ok ?? true;
              return (
                <div
                  key={p.id}
                  className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-[#141517]">{p.name}</span>
                      <span className="rounded bg-[#F4F2EC] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#5A5E66]">
                        {p.mode}
                      </span>
                    </div>
                    {healthEntry?.health.details && (
                      <p className="mt-1 text-[11px] text-[#6B7078]">
                        {healthEntry.health.details}
                      </p>
                    )}
                  </div>
                  <span
                    className={`shrink-0 rounded-full border px-2 py-0.5 font-mono-tabular text-[10px] font-semibold ${
                      ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {ok ? 'Ready' : 'Standby'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Sandbox ERP Records Ledger */}
      <section className="overflow-hidden rounded-xl border border-[#E4E2DC] bg-white shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
        <div className="flex items-center justify-between border-b border-[#E4E2DC] bg-[#FAF9F6] px-4 py-3">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-emerald-700" />
            <h2 className="text-sm font-bold text-[#141517]">Sandbox ERP Records</h2>
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-emerald-900">
              {erpRecords.length}
            </span>
          </div>
          <span className="font-mono-tabular text-[11px] text-[#6B7078]">
            Persisted SQLite ledger · Idempotent upserts
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[#E4E2DC] bg-[#FDFCF9] font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                <th className="w-8 px-3 py-3" />
                <th className="px-4 py-3">External ID</th>
                <th className="px-4 py-3">Entity Type</th>
                <th className="px-4 py-3">Source Document</th>
                <th className="px-4 py-3">Idempotency Key</th>
                <th className="px-4 py-3">Synced At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE4] text-xs">
              {erpRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-[#6B7078]">
                    No ERP records yet. Approve a document in the HITL Workbench and push it to{' '}
                    <span className="font-mono-tabular font-semibold text-[#141517]">mock-erp</span>.
                  </td>
                </tr>
              ) : (
                erpRecords.map((rec) => {
                  const isOpen = expandedRecordId === rec.id;
                  return (
                    <tr
                      key={rec.id}
                      className="align-top transition-colors hover:bg-[#FAF9F6]"
                    >
                      <td colSpan={6} className="p-0">
                        <div className="grid grid-cols-[36px_minmax(150px,1.1fr)_minmax(110px,0.8fr)_minmax(160px,1fr)_minmax(220px,1.5fr)_minmax(150px,0.9fr)] items-center">
                          <button
                            type="button"
                            onClick={() => setExpandedRecordId(isOpen ? null : rec.id)}
                            className="flex h-11 items-center justify-center text-[#6B7078] hover:text-[#141517]"
                            title="Toggle JSON payload"
                          >
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </button>

                          <div className="px-4 py-3 font-mono-tabular font-semibold text-emerald-800">
                            {rec.externalId}
                          </div>

                          <div className="px-4 py-3">
                            <span className="rounded border border-[#E4E2DC] bg-[#FAF9F6] px-2 py-0.5 font-mono-tabular text-[11px] font-semibold text-[#141517]">
                              {rec.entityType}
                            </span>
                          </div>

                          <div className="px-4 py-3">
                            <button
                              type="button"
                              onClick={() => onOpenDocument(rec.documentId)}
                              className="inline-flex items-center gap-1 font-mono-tabular font-semibold text-[#1D4ED8] hover:underline"
                            >
                              {formatShortId(rec.documentId)}
                              <ArrowUpRight className="h-3 w-3" />
                            </button>
                          </div>

                          <div
                            title={rec.idempotencyKey}
                            className="truncate px-4 py-3 font-mono-tabular text-[11px] text-[#5A5E66]"
                          >
                            {rec.idempotencyKey}
                          </div>

                          <div className="px-4 py-3 font-mono-tabular text-[11px] text-[#6B7078]">
                            {formatTimestamp(rec.updatedAt)}
                          </div>
                        </div>

                        {isOpen && (
                          <div className="border-t border-[#EFECE4] bg-[#F7F6F2] px-6 py-4">
                            <div className="mb-1.5 font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]">
                              Mapped ERP Payload
                            </div>
                            <pre className="max-h-72 overflow-auto rounded-lg border border-[#E4E2DC] bg-white p-3.5 font-mono-tabular text-[11px] leading-relaxed text-[#141517]">
                              {JSON.stringify(rec.payload, null, 2)}
                            </pre>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
