'use client'

import { StageDesc, StageSection, IOFlow, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function MMRSelectionTrace({ trace, sources }: { trace: PipelineTrace | null; sources: Array<{ title?: string; type?: string; score?: number }> }) {
  const m = trace?.mmr_selection
  if (!m) return <p className="text-[11px] text-wb-40">No trace data (legacy record)</p>

  return (
    <div>
      <StageDesc>Iteratively selects a document set from reranked candidates using Maximal Marginal Relevance (MMR): each round picks the document most relevant to the query while least similar to the already-selected set. An optional popularity weight can boost well-known or frequently referenced documents.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1.5">
          <KVRow label="Trigger" value="All vector search paths; runs after reranking to select a diverse set" />
          {trace?.retrieval?.reranker?.top_scores && trace.retrieval.reranker.top_scores.length > 0 ? (
            <div>
              <p className="text-wb-40 text-[10px] mb-1">Input documents (reranker output, {m.input_count} records):</p>
              <div className="space-y-0.5">
                {trace.retrieval.reranker.top_scores.map((doc, i) => (
                  <div key={i} className="flex items-center gap-1.5 text-[10px] px-1">
                    <span className="text-wb-30 tabular-nums w-5 shrink-0">{i + 1}.</span>
                    <span className="flex-1 text-wb-70 truncate">{doc.title}</span>
                    <span className={`font-mono tabular-nums shrink-0 ${doc.score >= 0.5 ? 'text-emerald-600' : doc.score >= 0.2 ? 'text-amber-600' : 'text-wb-40'}`}>{doc.score.toFixed(3)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <KVRow label="Input candidates" value={`${m.input_count} records (post-reranking)`} />
          )}
          <KVRow label="lambda (λ)" value={
            <span>
              <span className="font-mono text-violet-600">{m.lambda}</span>
              <span className="ml-1.5 text-wb-30 text-[10px]">λ=1.0 pure relevance / λ=0.0 pure diversity / middle balances both</span>
            </span>
          } />
          <KVRow label="Popularity weight" value={
            <span>
              <span className="font-mono text-amber-600">{m.popularity_weight}</span>
              <span className="ml-1.5 text-wb-30 text-[10px]">Popularity score boost coefficient (normalized 0–1)</span>
            </span>
          } />
        </div>
      </StageSection>
      <StageSection type="decision">
        <div className="space-y-1.5">
          <KVRow label="MMR formula" value={
            <span className="font-mono text-[10px]">
              score(d) = λ × rel(d,q) − (1−λ) × max_sim(d, selected)
            </span>
          } />
          <KVRow label="Popularity boost" value={
            <span className="font-mono text-[10px]">
              final(d) = score(d) + popularity_weight × popularity(d)
            </span>
          } />
          <p className="text-wb-30 text-[10px]">Each iteration selects the document with the highest final score until the target count is reached</p>
        </div>
      </StageSection>
      <StageSection type="output">
        <div className="space-y-2">
          <div className="flex gap-4">
            <div>
              <p className="text-wb-40">Input</p>
              <p className="text-base font-bold text-wb-90 tabular-nums">{m.input_count} records</p>
            </div>
            <div>
              <p className="text-wb-40">Selected</p>
              <p className="text-base font-bold text-emerald-600 tabular-nums">{m.selected_count} records</p>
            </div>
          </div>
          {m.top_selected && m.top_selected.length > 0 && (
            <div>
              <p className="text-wb-40 mb-1.5">MMR selection detail ({m.top_selected.length} records):</p>
              <div className="grid text-[10px] text-wb-30 mb-1 px-2" style={{ gridTemplateColumns: '1.2rem 1fr 3rem 3rem 3rem' }}>
                <span>#</span><span>Document</span>
                <span className="text-right" title="MMR relevance score (0–1, higher = better query match)">Relevance↑</span>
                <span className="text-right" title="Normalized popularity score (0–1)">Popularity↑</span>
                <span className="text-right" title="Weighted combination of λ×relevance + (1-λ)×popularity">Final↑</span>
              </div>
              <div className="space-y-0.5">
                {m.top_selected.map((doc, i) => (
                  <div key={i} className="grid items-center gap-x-1.5 rounded px-2 py-1 hover:bg-wb-5 text-[11px]" style={{ gridTemplateColumns: '1.2rem 1fr 3rem 3rem 3rem' }}>
                    <span className="text-wb-30 tabular-nums">{i + 1}</span>
                    <span className="text-wb-80 truncate">{doc.title}</span>
                    <span className="text-right font-mono text-blue-600 tabular-nums">{doc.relevance_score.toFixed(3)}</span>
                    <span className="text-right font-mono text-amber-600 tabular-nums">{doc.popularity_score.toFixed(3)}</span>
                    <span className="text-right font-mono text-emerald-600 tabular-nums font-semibold">{doc.final_score.toFixed(3)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {sources.length > 0 && (
            <div>
              <p className="text-wb-40 mb-1">Documents sent to LLM ({sources.length} records):</p>
              <div className="space-y-1">
                {sources.map((s, i) => (
                  <div key={i} className="flex items-center gap-2 rounded bg-wb-5 px-2 py-1">
                    <span className="shrink-0 rounded border border-wb-20 px-1 py-0.5 text-[10px] text-wb-60">{s.type}</span>
                    <span className="flex-1 text-wb-80 truncate">{s.title ?? '—'}</span>
                    {s.score != null && (
                      <span className={`tabular-nums shrink-0 text-[11px] ${s.score >= 0.7 ? 'text-emerald-600' : s.score >= 0.5 ? 'text-amber-600' : 'text-red-500'}`}>
                        {(s.score * 100).toFixed(1)}%
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </StageSection>
    </IOFlow>
    </div>
  )
}
