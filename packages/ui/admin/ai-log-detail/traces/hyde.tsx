'use client'

import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function HydeTrace({ trace, pipelineStage }: { trace: PipelineTrace | null; pipelineStage?: Record<string, unknown> | null }) {
  const h = trace?.hyde
  const triggered = pipelineStage?.triggered as boolean | undefined
  const queryType = pipelineStage?.query_type as string | undefined

  return (
    <div>
      <StageDesc>Hypothetical Document Embedding. For complex queries, the LLM first generates a &quot;hypothetical ideal answer document&quot;, which is then vectorized. Using the hypothetical document&apos;s vector instead of the raw query vector retrieves documents that are semantically closer to the answer form, significantly improving recall quality for complex queries.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1">
          <KVRow label="Trigger" value="query_type = complex or similar-document search intent" />
          {queryType && <KVRow label="Current type" value={<TraceBadge text={queryType} color={queryType === 'complex' ? 'violet' : queryType === 'simple' ? 'blue' : 'emerald'} />} />}
        </div>
      </StageSection>
      <StageSection type="decision">
        {triggered === false ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <TraceBadge text="Not triggered" color="default" />
              <span className="text-wb-50">Query does not meet HyDE trigger conditions</span>
            </div>
            <ul className="text-wb-50 space-y-0.5 list-disc list-inside">
              <li>simple query — no hypothetical document expansion needed</li>
              <li>general-knowledge — does not rely on vector retrieval</li>
            </ul>
          </div>
        ) : triggered === true ? (
          <div className="flex items-center gap-2">
            <TraceBadge text="Triggered" color="violet" />
            <span className="text-wb-50">LLM generated hypothetical document to improve vector search quality</span>
          </div>
        ) : (
          <p className="text-wb-40">No trace data (legacy record)</p>
        )}
      </StageSection>
      <StageSection type="output">
        {h?.document ? (
          <div>
            <p className="text-wb-40 mb-1">Hypothetical document (first 300 chars):</p>
            <pre className="font-mono text-wb-70 bg-wb-5 rounded px-2 py-1.5 whitespace-pre-wrap leading-relaxed max-h-48 overflow-auto text-[10px]">
              {h.document}
            </pre>
          </div>
        ) : triggered === false ? (
          <p className="text-wb-40">Skipped — no hypothetical document generated</p>
        ) : triggered === true ? (
          <p className="text-wb-40">Hypothetical document not recorded (legacy)</p>
        ) : (
          <p className="text-wb-40">No trace data</p>
        )}
      </StageSection>
    </IOFlow>
    </div>
  )
}
