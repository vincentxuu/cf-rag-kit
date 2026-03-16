import { readFileSync } from 'fs'
import { execSync } from 'child_process'

interface SeedDocument {
  id: string
  title: string
  content: string
  category: string
  tags: string[]
  popularity_score: number
  url: string
}

const docs: SeedDocument[] = JSON.parse(
  readFileSync(new URL('./demo-documents.json', import.meta.url).pathname, 'utf-8')
)

async function seed() {
  console.log('🌱 Seeding cf-rag-kit demo...\n')

  // Phase 1: Run D1 migrations
  console.log('📦 Running D1 migrations...')
  execSync('cd backend && pnpm db:migrate', { stdio: 'inherit' })
  console.log('✅ Migrations applied\n')

  // Phase 2: Insert seed documents into D1
  console.log(`📄 Inserting ${docs.length} documents into D1...`)
  for (const doc of docs) {
    const sql = `INSERT OR IGNORE INTO ai_documents (id, type, source_id, text, metadata, created_at, updated_at) VALUES ('${doc.id}', 'article', '${doc.id}', '${doc.content.replace(/'/g, "''")}', '${JSON.stringify({ title: doc.title, category: doc.category, tags: doc.tags, popularity_score: doc.popularity_score, url: doc.url }).replace(/'/g, "''")}', datetime('now'), datetime('now'))`
    execSync(
      `cd backend && npx wrangler d1 execute cf-rag-kit-db --local --command="${sql.replace(/"/g, '\\"')}"`,
      { stdio: 'pipe' }
    )
    process.stdout.write('.')
  }
  console.log(`\n✅ ${docs.length} documents inserted into D1\n`)

  // Phase 3: Create admin user for testing
  console.log('👤 Creating seed admin user...')
  const adminSql = `INSERT OR IGNORE INTO users (id, email, role, created_at) VALUES ('seed-admin-001', 'admin@example.com', 'admin', datetime('now'))`
  execSync(
    `cd backend && npx wrangler d1 execute cf-rag-kit-db --local --command="${adminSql}"`,
    { stdio: 'pipe' }
  )
  console.log('✅ Admin user created (id: seed-admin-001, email: admin@example.com)\n')

  // Phase 4: Generate embeddings
  console.log('🔍 Generating embeddings...')
  console.log('   (Backend must be running on :8787 — start with: pnpm dev:backend)')

  const adminJwt = process.env.SEED_ADMIN_JWT
  if (!adminJwt) {
    console.log('⚠️  SEED_ADMIN_JWT not set — skipping embedding generation')
    console.log('   To generate embeddings, run:')
    console.log('   SEED_ADMIN_JWT=<your-jwt> pnpm seed\n')
  } else {
    const res = await fetch('http://localhost:8787/api/v1/ai/index', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminJwt}`,
      },
      body: JSON.stringify({ type: 'document' }),
    })
    if (!res.ok) {
      console.error(`❌ Embedding failed: ${await res.text()}`)
    } else {
      console.log('✅ Embeddings generated\n')
    }
  }

  console.log('🎉 Seed complete!')
  console.log('   Chat demo:  http://localhost:3000/demo')
  console.log('   Admin:      http://localhost:3000/admin/ai')
  console.log('\nNext steps:')
  console.log('  1. Start dev servers: pnpm dev')
  console.log('  2. Generate a JWT for admin user and set SEED_ADMIN_JWT')
  console.log('  3. Re-run pnpm seed to generate embeddings')
}

seed().catch(console.error)
