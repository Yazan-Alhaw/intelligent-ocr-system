# Intelligent OCR System

A modular, local-first document processing & AI extraction pipeline built with **TypeScript**, **Node.js 24**, **Fastify**, **React 19**, **SQLite (WAL)**, and the **Model Context Protocol (MCP)**.

**Pipeline:** `Ingest → Non-Blocking OCR → Hybrid AI Structuring → Human-in-the-Loop (HITL) Review → CRM/ERP Sync`

```mermaid
flowchart LR
  Upload["Upload / Sample / MCP Ingest"] --> Core["@ocr-mvp/core\nWorkflowEngine + SQLite WAL"]
  Core --> OCR["@ocr-mvp/ocr\nWorker Threads (PDF, VLM, Tesseract)\n+ MCP Harness-as-OCR"]
  OCR --> AI["@ocr-mvp/ai\nMCP Harness / OpenAI-Compatible\n/ Heuristic Fallback"]
  AI --> HITL["@ocr-mvp/web\nReact 19 HITL Workbench"]
  HITL --> Sync["@ocr-mvp/integrations\nMock ERP / Webhook / HubSpot"]
```

## Engineering Highlights

- **SOLID Pluggable Architecture:** Clean monorepo DAG (`core`, `ocr`, `ai`, `integrations`, `mcp-server`, `api`, `web`) with segregated repository interfaces, typed domain errors, shared browser-safe types (`@ocr-mvp/core/types`), and Open/Closed plugin registries validated with Zod.
- **Non-Blocking Worker Thread & Vision OCR:** Built-in OCR providers—`pdf-text` (digital PDFs), `vlm-ocr` (Vision LLM API), `tesseract`, `mock-ocr`, and **MCP Harness-as-OCR** (`mcp-harness` with automatic text-PDF vs scanned-PDF detection)—execute in dedicated Node.js `worker_threads` (`packages/ocr/dist/worker/ocr-worker.js`) via `BackgroundJobRunner` or via your connected MCP harness, keeping the Fastify API and MCP `stdio` server responsive.
- **Shared SQLite WAL Persistence:** Uses Node.js built-in `node:sqlite` in WAL mode (`PRAGMA journal_mode = WAL`, `busy_timeout = 5000`) with `SQLITE_BUSY` retry handling so the REST API, Worker Threads, and MCP server safely share state.
- **Hybrid AI Structuring:** Supports **MCP Harness Mode** (external AI client extracts structured fields directly at zero extra API cost), **AI API Mode** (`openai-compatible`), and **Offline Heuristic Fallback** (`heuristic`).
- **Lean 5-Tool MCP Server:** Exposes 5 focused tools and 3 resources over `stdio` for low-token integration with MCP clients (such as Claude Code / Cursor), including **MCP Harness-as-OCR**.
- **Security Hardening & Automated Testing:** Path traversal protection, extension/MIME allowlists, `CSP: sandbox` + `nosniff` on file streaming, secret redaction, **73 automated unit & integration tests** across 6 suites, and GitHub Actions CI.
- **HITL Web Workbench:** React 19 + Vite + Tailwind UI with live status polling, split-pane document/Markdown review, editable fields/line items, Sandbox ERP ledger, and MCP config generator.

---

## Prerequisites

- **Node.js 24+** (uses built-in `node:sqlite`; pure Node.js/TypeScript monorepo with npm workspaces).
- **Zero local ML models required by default:** Runs out of the box with `PdfTextOCR`, `TesseractOCR` (WASM), `MockOCR`, and the offline `heuristic` AI provider.

---

## Quickstart

> **Windows PowerShell note:** Use `npm.cmd` instead of `npm` if PowerShell blocks `npm.ps1` execution policies.

```powershell
# 1. Install dependencies
npm.cmd install

# 2. Build all workspace packages
npm.cmd run build

# 3. Run all workspace test suites
npm.cmd run test

# 4. (Optional) Regenerate sample fixtures (Invoice PNG, Receipt PNG, Purchase Order PDF)
node samples/generate-samples.mjs
```

### Running the Services

Start the REST API and Web UI in separate terminals:

```powershell
# Terminal 1: Fastify REST API (default http://127.0.0.1:3001)
npm.cmd run dev:api

# Terminal 2: React + Vite Web Workbench (default http://localhost:5173, proxies /api to :3001)
npm.cmd run dev:web
```

To run the MCP `stdio` server directly:

```powershell
npm.cmd run start:mcp
```

---

## Workspace Layout

| Path | Package / Role |
| :--- | :--- |
| `packages/core` | `@ocr-mvp/core` — Zod domain contracts, `PluginRegistry`, `WorkflowEngine`, `BackgroundJobRunner`, `JobRepository` + `SqliteJobRepository` (`node:sqlite` WAL). |
| `packages/ocr` | `@ocr-mvp/ocr` — `PdfTextOCR` (digital PDFs), `VlmOCR` (`vlm-ocr` Vision LLM API), `TesseractOCR`, `MockOCR`, smart text-PDF vs scanned-PDF detection, Markdown/JSON formatter, and Worker Thread executor (`ocr-worker.js`). |
| `packages/ai` | `@ocr-mvp/ai` — `OpenAICompatibleAIProvider`, `HeuristicRuleAIProvider`, and Zod validation/repair helpers. |
| `packages/integrations` | `@ocr-mvp/integrations` — `MockERPAdapter`, `WebhookAdapter`, `HubSpotAdapter`, payload mappers, and `dryRun` previews. |
| `packages/mcp-server` | `@ocr-mvp/mcp-server` — Lean 5-tool MCP `stdio` server (`bin.js`) + 3 resources (including `mcp-harness` visual OCR). |
| `apps/api` | `@ocr-mvp/api` — Fastify REST API (`127.0.0.1:3001`), multipart uploads, sample loader, and settings/MCP config endpoint. |
| `apps/web` | `@ocr-mvp/web` — React 19 + Vite + Tailwind HITL Review Workbench (`localhost:5173`). |
| `samples` | Script-generated sample fixtures (`generate-samples.mjs`) for quick testing. |

---

## MCP Server (`@ocr-mvp/mcp-server`)

### Tools (5)

| Tool | Description |
| :--- | :--- |
| `ingest_document` | Register a local `filePath` or `base64Content` and optionally enqueue background OCR (`autoOcr: true` by default; set `waitForOcr: true` to await completion). |
| `ocr_document` | Fetch an uploaded document's image/file for visual inspection by an MCP harness or submit harness-generated OCR markdown (`providerId: "mcp-harness"`) back to the workbench. |
| `extract_fields` | Persist `structuredData` extracted by the MCP harness (zero API cost) or invoke a configured `AIProvider` (`heuristic` / `openai-compatible`), with optional `autoApprove` or `reviewDecision`. |
| `push_to_crm` | Push an approved document to an `IntegrationAdapter` (`mock-erp`, `webhook`, `hubspot`), or pass `dryRun: true` to preview the mapped payload. |
| `get_job_status` | Inspect a single job (`jobId`) including OCR Markdown, extracted fields, sync receipt, and audit log—or omit `jobId` to list jobs and registered plugins. |

### Resources (3)

- `ocr://jobs/{jobId}/markdown` — Clean OCR Markdown output for a processed job.
- `ocr://jobs/{jobId}/file` — Raw uploaded document file (image or PDF) for direct visual inspection.
- `ocr://schemas/{documentType}` — JSON Schema for `ExtractedDocument` (`invoice`, `receipt`, `purchase_order`, `contact`).

### Claude Code / MCP Harness-as-OCR Flow

1. Upload a scanned PDF or image in the Web UI (or via `ingest_document` with `autoOcr: false`).
2. Your connected MCP harness (e.g., Claude Code) calls `get_job_status` to find pending jobs or inspect available OCR providers.
3. The harness calls `ocr_document` (or reads `ocr://jobs/{jobId}/file`) to pull the uploaded image, performs visual OCR using its own vision model, and submits the resulting Markdown back via `ocr_document` (`ocrProviderId: "mcp-harness"`).
4. The harness reads `ocr://schemas/{documentType}`, calls `extract_fields` with `structuredData`, and optionally calls `push_to_crm` after HITL approval.

### Example `mcp.json`

Build the project first (`npm.cmd run build`), then point your MCP client to `packages/mcp-server/dist/bin.js` with `OCR_DB_PATH` matching the API's SQLite database (you can also copy a pre-populated snippet from `GET /api/settings` or the Web UI **Settings** tab):

```json
{
  "mcpServers": {
    "intelligent-ocr": {
      "command": "node",
      "args": [
        "/absolute/path/to/repo/packages/mcp-server/dist/bin.js"
      ],
      "env": {
        "OCR_DB_PATH": "/absolute/path/to/repo/data/ocr-mvp.sqlite"
      }
    }
  }
}
```

---

## Environment Variables

| Variable | Default | Used By | Description |
| :--- | :--- | :--- | :--- |
| `PORT` | `3001` | `apps/api` | HTTP port for the Fastify API server. |
| `HOST` | `127.0.0.1` | `apps/api` | Bind host for the Fastify API server. |
| `OCR_DB_PATH` | `data/ocr-mvp.sqlite` | `apps/api`, `packages/mcp-server` | Path to the shared SQLite WAL database file. |
| `OCR_UPLOADS_DIR` | `data/uploads` | `apps/api`, `packages/mcp-server` | Directory for ingested document uploads. |
| `OCR_SAMPLES_DIR` | `samples` | `apps/api` | Directory containing sample fixtures loaded via `/api/documents/sample/:name`. |
| `OCR_MCP_ALLOWED_DIRS` | *(unset)* | `packages/mcp-server` | Optional directory allowlist configuration for MCP file ingestion (when configured). |
| `VITE_API_TARGET` | `http://127.0.0.1:3001` | `apps/web` | Backend API base URL target (Vite dev server currently proxies `/api` to `http://127.0.0.1:3001`). |
