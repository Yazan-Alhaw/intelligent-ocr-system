# Intelligent OCR System MVP — Refined Architecture & Build Plan

## 1. Architectural Vision & Guiding Principles

The **Intelligent OCR System MVP** is a lean, modular document pipeline: **Ingest → Non-Blocking OCR → Hybrid AI Structuring → Human-in-the-Loop (HITL) Review → CRM/ERP Sync**.

1. **Open/Closed & Practical Core:** Keep `WorkflowEngine` and `PluginRegistry` lean and straightforward—plain TypeScript classes and `Map`-backed registries with **Zod** validation at boundaries. No DI frameworks or heavy boilerplate.
2. **Flexible OCR Strategy:** `OCRProvider` is strictly decoupled from core logic so providers can be routed or swapped by document complexity—from lightweight local extractors (`PdfTextOCR`, `TesseractOCR`) to future **Vision Models (VLMs)** or external **Python OCR microservices** (Docling, PaddleOCR for complex tables/Arabic)—with zero core changes.
3. **Hybrid AI Execution:** Supports **MCP Harness Mode** (external AI harness extracts fields directly at zero extra API cost), **AI API Mode** (OpenAI-compatible / Ollama), and **Offline Heuristic Fallback**.
4. **Non-Blocking Execution:** Heavy OCR work runs off the main Node.js event loop via **Node.js `worker_threads`** + a lightweight async queue so Fastify and MCP stay responsive.
5. **Isolated Persistence (`node:sqlite` + WAL):** `JobRepository` sits behind a clean interface, implemented with Node 24's built-in `node:sqlite` in WAL mode with `SQLITE_BUSY` retry handling for safe concurrent access across Fastify, Worker Threads, and MCP.

---

## 2. Technology Stack

| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Runtime & Monorepo** | **Node.js v24 + TypeScript + npm workspaces** | Installed locally (`v24.14.0`, `npm.cmd`); zero extra runtimes or C++ native builds. |
| **Contracts & Validation** | **Zod** | Single source of truth for domain types, API payloads, and MCP tool schemas. |
| **Persistence** | **`node:sqlite` (WAL mode) behind `JobRepository`** | Zero native dependencies on Windows; isolated interface allows swapping to Postgres or in-memory test doubles cleanly. |
| **Async Offloading** | **Node `worker_threads` + lean job queue** | Prevents Tesseract/PDF parsing from blocking Fastify or MCP `stdio`. |
| **OCR Plugins (MVP)** | **`PdfTextOCR`, `TesseractOCR` (WASM), `MockOCR`** | Local out-of-the-box processing; extensible to VLMs or external HTTP/Python OCR services (Docling/PaddleOCR). |
| **MCP Server** | **`@modelcontextprotocol/sdk` (`stdio`)** | 4 focused, low-token tools + 2 lightweight resources. |
| **API & Web UI** | **Fastify + React 19 / Vite / Tailwind** | Lightweight REST API and split-pane HITL review workbench. |

---

## 3. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Clients["Entry Points"]
        UI["Web UI (apps/web)\nQueue • HITL Review • Sandbox ERP • Settings"]
        Harness["External AI Harness\n(Claude Code / T3 Code / Cursor)"]
    end

    subgraph Surfaces["Interface Surfaces"]
        API["REST API (apps/api)\nFastify + Multipart Upload"]
        MCP["Lean MCP Server (packages/mcp-server)\n4 Tools • 2 Resources (stdio)"]
    end

    subgraph Core["Lean Core (packages/core)"]
        Engine["WorkflowEngine\nSimple State Transitions + Zod Validation"]
        Registry["PluginRegistry\nMap-backed OCR / AI / Integration Lookup"]
        Queue["BackgroundJobRunner\nNon-blocking Queue + Worker Thread Bridge"]
        RepoIface["JobRepository Interface"]
        SQLite["SqliteJobRepository\nnode:sqlite (WAL + SQLITE_BUSY Retry)"]
    end

    subgraph Worker["Worker Thread Pool (Off Main Event Loop)"]
        OCRWorker["OCR Worker Thread\nRuns OCRProvider.extract()"]
    end

    subgraph Plugins["Pluggable Adapters (Open/Closed)"]
        OCR["OCRProvider\nMVP: PdfText • Tesseract • Mock\nFuture: VLM • Docling/PaddleOCR HTTP"]
        AI["AIProvider\nOpenAI-Compatible • Heuristic Fallback"]
        Int["IntegrationAdapter\nMockERP • Webhook • HubSpot"]
    end

    UI --> API
    Harness <-->|"MCP (4 Tools)"| MCP
    API --> Engine
    MCP --> Engine
    Engine --> Registry
    Engine --> Queue
    Engine --> RepoIface
    RepoIface -.-> SQLite
    Queue -->|"worker_threads"| OCRWorker
    OCRWorker --> OCR
    Registry --> OCR
    Registry --> AI
    Registry --> Int
```

---

## 4. Document Lifecycle State Machine

```text
uploaded ──► ocr_queued ──► ocr_processing (Worker Thread) ──► ocr_completed
                                                                     │
                   ┌──────────────────────────────┬──────────────────┘
                   ▼ (AI API / Heuristic)         ▼ (MCP Harness submit)
            ai_structuring ──────────────► pending_review (or auto-approved)
                                                  │
                              ┌───────────────────┴───────────────────┐
                              ▼                                       ▼
                           rejected                                approved
                                                                      │
                                                                      ▼
                                                                   syncing ──► synced

* Any error transitions to `failed` with `errorMessage` and supports retry.
```

---

## 5. Lean Core Contracts (Open/Closed Principle)

All schemas live in `packages/core/src/contracts/` using Zod.

### 5.1 `OCRProvider` (Strategy-Ready)
```ts
export type OCRCapability = 'fast-text' | 'image-ocr' | 'complex-layout' | 'vlm' | 'multilingual';

export interface OCRProvider {
  readonly id: string;
  readonly name: string;
  readonly supportedMimeTypes: readonly string[];
  readonly capabilities: readonly OCRCapability[];
  healthCheck(): Promise<HealthStatus>;
  extract(input: OCRDocumentInput, options?: OCROptions): Promise<OCRResult>;
}
```
- **Routing:** `PluginRegistry.resolveOCR(mimeType, { providerId?, preferCapability? })` selects an explicit provider or routes automatically (e.g., digital PDF → `pdf-text`, simple image → `tesseract`, complex tables/Arabic → future `vlm` or `docling-http` plugin without touching core).
- **Canonical Output (`OCRResult`):** `{ providerId, rawText, markdown, pages: [{ pageNumber, text, blocks, confidence }], averageConfidence, durationMs }`.

### 5.2 `AIProvider`
```ts
export interface AIProvider {
  readonly id: string;
  readonly name: string;
  readonly mode: 'api' | 'local-heuristic';
  healthCheck(config?: AIProviderConfig): Promise<HealthStatus>;
  structureDocument(input: StructureInput, config?: AIProviderConfig): Promise<ExtractedDocument>;
}
```
- **Canonical Output (`ExtractedDocument`):** `{ documentType, fields, lineItems, overallConfidence, warnings, extractedBy }`.

### 5.3 `IntegrationAdapter`
```ts
export interface IntegrationAdapter {
  readonly id: string;
  readonly name: string;
  readonly category: 'crm' | 'erp' | 'webhook';
  readonly supportedEntities: readonly string[];
  healthCheck(config?: Record<string, unknown>): Promise<HealthStatus>;
  previewPayload(doc: ExtractedDocument, targetEntity: string): Promise<Record<string, unknown>>;
  pushRecord(doc: ExtractedDocument, targetEntity: string, ctx: SyncContext): Promise<SyncReceipt>;
}
```

### 5.4 `JobRepository` Interface + SQLite WAL Implementation
- **Interface (`packages/core/src/storage/repository.ts`):** Pure domain methods (`createDocument`, `getDocument`, `listDocuments`, `updateDocument`, `appendAuditEvent`, `getAuditEvents`, `getSettings`, `saveSettings`, `upsertSandboxErpRecord`, `listSandboxErpRecords`).
- **`SqliteJobRepository` (`node:sqlite`):**
  - Configures `PRAGMA journal_mode = WAL`, `PRAGMA busy_timeout = 5000`, `PRAGMA synchronous = NORMAL`, `PRAGMA foreign_keys = ON`.
  - Wraps write transactions in `withBusyRetry()` (bounded exponential backoff with jitter on `SQLITE_BUSY` / lock contention) so concurrent Fastify + MCP + Worker writes never fail transiently.
  - Ships with an `InMemoryJobRepository` (or temp SQLite DB) for fast, isolated unit tests.

---

## 6. Non-Blocking Execution (`BackgroundJobRunner` + `worker_threads`)

- Heavy OCR runs inside a dedicated **Node.js Worker Thread** (`packages/ocr/dist/worker/ocr-worker.js`), keeping Fastify HTTP handlers and MCP `stdio` I/O completely responsive.
- `BackgroundJobRunner` is a lean in-process FIFO queue with configurable concurrency (default `1`–`2` workers) and clean shutdown:
  1. `ingest_document` / `POST /api/documents` saves the file and job (`uploaded`).
  2. Triggering OCR marks the job `ocr_queued` and dispatches `{ filePath, mimeType, providerId, options }` to the worker thread, returning immediately.
  3. The worker marks `ocr_processing`, runs the selected `OCRProvider`, and sends back `OCRResult` (or error), which the main runner persists as `ocr_completed` (or `failed`).

---

## 7. Lean MCP Server (`packages/mcp-server`, `stdio`)

Reduced to **4 focused, high-signal tools** to minimize token overhead and keep AI harness workflows crisp:

| Tool | Purpose |
| :--- | :--- |
| **`ingest_document`** | Register a local file path (or base64 file) and optionally enqueue background OCR (`autoOcr: true`, optional `ocrProviderId` / strategy). Returns `{ jobId, status }`. |
| **`extract_fields`** | Unified Hybrid AI tool: **(a)** pass `structuredData` extracted by the AI harness itself (zero API cost) to validate & persist it, **or (b)** omit `structuredData` to run the configured `AIProvider` (`openai-compatible` or `heuristic`). Supports optional `reviewDecision` (`approve` / `reject`) or routes to `pending_review` per threshold. |
| **`push_to_crm`** | Push an approved document to a registered `IntegrationAdapter` (`mock-erp`, `webhook`, `hubspot`) with idempotency key. Supports `dryRun: true` to preview the mapped payload before pushing. |
| **`get_job_status`** | With `jobId`: returns full job status, OCR Markdown/JSON, extracted fields, sync receipt, and audit log. Without `jobId`: lists jobs (with optional `status` filter) plus available OCR/AI/Integration plugins. |

### Lightweight MCP Resources (2)
- `ocr://jobs/{jobId}/markdown` — Clean OCR Markdown for direct LLM reading.
- `ocr://schemas/{documentType}` — Zod-generated JSON Schema (`invoice`, `receipt`, `purchase_order`, `contact`).

---

## 8. REST API & Web UI Workbench

### REST API (`apps/api`, Fastify on `:3001`)
- `GET /api/health` & `GET /api/plugins` — Plugin list & health checks.
- `POST /api/documents` & `POST /api/documents/sample/:name` — Upload file or load built-in sample (returns immediately; optionally enqueues background OCR).
- `GET /api/documents`, `GET /api/documents/:id`, `GET /api/documents/:id/file` — Poll status, inspect job, stream original document.
- `POST /api/documents/:id/ocr` — Enqueue non-blocking OCR on Worker Thread.
- `POST /api/documents/:id/extract` — Run configured `AIProvider` (or submit structured payload).
- `PATCH /api/documents/:id/review` — HITL field edits + approve/reject.
- `POST /api/documents/:id/sync` — Push to CRM/ERP (or preview via `dryRun: true`).
- `GET /api/sandbox-erp/records` — View synced Mock ERP records.
- `GET /api/settings` & `PUT /api/settings` — Configure active OCR/AI/Integration defaults, confidence threshold, and copy ready-to-use `mcp.json`.

### Web UI (`apps/web`, React 19 + Vite + Tailwind on `:5173`)
1. **Document Queue & Upload:** Drag-and-drop upload, 1-click sample buttons, live status polling (shows `ocr_queued` / `ocr_processing` progress and MCP harness updates in real time).
2. **Split-Pane HITL Workbench:** Original file preview + OCR Markdown/JSON tab on the left; editable fields, line items, confidence badges, audit trail, and `Approve` / `Preview & Push` controls on the right.
3. **Integrations & Sandbox ERP Ledger:** Dynamic connector cards + dry-run payload preview + live synced records table.
4. **Settings & MCP Connect:** Hybrid AI mode switcher, threshold slider, provider config, and copyable `mcp.json` snippet.

---

## 9. Monorepo Structure (All Inside `OCR system MVP/`)

```text
OCR system MVP/
├── package.json                  # npm workspaces + root build/dev/test scripts
├── tsconfig.base.json            # Shared strict ESM TypeScript config
├── ARCHITECTURE.md               # This refined blueprint
├── data/                         # Runtime SQLite DB (WAL), uploads, tessdata cache
├── samples/                      # Script-generated Invoice PNG, Receipt PNG, PO PDF
├── packages/
│   ├── core/                     # Zod contracts, lean PluginRegistry, WorkflowEngine, JobRepository + SQLite WAL w/ busy retry, BackgroundJobRunner
│   ├── ocr/                      # PdfTextOCR, TesseractOCR, MockOCR + Worker Thread entrypoint
│   ├── ai/                       # OpenAICompatibleAIProvider, HeuristicRuleAIProvider
│   ├── integrations/             # MockERPAdapter, WebhookAdapter, HubSpotAdapter
│   └── mcp-server/               # Lean 4-tool MCP stdio server + 2 resources
└── apps/
    ├── api/                      # Fastify REST server + worker bootstrap
    └── web/                      # React + Vite + Tailwind HITL Workbench
```

---

## 10. Phased Implementation & Subagent Model Routing Plan

| Phase | Workstream | Assigned Model | Deliverables |
| :--- | :--- | :--- | :--- |
| **Phase 1** | Workspace + Lean Core | **Gemini Neon (Medium)** | Root workspace, `packages/core`: Zod contracts, lean `PluginRegistry` (with OCR capability routing), `JobRepository` interface + `SqliteJobRepository` (`node:sqlite` WAL + `SQLITE_BUSY` retry), `BackgroundJobRunner`, lean `WorkflowEngine`, unit tests. |
| **Phase 2A** | OCR Layer + Worker *(parallel)* | **Gemini Neon (Medium)** | `packages/ocr`: `PdfTextOCRProvider`, `TesseractOCRProvider`, `MockOCRProvider`, Markdown/JSON formatter, `worker_threads` OCR worker runner, tests (verifying non-blocking execution). |
| **Phase 2B** | AI Layer *(parallel)* | **Gemini Hydrogen** | `packages/ai`: `OpenAICompatibleAIProvider`, `HeuristicRuleAIProvider`, Zod validation/repair helper, tests. |
| **Phase 2C** | Integrations *(parallel)* | **Gemini Hydrogen** | `packages/integrations`: `MockERPAdapter`, `WebhookAdapter`, `HubSpotAdapter`, payload mappers + `dryRun`, tests. |
| **Phase 3A** | Lean MCP Server *(parallel)* | **Gemini Neon (Medium)** | `packages/mcp-server`: 4 focused tools (`ingest_document`, `extract_fields`, `push_to_crm`, `get_job_status`) + 2 resources, `stdio` entrypoint, MCP client-server integration tests. |
| **Phase 3B** | REST API *(parallel)* | **Gemini Hydrogen** | `apps/api`: Fastify routes, multipart upload, sample loader, plugin + worker bootstrap, API integration tests. |
| **Phase 3C** | Sample Fixtures *(parallel)* | **Gemini Hydrogen** | `samples/`: Script-generated realistic Invoice PNG, Receipt PNG, and Purchase Order PDF fixtures. |
| **Phase 4** | Web UI Workbench | **Gemini Neon (Medium)** | `apps/web`: Queue with live async status polling, Split-Pane HITL Workbench, Sandbox ERP Ledger, Settings & MCP Connect. |
| **Phase 5** | Integration & E2E QA | **Orchestrator** | Full `npm.cmd run build`, all tests, concurrent SQLite WAL test (API + MCP), non-blocking Worker Thread check, and live E2E pipeline smoke test. |
