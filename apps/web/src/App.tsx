import { useCallback, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { Sidebar } from './components/Sidebar';
import { useWorkspaceData } from './hooks/useWorkspaceData';
import type { ActiveView } from './types';
import { IntegrationsView } from './views/IntegrationsView';
import { QueueView } from './views/QueueView';
import { SettingsView } from './views/SettingsView';
import { WorkbenchView } from './views/WorkbenchView';

export function App() {
  const [activeView, setActiveView] = useState<ActiveView>('queue');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const {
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
  } = useWorkspaceData();

  const handleOpenWorkbench = useCallback(
    (docId: string) => {
      setSelectedDocId(docId);
      setActiveView('workbench');
    },
    [setSelectedDocId],
  );

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F6F5F0] text-[#141517]">
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        health={health}
        apiReachable={apiReachable}
        counts={{
          queue: documents.length,
          pendingReview: pendingReviewCount,
          erpRecords: erpRecords.length,
        }}
        hasSelectedDoc={Boolean(selectedDocId)}
      />

      <main className="relative min-w-0 flex-1 overflow-y-auto">
        {activeView === 'queue' && (
          <QueueView
            documents={documents}
            samples={samples}
            ocrPlugins={plugins?.ocr ?? []}
            lastSyncedAt={lastSyncedAt}
            isRefreshing={isRefreshing}
            onRefresh={() => void handleManualRefresh()}
            onUpload={handleUpload}
            onLoadSample={handleLoadSample}
            onOpenWorkbench={handleOpenWorkbench}
            onRunOcr={handleRunOcr}
            onRunExtract={(id) => handleRunExtract(id)}
          />
        )}

        {activeView === 'workbench' && (
          <WorkbenchView
            document={selectedDoc}
            ocrInspection={ocrInspection}
            auditEvents={auditEvents}
            integrations={plugins?.integrations ?? []}
            defaultIntegrationId={settings?.defaultIntegrationId ?? 'mock-erp'}
            onBack={() => setActiveView('queue')}
            onRunOcr={handleRunOcr}
            onRunExtract={handleRunExtract}
            onReview={handleReview}
            onSync={handleSync}
          />
        )}

        {activeView === 'integrations' && (
          <IntegrationsView
            plugins={plugins}
            erpRecords={erpRecords}
            isRefreshing={isRefreshing}
            onRefresh={() => void handleManualRefresh()}
            onOpenDocument={handleOpenWorkbench}
          />
        )}

        {activeView === 'settings' && (
          <SettingsView
            settings={settings}
            mcpConfig={mcpConfig}
            plugins={plugins}
            onSaveSettings={handleSaveSettings}
          />
        )}

        {/* Toast Stack */}
        {toasts.length > 0 && (
          <div className="pointer-events-none fixed right-5 bottom-5 z-50 flex flex-col gap-2">
            {toasts.map((toast) => (
              <div
                key={toast.id}
                className={`pointer-events-auto flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs font-semibold shadow-lg transition ${
                  toast.kind === 'success'
                    ? 'border-emerald-200 bg-white text-[#141517]'
                    : 'border-rose-300 bg-rose-50 text-rose-900'
                }`}
              >
                {toast.kind === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                )}
                <span>{toast.message}</span>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  className="ml-1 text-[#8C8F96] hover:text-[#141517]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
