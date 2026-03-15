'use client'

import { useState } from 'react'
import { ChevronUp } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function RerankerTrace({ trace, query }: { trace: PipelineTrace | null; query: string }) {
  const r = trace?.retrieval
  const [showInput, setShowInput] = useState(false)
  if (!r) return <p className="text-[11px] text-wb-40">No trace data (legacy record)</p>

  const skipped = r.reranker_used === false || !!r.reranker?.skipped_reason
  const inputCount = r.reranker?.input_count ?? (r.rrf?.after_threshold_count ?? r.candidates_before_filter)

  const rrfFilteredDocs = (() => {
    if (!r.path_results || !r.rrf) return []
    const k = 60
    const docMap = new Map<string, { id: string; name?: string; rrfScore: number }>()
    for (const [, docs] of Object.entries(r.path_results)) {
      docs.forEach((doc, rank) => {
        const contrib = 1 / (k + rank + 1)
        const ex = docMap.get(doc.id)
        if (ex) ex.rrfScore += contrib
        else docMap.set(doc.id, { id: doc.id, name: doc.name, rrfScore: contrib })
      })
    }
    const threshold = r.rrf.min_score_threshold
    return Array.from(docMap.values())
      .filter(d => d.rrfScore >= threshold)
      .sort((a, b) => b.rrfScore - a.rrfScore)
  })()

  return (
    <div>
      <StageDesc>Uses a Cross-encoder model (BAAI/bge-reranker-base) to jointly encode each candidate document with the query for a precise relevance score. Unlike Bi-encoder approaches, Cross-encoder directly models the &quot;query + document&quot; pair, producing 0–1 confidence scores and re-ranking accordingly.</StageDesc>
      <IOFlow>
        <StageSection type="input">
          <div className="space-y-1.5">
            <KVRow label="Trigger" value="Candidates >= min_rerank_count (skipped if too few candidates)" />
            <div className="space-y-0.5">
              <p className="text-wb-40 text-[10px]">Scoring query:</p>
              <p className="font-mono text-[11px] text-wb-70 bg-wb-5 rounded px-2 py-1.5 break-all line-clamp-2">{query}</p>
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span className="text-wb-50">Candidates (post-RRF):</span>
                <span className="font-semibold text-wb-80 tabular-nums">{inputCount} records</span>
                {rrfFilteredDocs.length > 0 && (
                  <button onClick={() => setShowInput(v => !v)} className="flex items-center gap-1 text-[10px] text-blue-600 hover:text-blue-700">
                    <ChevronUp className={`h-3 w-3 transition-transform ${showInput ? '' : 'rotate-180'}`} />
                    {showInput ? 'Collapse' : 'Expand list'}
                  </button>
                )}
              </div>
              {showInput && rrfFilteredDocs.length > 0 && (
                <div className="space-y-0.5 mt-0.5">
                  {rrfFilteredDocs.map((doc, i) => (
                    <div key={doc.id} className="flex items-center gap-1.5 text-[10px] px-1">
                      <span className="text-wb-30 tabular-nums w-5 shrink-0">{i + 1}.</span>
                      <span className="flex-1 text-wb-70 truncate">{doc.name ?? doc.id}</span>
                      <span className="font-mono tabular-nums text-wb-40">{doc.rrfScore.toFixed(4)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <KVRow label="Scoring model" value="BAAI/bge-reranker-base (Cross-encoder)" />
            <KVRow label="Score range" value="0–1 (≥0.5 highly relevant / 0.2–0.5 partially relevant / <0.2 low relevance)" />
          </div>
        </StageSection>
        <StageSection type="decision">
          {skipped ? (
            <div className="space-y-1">
              <div className="flex items-center gap-1.5">
                <TraceBadge text="Reranking skipped" color="default" />
              </div>
              <KVRow label="Reason" value={r.reranker?.skipped_reason ?? 'Too few candidates — Cross-encoder not worth running'} />
              <p className="text-wb-30 text-[10px]">Candidates will proceed with RRF order directly to MMR</p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-wb-50">Each document is jointly encoded with the query via cross-attention to compute a precise semantic relevance score</p>
              <p className="text-wb-30 text-[10px]">Each inference processes the full document — more compute than Bi-encoder but much more accurate</p>
            </div>
          )}
        </StageSection>
        <StageSection type="output">
          {skipped ? (
            <div className="flex items-baseline gap-2">
              <span className="text-wb-60 font-bold text-base tabular-nums">{inputCount} records</span>
              <span className="text-wb-40">Preserving RRF order — proceeding to MMR selection</span>
            </div>
          ) : r.reranker?.top_scores ? (
            <div className="space-y-1.5">
              <div className="flex items-baseline gap-2">
                <span className="text-violet-600 font-bold text-base tabular-nums">{r.reranker.top_scores.length} records</span>
                <span className="text-wb-40">Reranked top results — proceeding to MMR selection</span>
              </div>
              <div className="space-y-0.5">
                <div className="grid text-[10px] text-wb-30 mb-0.5 px-1" style={{ gridTemplateColumns: '1.2rem 1fr 3.5rem' }}>
                  <span>#</span><span>Document</span><span className="text-right">Confidence↑</span>
                </div>
                {r.reranker.top_scores.map((doc, i) => (
                  <div key={i} className="grid items-center gap-x-1.5 rounded px-1 py-0.5 hover:bg-wb-5 text-[11px]" style={{ gridTemplateColumns: '1.2rem 1fr 3.5rem' }}>
                    <span className="shrink-0 text-wb-30 tabular-nums">{i + 1}</span>
                    <span className="text-wb-70 truncate">{doc.title}</span>
                    <span className={`text-right tabular-nums font-mono font-semibold ${doc.score >= 0.5 ? 'text-emerald-600' : doc.score >= 0.2 ? 'text-amber-600' : 'text-wb-50'}`}>
                      {doc.score.toFixed(3)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <TraceBadge text="Reranked" color="violet" />
              <span className="text-wb-40">Proceeding to MMR selection</span>
            </div>
          )}
        </StageSection>
      </IOFlow>
    </div>
  )
}
