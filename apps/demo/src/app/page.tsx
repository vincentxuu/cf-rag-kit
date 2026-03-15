export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center p-8">
      <h1 className="text-3xl font-bold">cf-rag-kit</h1>
      <p className="mt-4 text-gray-500">Cloudflare RAG Kit — production-grade RAG template</p>
      <div className="mt-8 flex gap-4">
        <a href="/demo" className="rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700">Try the demo</a>
        <a href="/admin/ai" className="rounded border px-4 py-2 hover:bg-gray-50">Admin dashboard</a>
      </div>
    </main>
  )
}
