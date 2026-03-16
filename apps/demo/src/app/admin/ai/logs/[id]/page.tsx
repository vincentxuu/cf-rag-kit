'use client'

import { use, useEffect, useState } from 'react'
import { PipelineTimeline } from '@cf-rag-kit/ui'
import { getAILogDetail } from '@cf-rag-kit/api-client'
import type { AILogDetail } from '@cf-rag-kit/api-client'

export default function LogDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [log, setLog] = useState<AILogDetail | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    getAILogDetail(id)
      .then(setLog)
      .catch(console.error)
      .finally(() => setLoading(false))
  }, [id])

  if (loading) return <div className="p-8">Loading...</div>
  if (!log) return <div className="p-8">Log not found</div>

  return (
    <div className="p-8">
      <h1 className="mb-6 text-2xl font-bold">Pipeline Trace: {id}</h1>
      <PipelineTimeline
        pipeline={log.pipeline}
        pipelineTrace={log.pipeline_trace}
        query={log.query}
        response={log.response}
        sources={log.sources}
      />
    </div>
  )
}
