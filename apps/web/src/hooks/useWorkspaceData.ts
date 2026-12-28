import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import type {
  AppSettings,
  AppSettingsPatch,
  AuditEvent,
  DocumentJob,
  DocumentOcrInspection,
  DocumentType,
  DryRunSyncResult,
  ExtractedField,
  HealthResponse,
  LineItem,
  McpConfig,
  PluginsResponse,
  SampleInfo,
  SandboxErpRecord,
} from '../types';

export interface Toast {
  id: number;
  kind: 'success' | 'error';
  message: string;
}

export function useWorkspaceData() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [apiReachable, setApiReachable] = useState(true);
  const [plugins, setPlugins] = useState<PluginsResponse | null>(null);
  const [samples, setSamples] = useState<SampleInfo[]>([]);
  const [documents, setDocuments] = useState<DocumentJob[]>([]);
  const [erpRecords, setErpRecords] = useState<SandboxErpRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [mcpConfig, setMcpConfig] = useState<McpConfig | null>(null);

  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<DocumentJob | null>(null);
  const [ocrInspection, setOcrInspection] = useState<DocumentOcrInspection | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastIdRef = useRef(1);

  const pushToast = useCallback((kind: 'success' | 'error', message: string) => {
    const id = toastIdRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const fetchSelectedDoc = useCallback(async (docId: string) => {
    try {
      const res = await api.getDocument(docId);
      setSelectedDoc(res.document);
      setOcrInspection(res.ocrInspection ?? null);
      setAuditEvents(res.auditEvents);
    } catch {
      // ignore transient poll errors
    }
  }, []);

  const fetchLiveData = useCallback(
    async (opts?: { includeStatic?: boolean }) => {
      try {
        const tasks: Promise<unknown>[] = [
          api.listDocuments().then(setDocuments),
          api.getHealth().then((h) => {
            setHealth(h);
            setApiReachable(true);
          }),
          api.getSandboxErpRecords().then(setErpRecords),
        ];

        if (opts?.includeStatic) {
          tasks.push(
            api.getPlugins().then(setPlugins),
            api.getSamples().then(setSamples),
            api.getSettings().then((res) => {
              setSettings(res.settings);
              setMcpConfig(res.mcpConfig);
            }),
          );
        }

        if (selectedDocId) {
          tasks.push(fetchSelectedDoc(selectedDocId));
        }

        await Promise.all(tasks);
        setLastSyncedAt(new Date());
      } catch {
        setApiReachable(false);
      }
    },
    [selectedDocId, fetchSelectedDoc],
  );

  // Initial load
  useEffect(() => {
    void fetchLiveData({ includeStatic: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live 2.5s polling
  useEffect(() => {
    const timer = setInterval(() => {
      void fetchLiveData();
    }, 2500);
    return () => clearInterval(timer);
  }, [fetchLiveData]);

  // Fetch document detail whenever selectedDocId changes
  useEffect(() => {
    if (!selectedDocId) {
      setSelectedDoc(null);
      setOcrInspection(null);
      setAuditEvents([]);
      return;
    }
    void fetchSelectedDoc(selectedDocId);
  }, [selectedDocId, fetchSelectedDoc]);

  const handleManualRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await fetchLiveData({ includeStatic: true });
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchLiveData]);

  const handleUpload = useCallback(
    async (input: { file: File; ocrProviderId: string; autoOcr: boolean }) => {
      try {
        const doc = await api.uploadDocument(input);
        pushToast('success', `Uploaded "${doc.filename}"`);
        await fetchLiveData();
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Upload failed');
      }
    },
    [fetchLiveData, pushToast],
  );

  const handleLoadSample = useCallback(
    async (sampleName: string, ocrProviderId: string, autoOcr: boolean) => {
      try {
        const doc = await api.loadSample(sampleName, {
          autoOcr,
          ocrProviderId,
        });
        pushToast(
          'success',
          autoOcr
            ? `Loaded sample "${doc.filename}" & started OCR`
            : `Loaded sample "${doc.filename}"`,
        );
        await fetchLiveData();
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Sample ingest failed');
      }
    },
    [fetchLiveData, pushToast],
  );

  const handleRunOcr = useCallback(
    async (docId: string) => {
      try {
        await api.runOcr(docId);
        pushToast('success', 'OCR job queued');
        await fetchLiveData();
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'OCR failed');
      }
    },
    [fetchLiveData, pushToast],
  );

  const handleRunExtract = useCallback(
    async (docId: string, documentTypeHint?: DocumentType) => {
      try {
        const updated = await api.runExtract(docId, { documentTypeHint });
        pushToast(
          'success',
          `Extracted fields (${updated.extractedDoc?.documentType ?? 'done'})`,
        );
        await fetchLiveData();
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Extraction failed');
      }
    },
    [fetchLiveData, pushToast],
  );

  const handleReview = useCallback(
    async (
      docId: string,
      action: 'save' | 'approve' | 'reject',
      payload: {
        documentType: DocumentType;
        fields: Record<string, ExtractedField>;
        lineItems: LineItem[];
      },
    ) => {
      try {
        await api.reviewDocument(docId, {
          action,
          documentType: payload.documentType,
          fields: payload.fields,
          lineItems: payload.lineItems,
        });
        const label =
          action === 'approve'
            ? 'Document approved'
            : action === 'reject'
              ? 'Document rejected'
              : 'Draft saved';
        pushToast('success', label);
        await fetchLiveData();
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Review update failed');
      }
    },
    [fetchLiveData, pushToast],
  );

  const handleSync = useCallback(
    async (
      docId: string,
      opts: { integrationId: string; targetEntity: string; dryRun: boolean },
    ): Promise<DryRunSyncResult | null> => {
      try {
        const res = await api.syncDocument(docId, opts);
        if (res.dryRun) {
          pushToast('success', `Previewed ${res.integrationId} (${res.targetEntity}) payload`);
          return res;
        }
        pushToast(
          'success',
          `Synced to ${res.receipt.integrationId} → ${res.receipt.externalId}`,
        );
        await fetchLiveData();
        return null;
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Sync failed');
        return null;
      }
    },
    [fetchLiveData, pushToast],
  );

  const handleSaveSettings = useCallback(
    async (patch: AppSettingsPatch) => {
      try {
        const updated = await api.updateSettings(patch);
        setSettings(updated);
        pushToast('success', 'Settings saved');
        await fetchLiveData({ includeStatic: true });
      } catch (err) {
        pushToast('error', err instanceof Error ? err.message : 'Failed to save settings');
      }
    },
    [fetchLiveData, pushToast],
  );

  const pendingReviewCount = useMemo(
    () => documents.filter((d) => d.status === 'pending_review').length,
    [documents],
  );

  return {
    health,
    apiReachable,
    plugins,
    samples,
    documents,
    erpRecords,
    settings,
    mcpConfig,
    selectedDocId,
    setSelectedDocId,
    selectedDoc,
    ocrInspection,
    auditEvents,
    lastSyncedAt,
    isRefreshing,
    toasts,
    dismissToast,
    pendingReviewCount,
    handleManualRefresh,
    handleUpload,
    handleLoadSample,
    handleRunOcr,
    handleRunExtract,
    handleReview,
    handleSync,
    handleSaveSettings,
  };
}
