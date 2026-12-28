import { CheckCircle2, Eye, Loader2, Send } from 'lucide-react';
import type {
  DocumentJob,
  DryRunSyncResult,
  IntegrationPluginInfo,
} from '../../types';
import { formatTimestamp } from '../../utils/format';

interface IntegrationSyncPanelProps {
  document: DocumentJob;
  integrations: IntegrationPluginInfo[];
  selectedIntegrationId: string;
  selectedEntity: string;
  supportedEntities: string[];
  canSyncLive: boolean;
  busyAction: string | null;
  dryRunPreview: DryRunSyncResult | null;
  onSelectIntegration: (integrationId: string) => void;
  onSelectEntity: (entity: string) => void;
  onDryRun: () => void;
  onPushLive: () => void;
  onDismissDryRun: () => void;
}

export function IntegrationSyncPanel({
  document: doc,
  integrations,
  selectedIntegrationId,
  selectedEntity,
  supportedEntities,
  canSyncLive,
  busyAction,
  dryRunPreview,
  onSelectIntegration,
  onSelectEntity,
  onDryRun,
  onPushLive,
  onDismissDryRun,
}: IntegrationSyncPanelProps) {
  return (
    <div className="rounded-xl border border-[#E4E2DC] bg-white p-4 shadow-[0_1px_2px_rgba(20,21,23,0.03)]">
      <div className="flex items-center justify-between border-b border-[#EFECE4] pb-3">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#141517]">
            CRM / ERP Integration Sync
          </h2>
          <p className="text-[11px] text-[#6B7078]">
            Preview mapped payload (dry run) or push approved records idempotently.
          </p>
        </div>
        {!canSyncLive && (
          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-mono-tabular text-[10px] font-semibold text-amber-800">
            Approve to enable live push
          </span>
        )}
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label
            htmlFor="sync-adapter"
            className="block font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]"
          >
            Integration Adapter
          </label>
          <select
            id="sync-adapter"
            value={selectedIntegrationId}
            onChange={(e) => onSelectIntegration(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#D8D5CC] bg-[#FAF9F6] px-2.5 py-2 text-xs font-semibold text-[#141517] focus:border-[#1D4ED8] focus:outline-none"
          >
            {integrations.map((adapter) => (
              <option key={adapter.id} value={adapter.id}>
                {adapter.name} ({adapter.id})
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="sync-entity"
            className="block font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-[#6B7078]"
          >
            Target Entity
          </label>
          <select
            id="sync-entity"
            value={selectedEntity}
            onChange={(e) => onSelectEntity(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#D8D5CC] bg-[#FAF9F6] px-2.5 py-2 font-mono-tabular text-xs font-semibold text-[#141517] focus:border-[#1D4ED8] focus:outline-none"
          >
            {supportedEntities.map((entity) => (
              <option key={entity} value={entity}>
                {entity}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!doc.extractedDoc || busyAction !== null}
          onClick={onDryRun}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D2CFC6] bg-white px-3 py-1.5 text-xs font-semibold text-[#141517] transition hover:bg-[#FAF9F6] disabled:opacity-40"
        >
          {busyAction === 'dry-run' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Eye className="h-3.5 w-3.5" />
          )}
          Preview Payload (Dry Run)
        </button>

        <button
          type="button"
          disabled={!canSyncLive || busyAction !== null}
          onClick={onPushLive}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#1E40AF] disabled:opacity-40"
        >
          {busyAction === 'push-live' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Send className="h-3.5 w-3.5" />
          )}
          Push to Integration
        </button>
      </div>

      {/* Dry Run Mapped Payload Preview */}
      {dryRunPreview && (
        <div className="mt-4 rounded-lg border border-indigo-200 bg-indigo-50/40 p-3">
          <div className="mb-1.5 flex items-center justify-between font-mono-tabular text-[10px] font-semibold uppercase tracking-wider text-indigo-800">
            <span>
              Dry Run Payload · {dryRunPreview.integrationId} → {dryRunPreview.targetEntity}
            </span>
            <button
              type="button"
              onClick={onDismissDryRun}
              className="text-indigo-600 hover:underline"
            >
              Dismiss
            </button>
          </div>
          <pre className="max-h-56 overflow-auto rounded-md border border-indigo-100 bg-white p-3 font-mono-tabular text-[11px] leading-relaxed text-[#141517]">
            {JSON.stringify(dryRunPreview.payload, null, 2)}
          </pre>
        </div>
      )}

      {/* Sync Receipt */}
      {doc.syncReceipt && (
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-900">
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
              Sync Receipt ({doc.syncReceipt.status})
            </span>
            <span className="font-mono-tabular text-[11px] text-emerald-800">
              {formatTimestamp(doc.syncReceipt.syncedAt)}
            </span>
          </div>
          <div className="mt-2 grid gap-1.5 font-mono-tabular text-[11px] text-emerald-950 sm:grid-cols-2">
            <div>
              <span className="text-emerald-700">External ID: </span>
              <span className="font-bold">{doc.syncReceipt.externalId}</span>
            </div>
            <div>
              <span className="text-emerald-700">Adapter: </span>
              <span>
                {doc.syncReceipt.integrationId} ({doc.syncReceipt.targetEntity})
              </span>
            </div>
            <div className="sm:col-span-2 truncate">
              <span className="text-emerald-700">Idempotency: </span>
              <span>{doc.syncReceipt.idempotencyKey}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
