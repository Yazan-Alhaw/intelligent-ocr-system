import type {
  AppSettings,
  AppSettingsPatch,
  DocumentDetailResponse,
  DocumentJob,
  DocumentStatus,
  DocumentType,
  HealthResponse,
  OCRCapability,
  PluginsResponse,
  ReviewDocumentInput,
  SampleInfo,
  SandboxErpRecord,
  SettingsResponse,
  SyncResult,
} from '../types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const text = await response.text();
  let data: unknown = null;

  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!response.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${response.status}`;
    throw new ApiError(response.status, message);
  }

  return data as T;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return requestJson<HealthResponse>('/api/health');
  },

  getPlugins(): Promise<PluginsResponse> {
    return requestJson<PluginsResponse>('/api/plugins');
  },

  async getSamples(): Promise<SampleInfo[]> {
    const res = await requestJson<{ samples: SampleInfo[] }>('/api/samples');
    return res.samples;
  },

  async listDocuments(params?: {
    status?: DocumentStatus;
    limit?: number;
  }): Promise<DocumentJob[]> {
    const search = new URLSearchParams();
    if (params?.status) search.set('status', params.status);
    if (params?.limit) search.set('limit', String(params.limit));
    const qs = search.toString();
    const res = await requestJson<{ documents: DocumentJob[] }>(
      `/api/documents${qs ? `?${qs}` : ''}`,
    );
    return res.documents;
  },

  getDocument(id: string): Promise<DocumentDetailResponse> {
    return requestJson<DocumentDetailResponse>(
      `/api/documents/${encodeURIComponent(id)}`,
    );
  },

  getDocumentFileUrl(id: string): string {
    return `/api/documents/${encodeURIComponent(id)}/file`;
  },

  async uploadDocument(input: {
    file: File;
    autoOcr?: boolean;
    ocrProviderId?: string;
    preferCapability?: OCRCapability;
  }): Promise<DocumentJob> {
    const form = new FormData();
    form.append('file', input.file, input.file.name);
    if (input.autoOcr !== undefined) {
      form.append('autoOcr', String(input.autoOcr));
    }
    if (input.ocrProviderId && input.ocrProviderId !== 'auto') {
      form.append('ocrProviderId', input.ocrProviderId);
    }
    if (input.preferCapability) {
      form.append('preferCapability', input.preferCapability);
    }

    const res = await requestJson<{ document: DocumentJob }>('/api/documents', {
      method: 'POST',
      body: form,
    });
    return res.document;
  },

  async loadSample(
    name: string,
    opts?: {
      autoOcr?: boolean;
      ocrProviderId?: string;
      preferCapability?: OCRCapability;
    },
  ): Promise<DocumentJob> {
    const payload: Record<string, unknown> = {};
    if (opts?.autoOcr !== undefined) payload.autoOcr = opts.autoOcr;
    if (opts?.ocrProviderId && opts.ocrProviderId !== 'auto') {
      payload.ocrProviderId = opts.ocrProviderId;
    }
    if (opts?.preferCapability) payload.preferCapability = opts.preferCapability;

    const res = await requestJson<{ document: DocumentJob }>(
      `/api/documents/sample/${encodeURIComponent(name)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    return res.document;
  },

  async runOcr(
    id: string,
    opts?: {
      providerId?: string;
      preferCapability?: OCRCapability;
    },
  ): Promise<DocumentJob> {
    const payload: Record<string, unknown> = {};
    if (opts?.providerId && opts.providerId !== 'auto') {
      payload.providerId = opts.providerId;
    }
    if (opts?.preferCapability) payload.preferCapability = opts.preferCapability;

    const res = await requestJson<{ document: DocumentJob }>(
      `/api/documents/${encodeURIComponent(id)}/ocr`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    );
    return res.document;
  },

  async runExtract(
    id: string,
    opts?: {
      providerId?: string;
      documentTypeHint?: DocumentType;
      autoApprove?: boolean;
      reviewDecision?: 'approve' | 'reject';
    },
  ): Promise<DocumentJob> {
    const res = await requestJson<{ document: DocumentJob }>(
      `/api/documents/${encodeURIComponent(id)}/extract`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts ?? {}),
      },
    );
    return res.document;
  },

  async reviewDocument(id: string, input: ReviewDocumentInput): Promise<DocumentJob> {
    const res = await requestJson<{ document: DocumentJob }>(
      `/api/documents/${encodeURIComponent(id)}/review`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      },
    );
    return res.document;
  },

  syncDocument(
    id: string,
    input: {
      integrationId?: string;
      targetEntity: string;
      dryRun?: boolean;
    },
  ): Promise<SyncResult> {
    return requestJson<SyncResult>(`/api/documents/${encodeURIComponent(id)}/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  },

  async getSandboxErpRecords(): Promise<SandboxErpRecord[]> {
    const res = await requestJson<{ records: SandboxErpRecord[] }>(
      '/api/sandbox-erp/records',
    );
    return res.records;
  },

  getSettings(): Promise<SettingsResponse> {
    return requestJson<SettingsResponse>('/api/settings');
  },

  async updateSettings(patch: AppSettingsPatch): Promise<AppSettings> {
    const res = await requestJson<{ settings: AppSettings }>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return res.settings;
  },
};
