'use client'

import { Zap, ArrowRight } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function CacheTrace({ pipelineStage, query, pipelineTrace }: { pipelineStage: Record<string, unknown> | null; query: string; pipelineTrace: PipelineTrace | null }) {
  const hit = pipelineStage?.hit as boolean | undefined
  const cacheType = (pipelineTrace?.cache as { type?: string } | undefined)?.type
  return (
    <div>
      <StageDesc>Checks cache before running the full RAG pipeline to avoid redundant computation. Supports two hit modes: exact KV cache (identical query key) and semantic similarity cache (cosine similarity above threshold). A cache hit returns the result immediately, skipping all subsequent pipeline stages.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <KVRow label="Hit condition" value="KV exact hit: cache key matches exactly / Semantic hit: vector cosine similarity >= threshold" />
        <KVRow label="Normalized query" value={<span className="italic">{query}</span>} />
        <KVRow label="Cache key" value="normalized query + chat_history_depth + user_id" />
      </StageSection>
      <StageSection type="decision">
        <div className="flex items-center gap-2">
          <span className="text-wb-50">KV cache lookup:</span>
          {hit === true
            ? <TraceBadge text="HIT" color="blue" />
            : <TraceBadge text="MISS" color="default" />}
          {hit === true && cacheType === 'kv' && <TraceBadge text="Exact KV Hit" color="blue" />}
          {hit === true && cacheType === 'semantic' && <TraceBadge text="Semantic Similarity Hit" color="violet" />}
        </div>
      </StageSection>
      <StageSection type="output">
        {hit === true ? (
          <div className="flex items-center gap-2">
            <Zap className="h-3.5 w-3.5 text-sky-500 shrink-0" />
            <span>
              {cacheType === 'kv'
                ? 'Returned exact cached result, skipping remaining pipeline'
                : cacheType === 'semantic'
                  ? 'Semantic similarity hit, skipping remaining pipeline'
                  : 'Returned cached result, skipping remaining pipeline'}
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <ArrowRight className="h-3.5 w-3.5 text-wb-40 shrink-0" />
            <span>Cache miss — continuing to next pipeline stage</span>
          </div>
        )}
      </StageSection>
    </IOFlow>
    </div>
  )
}
