'use client'

import { StageSection, StageDesc, IOFlow, TraceBadge } from '../shared'
import type { PipelineTrace } from '../types'

export function TextToSqlTrace({ trace }: { trace: PipelineTrace }) {
  const info = trace.text_to_sql
  if (!info) {
    return <p className="text-[11px] text-wb-40">No trace data (legacy record)</p>
  }

  const candidates = info.candidates ?? []

  return (
    <div>
      <StageDesc>
        Text-to-SQL converts the query into SQL candidates, then assembles the selected records as context for generation.
      </StageDesc>
      <IOFlow>
        <StageSection type="input">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-[11px] text-wb-40">
              <span>Path</span>
              {info.path ? (
                <TraceBadge text={info.path === 'hybrid' ? 'Hybrid Candidate' : info.path} color="violet" />
              ) : (
                <span className="text-wb-50">—</span>
              )}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-wb-40">
              <span>Candidates</span>
              <span className="text-wb-80 font-mono">{info.candidate_count ?? 0} records</span>
            </div>
            {info.context_preview && (
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-wb-50">Context Preview</p>
                <pre className="rounded-lg border border-wb-10 bg-wb-05 p-2 text-[10px] text-wb-50 whitespace-pre-wrap break-words">
                  {info.context_preview}
                </pre>
              </div>
            )}
          </div>
        </StageSection>
        {candidates.length > 0 && (
          <StageSection type="output">
            <div className="space-y-3">
              {candidates.map((candidate, idx) => (
                <div key={`${candidate.name ?? 'item'}-${idx}`} className="rounded-xl border border-wb-10 bg-wb-05 p-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="text-sm font-medium text-wb-100">{candidate.name ?? 'Unnamed'}</p>
                    <span className="text-[11px] text-wb-50">
                      {candidate.grade ?? '?'}
                      {candidate.route_type ? ` · ${candidate.route_type}` : ''}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2 text-[11px] text-wb-50">
                    {candidate.crag_name && <span>Location: {candidate.crag_name}</span>}
                    {candidate.bolt_count != null && <span>Bolts: {candidate.bolt_count}</span>}
                    {candidate.height != null && <span>Height: {candidate.height}m</span>}
                  </div>
                  {candidate.description && (
                    <p className="mt-2 text-[11px] text-wb-60 whitespace-pre-wrap">{candidate.description}</p>
                  )}
                </div>
              ))}
            </div>
          </StageSection>
        )}
      </IOFlow>
    </div>
  )
}
