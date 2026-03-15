import type { Metadata } from 'next'
import './globals.css'

export const metadata: Metadata = {
  title: 'cf-rag-kit demo',
  description: 'Cloudflare RAG Kit — production-grade RAG on Cloudflare Workers',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
