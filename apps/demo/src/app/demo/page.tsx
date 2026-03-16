'use client'

import { ChatWidget } from '@cf-rag-kit/ui'

export default function DemoPage() {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:8787/api/v1'

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-gray-50 p-8">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold text-gray-900">cf-rag-kit Demo</h1>
        <p className="mt-2 text-gray-500">
          Ask questions about Cloudflare Workers documentation
        </p>
      </div>
      <div className="w-full max-w-2xl">
        <ChatWidget apiUrl={apiUrl} />
      </div>
    </main>
  )
}
