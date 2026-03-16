# Next.js Integration Guide

How to add the cf-rag-kit chat widget and admin dashboard to an existing Next.js 15 project without adopting the full monorepo.

## Prerequisites

- Next.js 13+ (App Router recommended)
- TailwindCSS already configured
- A deployed cf-rag-kit backend (see step 1)

---

## 1. Deploy the backend

From the `backend/` directory:

```bash
wrangler d1 create cf-rag-kit-db
wrangler vectorize create cf-rag-kit-index --dimensions=1024 --metric=cosine
wrangler kv namespace create CACHE
```

Update `backend/wrangler.toml` with the resource IDs printed by each command above, then:

```bash
wrangler secret put JWT_SECRET
wrangler deploy
```

Note the deployed URL — it looks like `https://cf-rag-kit-api.<your-subdomain>.workers.dev`.

---

## 2. Copy packages into your project

The UI components and API client are plain TypeScript/TSX files with no build step.

```bash
# Run from the cf-rag-kit root
cp -r packages/ui/       <your-project>/src/components/ai/
cp -r packages/api-client/src/  <your-project>/src/lib/ai-client/
```

Your project layout after copying:

```
src/
├── components/
│   └── ai/              # All 24 UI components (chat, admin, traces)
└── lib/
    └── ai-client/       # Fetch-based API client
```

---

## 3. Install peer dependencies

```bash
pnpm add lucide-react @tanstack/react-query
```

The UI package's full peer dependency list:

| Package | Minimum version |
|---------|----------------|
| `react` | 18 |
| `react-dom` | 18 |
| `lucide-react` | 0.400.0 |
| `@tanstack/react-query` | 5 |

---

## 4. Set the environment variable

In your project's `.env.local`:

```bash
NEXT_PUBLIC_API_URL=https://cf-rag-kit-api.<your-subdomain>.workers.dev/api/v1
```

---

## 5. Update TailwindCSS content paths

The copied components use Tailwind classes. Add the new directory to your `tailwind.config.ts` so Tailwind includes those classes in the build:

```typescript
// tailwind.config.ts
const config = {
  content: [
    './src/**/*.{js,ts,jsx,tsx}',
    './src/components/ai/**/*.{js,ts,jsx,tsx}',   // add this line
  ],
}
export default config
```

---

## 6. Add the chat widget

The `ChatWidget` component is a floating button that expands into a full chat panel. It requires `'use client'` — render it from a Client Component or a layout.

```tsx
// src/components/AIChatWidget.tsx
'use client'

import { ChatWidget } from '@/components/ai/chat/ChatWidget'

interface Props {
  userToken?: string   // pass the user's JWT for authenticated sessions
}

export function AIChatWidget({ userToken }: Props) {
  return (
    <ChatWidget
      apiUrl={process.env.NEXT_PUBLIC_API_URL!}
      token={userToken}
    />
  )
}
```

Mount it in your root layout so it appears on every page:

```tsx
// src/app/layout.tsx
import { AIChatWidget } from '@/components/AIChatWidget'

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <AIChatWidget />
      </body>
    </html>
  )
}
```

### ChatWidget props

| Prop | Type | Required | Description |
|------|------|----------|-------------|
| `apiUrl` | `string` | Yes | Base API URL including `/api/v1` |
| `token` | `string` | No | Bearer token for authenticated requests |

---

## 7. Add the admin dashboard (behind auth)

The admin dashboard shows query logs, pipeline traces, and quota metrics. Protect this route with your existing auth middleware before rendering it.

```tsx
// src/app/admin/ai/page.tsx
import { redirect } from 'next/navigation'
import { getAdminSession } from '@/lib/auth'
import { DashboardPage } from '@/components/ai/admin/dashboard/DashboardPage'

export default async function AdminAIPage() {
  const session = await getAdminSession()
  if (!session) redirect('/login')

  return <DashboardPage token={session.token} />
}
```

To show the detailed trace for a specific query log:

```tsx
// src/app/admin/ai/logs/[id]/page.tsx
import { PipelineTimeline } from '@/components/ai/pipeline-timeline'

export default function LogDetailPage({ params }: { params: { id: string } }) {
  return (
    <PipelineTimeline
      logId={params.id}
      apiUrl={process.env.NEXT_PUBLIC_API_URL!}
      token={adminToken}
    />
  )
}
```

---

## 8. Use the API client directly

For server-side data fetching or custom UI, use the API client from `src/lib/ai-client/`:

```typescript
// src/app/some-page/page.tsx (server component)
import { createApiClient } from '@/lib/ai-client'

const client = createApiClient({
  baseUrl: process.env.NEXT_PUBLIC_API_URL!,
  token: 'your-jwt',
})

const quota = await client.getQuota()
```

The client uses the Fetch API only — it works in Next.js server components, Edge Runtime, and API routes.

---

## Troubleshooting

**Components show unstyled HTML**
Tailwind's content scan did not pick up the copied files. Double-check the glob pattern in `tailwind.config.ts` matches the directory where you placed the components.

**`Cannot find module '@cf-rag-kit/types'`**
The copied components import from `@cf-rag-kit/types`. Either copy `packages/types/` into your project and update the import paths, or add a path alias in `tsconfig.json`:

```json
{
  "compilerOptions": {
    "paths": {
      "@cf-rag-kit/types": ["./src/lib/ai-types/index.ts"]
    }
  }
}
```

**CORS errors in the browser**
Add your Next.js origin to the allowed origins in `backend/src/index.ts`. For local development, `http://localhost:3000` must be in the CORS allowlist.
