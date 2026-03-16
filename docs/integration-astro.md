# Astro Integration Guide

How to add the cf-rag-kit chat widget and admin dashboard to an existing Astro project.

## Prerequisites

- Astro 4+ with the React integration enabled (or you will add it in step 2)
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

## 2. Add the React integration to Astro

All `@cf-rag-kit/ui` components are React components. If your Astro project does not yet have the React integration:

```bash
pnpm astro add react
```

If you also need TailwindCSS:

```bash
pnpm astro add tailwind
```

Both commands update `astro.config.mjs` automatically.

---

## 3. Install peer dependencies

```bash
pnpm add lucide-react @tanstack/react-query
```

| Package | Minimum version |
|---------|----------------|
| `react` | 18 |
| `react-dom` | 18 |
| `lucide-react` | 0.400.0 |
| `@tanstack/react-query` | 5 |

---

## 4. Copy packages into your project

The UI components and API client are plain TypeScript/TSX files — no build step required.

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

## 5. Set the environment variable

In `.env`:

```bash
PUBLIC_API_URL=https://cf-rag-kit-api.<your-subdomain>.workers.dev/api/v1
```

Astro exposes variables prefixed with `PUBLIC_` to the browser via `import.meta.env`.

---

## 6. Update TailwindCSS content paths

Add the copied component directory to your Tailwind config so class names are not purged:

```javascript
// tailwind.config.mjs
export default {
  content: [
    './src/**/*.{astro,html,js,jsx,ts,tsx}',
    './src/components/ai/**/*.{js,ts,jsx,tsx}',   // add this line
  ],
}
```

---

## 7. Add the chat widget

Because `ChatWidget` is a React component, use the `client:load` directive so it hydrates in the browser.

```astro
---
// src/pages/index.astro
import { ChatWidget } from '../components/ai/chat/ChatWidget'

const apiUrl = import.meta.env.PUBLIC_API_URL
---

<html lang="en">
  <body>
    <main>
      <!-- your page content -->
    </main>

    <ChatWidget client:load apiUrl={apiUrl} />
  </body>
</html>
```

To pass a user JWT (for authenticated sessions), read it from a cookie or session in the frontmatter:

```astro
---
import { ChatWidget } from '../components/ai/chat/ChatWidget'
import { getUserToken } from '../lib/auth'

const apiUrl = import.meta.env.PUBLIC_API_URL
const token = await getUserToken(Astro.cookies)
---

<ChatWidget client:load apiUrl={apiUrl} token={token} />
```

### Choosing a hydration directive

| Directive | When to use |
|-----------|-------------|
| `client:load` | Chat widget should be interactive immediately on page load |
| `client:idle` | Load the widget after the page is interactive (saves LCP budget) |
| `client:visible` | Load only when the element scrolls into view |

---

## 8. Add the admin dashboard

Wrap the admin page in your existing auth check. Because `DashboardPage` is a React component, it needs a client directive.

```astro
---
// src/pages/admin/ai.astro
import { DashboardPage } from '../components/ai/admin/dashboard/DashboardPage'
import { requireAdminSession } from '../lib/auth'

const session = await requireAdminSession(Astro)
// requireAdminSession should redirect to /login if the user is not authenticated

const apiUrl = import.meta.env.PUBLIC_API_URL
---

<html lang="en">
  <body>
    <DashboardPage client:load token={session.token} apiUrl={apiUrl} />
  </body>
</html>
```

---

## 9. Use the API client in Astro frontmatter

For server-rendered pages, call the API client directly in the frontmatter. It uses the Fetch API only, so it runs in Astro's SSR environment and on Cloudflare Workers without modification.

```astro
---
// src/pages/dashboard.astro
import { createApiClient } from '../lib/ai-client'

const client = createApiClient({
  baseUrl: import.meta.env.PUBLIC_API_URL,
  token: 'your-jwt',
})

const quota = await client.getQuota()
---

<p>Daily queries remaining: {quota.daily_ai_limit - quota.daily_ai_used}</p>
```

---

## Troubleshooting

**`ReferenceError: document is not defined` during build**
A component is rendering on the server but uses a browser API. Add `client:only="react"` instead of `client:load` to skip server rendering entirely:

```astro
<ChatWidget client:only="react" apiUrl={apiUrl} />
```

**Components show unstyled HTML**
Tailwind's content scan did not pick up the copied files. Verify the glob in `tailwind.config.mjs` matches the directory where you placed the components.

**`Cannot find module '@cf-rag-kit/types'`**
The copied components import from `@cf-rag-kit/types`. Copy `packages/types/` into your project and add a path alias in `tsconfig.json`:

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
Add your Astro origin to the allowed origins in `backend/src/index.ts`. For local development, `http://localhost:4321` (Astro's default port) must be in the CORS allowlist.
