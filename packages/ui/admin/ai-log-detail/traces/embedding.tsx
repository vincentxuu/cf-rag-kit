'use client'

import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function EmbeddingTrace({
  trace,
  pipelineStage,
  query,
}: {
  trace: PipelineTrace | null
  pipelineStage: Record<string, unknown> | null
  query: string
}) {
  const e = trace?.embedding
  const durationMs = pipelineStage?.duration_ms as number | null | undefined
  const hydeDoc = trace?.hyde?.document
  const expandedQueries = trace?.multi_query?.queries ?? []

  if (e?.skipped) {
    return (
      <div>
        <StageDesc>Converts query text into dense vectors. Skipped when retrieval method is BM25-only.</StageDesc>
        <IOFlow>
          <StageSection type="decision">
            <div className="flex items-center gap-2">
              <TraceBadge text="Skipped" color="amber" />
              <span className="text-wb-60">Reason: {e.reason === 'bm25_only' ? 'BM25-only mode — embedding not needed' : e.reason}</span>
            </div>
          </StageSection>
        </IOFlow>
      </div>
    )
  }

  return (
    <div>
      <StageDesc>Converts query text (plus HyDE hypothetical document and Multi-Query expansions) into dense vectors for cosine similarity search. If an early_vector was already computed upstream, it is reused to save time.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        {e ? (
          <div className="space-y-2">
            <KVRow label="Trigger" value="All vector search paths; early_vector can be reused to skip re-embedding" />
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-400 shrink-0" />
                <span>{e.early_vector_reused ? 'query vector (reused early vector)' : 'query vector (newly computed)'}</span>
              </div>
              {query && (
                <p className="ml-3 text-[10px] text-wb-60 font-mono border-l-2 border-blue-100 pl-2 line-clamp-2">{query}</p>
              )}
            </div>
            {e.hyde_embedded && (
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-violet-400 shrink-0" />
                  <span>HyDE hypothetical document vector</span>
                </div>
                {hydeDoc ? (
                  <p className="ml-3 text-[10px] text-wb-60 border-l-2 border-violet-100 pl-2 line-clamp-3">{hydeDoc}</p>
                ) : (
                  <p className="ml-3 text-[10px] text-wb-30 border-l-2 border-wb-10 pl-2">Hypothetical document not recorded (legacy)</p>
                )}
              </div>
            )}
            {e.expanded_count > 0 && (
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" />
                  <span>Multi-Query expanded vectors ×{e.expanded_count}</span>
                </div>
                {expandedQueries.length > 0 ? (
                  <div className="ml-3 border-l-2 border-amber-100 pl-2 space-y-0.5">
                    {expandedQueries.map((q, i) => (
                      <p key={i} className="text-[10px] text-wb-60 font-mono line-clamp-1">{i + 1}. {q}</p>
                    ))}
                  </div>
                ) : (
                  <p className="ml-3 text-[10px] text-wb-30 border-l-2 border-wb-10 pl-2">Expanded queries not recorded (legacy)</p>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-wb-40">No trace data (legacy record)</p>
        )}
      </StageSection>
      <StageSection type="decision">
        <div className="space-y-1">
          <KVRow label="Model" value="@cf/baai/bge-m3 (1024-dim multilingual)" />
          {e && <KVRow label="Early vector" value={e.early_vector_reused ? 'Reused (saved embedding time)' : 'Freshly computed'} />}
          {durationMs != null && <KVRow label="Duration" value={`${durationMs} ms`} />}
        </div>
      </StageSection>
      <StageSection type="output">
        {e ? (
          <div className="space-y-2">
            <div className="space-y-0.5">
              <div className="flex items-center gap-1.5">
                <TraceBadge text={e.early_vector_reused ? 'query vec (reused)' : 'query vec'} color="blue" />
                <span className="text-[10px] text-wb-40">1024-dim</span>
              </div>
              {query && (
                <p className="ml-1 text-[10px] text-wb-50 line-clamp-1 font-mono border-l border-wb-10 pl-2">{query}</p>
              )}
            </div>
            {e.hyde_embedded && (
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <TraceBadge text="HyDE vec" color="violet" />
                  <span className="text-[10px] text-wb-40">1024-dim</span>
                </div>
                {hydeDoc && (
                  <p className="ml-1 text-[10px] text-wb-50 line-clamp-2 border-l border-wb-10 pl-2">{hydeDoc}</p>
                )}
              </div>
            )}
            {e.expanded_count > 0 && (
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5">
                  <TraceBadge text={`expanded vec ×${e.expanded_count}`} color="amber" />
                  <span className="text-[10px] text-wb-40">1024-dim × {e.expanded_count}</span>
                </div>
                {expandedQueries.length > 0 && (
                  <div className="ml-1 space-y-0.5 border-l border-wb-10 pl-2">
                    {expandedQueries.map((q, i) => (
                      <p key={i} className="text-[10px] text-wb-50 line-clamp-1 font-mono">{i + 1}. {q}</p>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-wb-40">No trace data (legacy record)</p>
        )}
      </StageSection>
    </IOFlow>
    </div>
  )
}
