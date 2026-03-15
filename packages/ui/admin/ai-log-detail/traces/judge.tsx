'use client'

import { StageDesc, StageSection, IOFlow, KVRow } from '../shared'

export function JudgeTrace({ pipelineStage, response }: { pipelineStage: Record<string, unknown> | null; response: string | null }) {
  const groundedness = pipelineStage?.groundedness_score as number | null | undefined
  const quality = pipelineStage?.auto_score as number | null | undefined
  const judgeDetail = pipelineStage as Record<string, unknown> | null
  const rawLlmResponse = judgeDetail?.raw_llm_response as string | null | undefined
  const contextChars = judgeDetail?.context_chars as number | null | undefined
  const contextTruncated = judgeDetail?.context_truncated as boolean | undefined
  const responseChars = judgeDetail?.response_chars as number | null | undefined

  const groundednessLabel = groundedness == null ? null
    : groundedness >= 0.9 ? 'All claims are clearly grounded'
    : groundedness >= 0.7 ? 'Mostly grounded, minor inferences'
    : groundedness >= 0.5 ? 'About half grounded, half inferred'
    : groundedness >= 0.3 ? 'Mostly inferred, few grounded claims'
    : 'Almost no grounding or heavy fabrication'

  const qualityLabel = quality == null ? null
    : quality === 4 ? 'Directly relevant, complete, well-formatted'
    : quality === 3 ? 'Mostly relevant with minor gaps'
    : quality === 2 ? 'Partially relevant or incomplete'
    : 'Irrelevant or critically flawed'

  return (
    <div>
      <StageDesc>An independent LLM Judge evaluates the generated response for quality. Groundedness measures how much of the response is supported by the context documents (anti-hallucination). Quality measures completeness and relevance. Both scores inform the Self-Reflection decision and are recorded permanently for monitoring.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1.5">
          <KVRow label="Trigger" value="All LLM-generated responses are evaluated; scores feed into Self-Reflection" />
          <div className="flex flex-wrap gap-4 text-[11px]">
            {contextChars != null && (
              <span className="text-wb-50">
                Context docs: <span className="font-mono text-wb-80">{contextChars.toLocaleString()} chars</span>
                {contextTruncated && <span className="text-amber-600 ml-1">(truncated)</span>}
              </span>
            )}
            {responseChars != null && (
              <span className="text-wb-50">
                Response: <span className="font-mono text-wb-80">{responseChars.toLocaleString()} chars</span>
              </span>
            )}
          </div>
          {response && (
            <p className="italic text-wb-60 line-clamp-2 text-[11px]">{response}</p>
          )}
        </div>
      </StageSection>
      <StageSection type="decision">
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-md border border-wb-15 bg-wb-03 p-2">
              <p className="text-[10px] font-medium text-wb-60 mb-1">Groundedness rubric (0–1)</p>
              <div className="space-y-0.5 text-[10px] text-wb-50">
                <p><span className="font-mono text-emerald-600">1.0</span>  All claims clearly grounded</p>
                <p><span className="font-mono text-emerald-600">0.75</span>  Mostly grounded, minor inferences</p>
                <p><span className="font-mono text-amber-600">0.5</span>   About half grounded</p>
                <p><span className="font-mono text-amber-600">0.25</span>  Mostly inferences</p>
                <p><span className="font-mono text-red-500">0.0</span>   No grounding or pure fabrication</p>
              </div>
            </div>
            <div className="rounded-md border border-wb-15 bg-wb-03 p-2">
              <p className="text-[10px] font-medium text-wb-60 mb-1">Quality rubric (1–4)</p>
              <div className="space-y-0.5 text-[10px] text-wb-50">
                <p><span className="font-mono text-emerald-600">4</span>  Relevant, complete, well-formatted</p>
                <p><span className="font-mono text-emerald-600">3</span>  Mostly relevant with minor gaps</p>
                <p><span className="font-mono text-amber-600">2</span>  Partially relevant or incomplete</p>
                <p><span className="font-mono text-red-500">1</span>  Irrelevant or critically flawed</p>
              </div>
            </div>
          </div>
          {rawLlmResponse != null && (
            <div>
              <p className="text-[10px] text-wb-40 mb-0.5">Judge LLM raw response</p>
              <pre className="rounded bg-wb-05 border border-wb-15 px-2.5 py-1.5 text-[11px] font-mono text-wb-80 whitespace-pre-wrap break-all">{rawLlmResponse}</pre>
            </div>
          )}
        </div>
      </StageSection>
      <StageSection type="output">
        <div className="space-y-2">
          <div className="flex flex-wrap gap-6">
            <div>
              <p className="text-wb-40 text-[10px]">Groundedness</p>
              <p className="text-[9px] text-wb-25 mb-0.5">How much is supported by context (0–1, ≥70% good)</p>
              {groundedness != null ? (
                <div>
                  <p className={`text-base font-bold tabular-nums ${groundedness >= 0.7 ? 'text-emerald-600' : groundedness >= 0.5 ? 'text-amber-600' : 'text-red-500'}`}>
                    {(groundedness * 100).toFixed(0)}%
                  </p>
                  {groundednessLabel && <p className="text-[10px] text-wb-40 mt-0.5">{groundednessLabel}</p>}
                </div>
              ) : (
                <p className="text-wb-40 text-base">—</p>
              )}
            </div>
            <div>
              <p className="text-wb-40 text-[10px]">Quality</p>
              <p className="text-[9px] text-wb-25 mb-0.5">Completeness and relevance (1–4, ≥3 good)</p>
              {quality != null ? (
                <div>
                  <p className={`text-base font-bold tabular-nums ${quality >= 3 ? 'text-emerald-600' : quality >= 2 ? 'text-amber-600' : 'text-red-500'}`}>
                    {quality} / 4
                  </p>
                  {qualityLabel && <p className="text-[10px] text-wb-40 mt-0.5">{qualityLabel}</p>}
                </div>
              ) : (
                <p className="text-wb-40 text-base">—</p>
              )}
            </div>
          </div>
        </div>
      </StageSection>
    </IOFlow>
    </div>
  )
}
