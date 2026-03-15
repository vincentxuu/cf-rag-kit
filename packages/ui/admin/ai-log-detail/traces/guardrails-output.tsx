'use client'

import { CheckCircle2, AlertCircle } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'

export function GuardrailsOutputTrace({ response, pipelineStage }: { response: string | null; pipelineStage: Record<string, unknown> | null }) {
  const go = pipelineStage as {
    original_length?: number
    output_length?: number
    system_prompt_leaked?: boolean
    pii_count?: number
    truncated?: boolean
  } | null

  const hasData = go?.original_length != null

  return (
    <div>
      <StageDesc>Final safety checkpoint before the response reaches the user. Detects system prompt leakage, masks personally identifiable information (PII: phone numbers, emails, etc.), and truncates responses exceeding the maximum length.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <KVRow label="Trigger" value="All LLM responses are checked unconditionally; leakage or violations replace the response" />
        {response ? (
          <div className="mt-1">
            <p className="text-wb-40 mb-1">LLM raw response (first 200 chars):</p>
            <p className="italic text-wb-70 bg-wb-5 rounded px-2 py-1.5 text-xs line-clamp-4 leading-relaxed">
              {response.slice(0, 200)}{response.length > 200 ? '…' : ''}
            </p>
            <p className="text-wb-40 mt-1">Original length: {go?.original_length ?? response.length} chars</p>
          </div>
        ) : (
          <p className="text-wb-40">LLM raw response</p>
        )}
      </StageSection>
      <StageSection type="decision">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            {go?.system_prompt_leaked
              ? <AlertCircle className="h-3 w-3 text-red-500 shrink-0" />
              : <CheckCircle2 className="h-3 w-3 text-emerald-500 shrink-0" />}
            <TraceBadge text="System Prompt Leakage" color={go?.system_prompt_leaked ? 'red' : 'blue'} />
            <span className="text-wb-50">{go?.system_prompt_leaked ? 'Leakage detected — response replaced' : 'No leakage'}</span>
          </div>
          <div className="flex items-center gap-2">
            {go?.pii_count && go.pii_count > 0
              ? <AlertCircle className="h-3 w-3 text-amber-500 shrink-0" />
              : <CheckCircle2 className="h-3 w-3 text-emerald-500 shrink-0" />}
            <TraceBadge text="PII Filter" color={go?.pii_count && go.pii_count > 0 ? 'amber' : 'blue'} />
            <span className="text-wb-50">{hasData ? `Found and masked ${go?.pii_count ?? 0} PII items` : 'Removes phone numbers, emails, and other identifiers'}</span>
          </div>
          <div className="flex items-center gap-2">
            {go?.truncated
              ? <AlertCircle className="h-3 w-3 text-amber-500 shrink-0" />
              : <CheckCircle2 className="h-3 w-3 text-emerald-500 shrink-0" />}
            <TraceBadge text="Length Truncation" color={go?.truncated ? 'amber' : 'blue'} />
            <span className="text-wb-50">{hasData ? (go?.truncated ? 'Truncated (exceeded limit)' : 'Within limit') : 'Truncates if response exceeds max length'}</span>
          </div>
        </div>
      </StageSection>
      <StageSection type="output">
        <div className="space-y-1">
          {hasData ? (
            <>
              <KVRow label="Output length" value={`${go?.output_length} chars`} />
              {go?.original_length != null && go?.output_length != null && go.original_length !== go.output_length && (
                <KVRow label="Reduced by" value={`${go.original_length - go.output_length} chars`} />
              )}
            </>
          ) : null}
          <div className="flex items-center gap-2 mt-1">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            <span>Safety-filtered response delivered to client</span>
          </div>
        </div>
      </StageSection>
    </IOFlow>
    </div>
  )
}
