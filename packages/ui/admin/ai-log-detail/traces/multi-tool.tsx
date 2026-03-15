'use client'

import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function MultiToolTrace({ trace }: { trace: PipelineTrace }) {
  const mt = trace.multi_tool
  if (!mt) return <p className="text-[11px] text-wb-40">No trace data</p>

  if (mt.fallback) {
    return (
      <div>
        <StageDesc>Multi-tool query: combines results from multiple tools into a unified response. Fell back to BM25 search on execution failure.</StageDesc>
        <IOFlow>
          <StageSection type="decision">
            <div className="flex items-center gap-2">
              <TraceBadge text="Execution failed" color="amber" />
              <span className="text-wb-60">Fell back to BM25 search</span>
            </div>
            {mt.error && <p className="text-[10px] text-wb-40 mt-1 font-mono">{mt.error}</p>}
          </StageSection>
          <StageSection type="output">
            <KVRow label="Duration" value={`${mt.total_duration_ms ?? 0} ms`} />
          </StageSection>
        </IOFlow>
      </div>
    )
  }

  return (
    <div>
      <StageDesc>Multi-tool query: reuses Plan-and-Execute infrastructure to run multiple search tools and merge results into a unified response.</StageDesc>
      <IOFlow>
        <StageSection type="input">
          <KVRow label="Execution mode" value={mt.execution_mode === 'parallel' ? 'Parallel' : 'Sequential'} />
          <KVRow label="Step count" value={`${mt.steps?.length ?? 0} steps`} />
        </StageSection>
        <StageSection type="decision">
          {mt.steps && mt.steps.length > 0 ? (
            <ol className="space-y-1.5">
              {mt.steps.map((s, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="shrink-0 text-wb-40 tabular-nums text-[10px] mt-0.5">#{s.stepId}</span>
                  <TraceBadge text={s.tool} color="blue" />
                  <span className="text-wb-60 italic text-[11px] line-clamp-1 flex-1">{s.query}</span>
                  <span className="shrink-0 text-[10px] text-wb-40 tabular-nums">{s.result_count} records / {s.duration_ms} ms</span>
                  {s.error && <TraceBadge text="Error" color="amber" />}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-wb-40">No step data</p>
          )}
        </StageSection>
        <StageSection type="output">
          <div className="flex gap-4">
            <div>
              <p className="text-wb-40">Sources</p>
              <p className="text-base font-bold text-wb-90 tabular-nums">{mt.sources_count ?? 0} records</p>
            </div>
            <div>
              <p className="text-wb-40">Total duration</p>
              <p className="text-base font-bold text-wb-90 tabular-nums">{mt.total_duration_ms ?? 0} ms</p>
            </div>
          </div>
        </StageSection>
      </IOFlow>
    </div>
  )
}
