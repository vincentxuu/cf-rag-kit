'use client'

import { StageDesc, StageSection, IOFlow, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function MultiQueryTrace({ trace, query }: { trace: PipelineTrace; query: string }) {
  const mq = trace.multi_query
  return (
    <div>
      <StageDesc>Uses an LLM to rewrite the original query into multiple semantically distinct sub-queries that share the same intent. Each sub-query runs an independent vector search in the retrieval stage. Multi-angle phrasing improves vector recall, and results are merged via RRF. Trigger: query_type = complex and multi_query is enabled.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1">
          <KVRow label="Trigger" value="query_type = complex and multi_query config enabled" />
          <div className="space-y-0.5">
            <p className="text-wb-40 text-[10px]">Original query (from query_parsing output):</p>
            <p className="font-mono text-[11px] text-wb-70 bg-wb-5 rounded px-2 py-1.5 break-all">{query}</p>
          </div>
        </div>
      </StageSection>
      <StageSection type="decision">
        {mq ? (
          <KVRow label="Expansion strategy" value={`LLM rewrote into ${mq.queries.length} semantically distinct sub-queries to improve recall`} />
        ) : (
          <p className="text-wb-40">No trace data (legacy record)</p>
        )}
      </StageSection>
      <StageSection type="output">
        {mq ? (
          <ol className="space-y-1">
            {mq.queries.map((q, i) => (
              <li key={i} className="flex gap-2">
                <span className="shrink-0 text-wb-40 tabular-nums">{i + 1}.</span>
                <span className="text-wb-80">{q}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-wb-40">No trace data (legacy record)</p>
        )}
      </StageSection>
    </IOFlow>
    </div>
  )
}
