'use client'

import { CheckCircle2 } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function ResultFallbackTrace({ trace }: { trace: PipelineTrace | null }) {
  const r = trace?.retrieval
  if (!r) return <p className="text-[11px] text-wb-40">No trace data (legacy record)</p>

  const postRrfCount = r.rrf?.after_threshold_count ?? r.candidates_before_filter
  const triggered = r.crag_fallback
  const hasDetail = !!r.crag_fallback_detail
  const finalCount = hasDetail
    ? (r.crag_fallback_detail!.retries.at(-1)?.candidates_after ?? postRrfCount)
    : postRrfCount

  return (
    <div>
      <StageDesc>Checks whether the effective candidates after RRF are sufficient. If not, progressively relaxes metadata filter conditions and re-searches: first removes difficulty constraints, then type constraints, repeating until enough candidates are found or no further relaxation is possible.</StageDesc>
      <IOFlow>
        <StageSection type="input">
          <div className="space-y-1">
            <KVRow label="Post-RRF candidates" value={`${postRrfCount} records`} />
            <KVRow label="Trigger condition" value="candidates_after_filter = 0 (no candidates after filtering)" />
            {r.crag_fallback_stage && (
              <KVRow label="Relaxed to" value={
                r.crag_fallback_stage === 'grade'
                  ? 'Removed difficulty filter'
                  : 'Removed difficulty + type filter'
              } />
            )}
          </div>
        </StageSection>
        <StageSection type="decision">
          <div className="space-y-1.5">
            {triggered ? (
              <>
                <div className="flex items-center gap-1.5">
                  <TraceBadge text="Fallback triggered" color="amber" />
                  {r.crag_fallback_detail?.trigger_reason && (
                    <span className="text-wb-50 text-[10px]">{r.crag_fallback_detail.trigger_reason}</span>
                  )}
                </div>
                {hasDetail && r.crag_fallback_detail!.retries.length > 0 ? (
                  <div className="space-y-1.5 pt-0.5">
                    <p className="text-wb-30 text-[10px]">Relaxation steps:</p>
                    {r.crag_fallback_detail!.retries.map((retry, i) => (
                      <div key={i} className="rounded border border-amber-100 bg-amber-50/40 px-2 py-1.5 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="text-wb-30 text-[10px] tabular-nums">Step {i + 1}</span>
                          <span className="text-wb-40 text-[10px]">Removed</span>
                          <TraceBadge text={retry.removed_filter} color="red" />
                          <span className="text-wb-30 text-[10px]">filter</span>
                        </div>
                        <div className="flex items-center gap-1.5 pl-1">
                          <span className="text-wb-40 text-[10px]">Re-search result:</span>
                          <span className="text-amber-700 font-semibold text-[11px]">{retry.candidates_after} records</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : r.crag_fallback_stage ? (
                  <div className="space-y-1">
                    <TraceBadge
                      text={r.crag_fallback_stage === 'grade' ? 'Removed difficulty filter and re-searched' : 'Removed difficulty + type and re-searched'}
                      color="amber"
                    />
                  </div>
                ) : null}
              </>
            ) : (
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                <span className="text-wb-50">candidates_after_filter &gt; 0 — sufficient candidates, fallback skipped</span>
              </div>
            )}
          </div>
        </StageSection>
        <StageSection type="output">
          <div className="space-y-1">
            <div className="flex items-baseline gap-2">
              <span className={`font-bold text-base tabular-nums ${triggered ? 'text-amber-600' : 'text-emerald-600'}`}>{finalCount} records</span>
              <span className="text-wb-40">
                {triggered ? 'Candidates after filter relaxation — proceeding to reranking' : 'Original candidates — proceeding to reranking'}
              </span>
            </div>
            {triggered && (
              <p className="text-wb-30 text-[10px]">Note: relaxed filters may introduce lower-relevance documents — reranking will re-score by semantic relevance</p>
            )}
          </div>
        </StageSection>
      </IOFlow>
    </div>
  )
}
