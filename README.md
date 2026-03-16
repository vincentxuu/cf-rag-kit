# cf-rag-kit

> A production-grade RAG (Retrieval-Augmented Generation) kit built on Cloudflare Workers + Hono + D1 + Vectorize.

## What is this?

`cf-rag-kit` is a reusable template for building AI-powered Q&A systems on Cloudflare infrastructure. It ships a 14-step configurable RAG pipeline, an admin dashboard with live pipeline traces, an SSE streaming chat widget, and a quota tier system — all deployable to Cloudflare Workers with zero infrastructure to manage. You can use it as a full project template, deploy only the backend and call it from any frontend, or copy the UI components into an existing React, Next.js, or Astro project.

## Three Usage Modes

| Mode | When to use |
|------|------------|
| **Full template** | Fork and use as the foundation for a new project |
| **Backend only** | Deploy `backend/` as a standalone Worker; call its API from any frontend |
| **UI components only** | Copy `packages/ui/` into an existing React / Next.js / Astro project |

## Features

- 14-step configurable RAG pipeline: semantic cache, HyDE, multi-query, hybrid search, reranking, LLM judge, self-reflection, and more
- Admin dashboard with live pipeline traces for every query
- SSE streaming chat widget with session history
- Quota tier system (free / starter / pro / enterprise) with admin override
- Fetch-based API client with no Node.js-specific APIs (Edge Runtime compatible)
- Works out of the box with Next.js 15 and Astro

## Prerequisites

- Cloudflare account with Workers, D1, Vectorize, and Workers AI enabled
- Node.js 18+ and pnpm
- `wrangler` CLI installed and authenticated

```bash
npm install -g wrangler
wrangler login
```

## Quick Start

```bash
# 1. Fork or clone this repo
git clone https://github.com/<you>/cf-rag-kit my-project
cd my-project
pnpm install

# 2. Create Cloudflare resources (run once)
wrangler d1 create cf-rag-kit-db
wrangler vectorize create cf-rag-kit-index --dimensions=1024 --metric=cosine
wrangler kv namespace create CACHE

# 3. Update backend/wrangler.toml with the resource IDs printed above

# 4. Set the JWT secret
cd backend
wrangler secret put JWT_SECRET
cd ..

# 5. Run migrations and seed demo data
pnpm seed

# 6. Start all dev servers
pnpm dev
```

Open:

- `http://localhost:3000/demo` — chat with the demo (ask Cloudflare-related questions)
- `http://localhost:3000/admin/ai` — admin dashboard with live pipeline traces
- `http://localhost:8787/api/v1/docs` — Scalar API reference UI

## Architecture

```
cf-rag-kit/
├── apps/
│   └── demo/                    # Next.js 15 demo app
├── backend/                     # Hono Worker (deployable standalone)
│   └── src/
│       ├── routes/              # API route handlers
│       ├── services/
│       │   └── pipeline/
│       │       └── steps/       # 14 pipeline step implementations
│       └── repositories/        # D1 data access layer
├── packages/
│   ├── ui/                      # React components (copy-and-own)
│   ├── api-client/              # Fetch-based API client
│   ├── types/                   # Shared TypeScript types
│   └── schemas/                 # Zod validation schemas
└── seed/                        # Demo data and setup script
```

## Pipeline

The 14 pipeline steps are organized across five phases. Each step is configurable and can be toggled independently via the admin dashboard.

| Phase | Steps |
|-------|-------|
| **pre-retrieval** | semantic-cache, tool-selection, text-to-sql, hyde, multi-query, filter-build |
| **retrieval** | embedding, hybrid-search (BM25 + vector via Vectorize) |
| **post-retrieval** | cross-encoder, mmr, source-assembly |
| **generation** | llm-generation (SSE streaming via Workers AI) |
| **evaluation** | judge, self-reflection |

## UI Components

The `packages/ui/` package ships 24 React components organized by feature area:

- **Chat**: `ChatWidget`, `MessageList`, `MessageInput`, `QuotaIndicator`
- **Admin dashboard**: `DashboardPage`, `MetricsPage`, `KPICard`, `MetricsCharts`, `MiniBarChart`
- **Pipeline traces**: `PipelineTimeline`, and 13 per-step trace visualizers (cache, hyde, retrieval, reranker, mmr-selection, generation, judge, and more)
- **Config**: `PipelineConfigEditor`
- **Prompts**: `PromptManager`

All components are plain `.tsx` files with no build step — copy them into your project and own them.

## Configuration

Edit `backend/wrangler.toml` to set variables:

```toml
[vars]
ENVIRONMENT = "production"
JWT_ISSUER = "your-app-name"
# AI_GATEWAY_SLUG = "your-gateway"   # optional: route AI traffic through Cloudflare AI Gateway
```

Set secrets via the CLI (never commit these to `wrangler.toml`):

```bash
wrangler secret put JWT_SECRET
```

## Integration Guides

- [Next.js Integration](docs/integration-nextjs.md)
- [Astro Integration](docs/integration-astro.md)

## Quota Tiers

Quota is calculated automatically from user activity. Admins can override any user's tier via the dashboard.

| Tier | Score | Daily Queries | Daily Tokens |
|------|-------|---------------|--------------|
| free | 0 | 2 | 5,000 |
| starter | 20 | 6 | 15,000 |
| pro | 70 | 12 | 30,000 |
| enterprise | 100 | 24 | 60,000 |

## License

MIT
