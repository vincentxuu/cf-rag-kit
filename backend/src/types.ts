// Stub — full implementation in Task 6
// Cloudflare Workers bindings
export type Env = {
  DB: D1Database
  CACHE: KVNamespace
  VECTORIZE: VectorizeIndex
  AI: Ai
  JWT_SECRET: string
  JWT_ISSUER?: string
  AI_GATEWAY_SLUG?: string
  ENVIRONMENT: string
}
