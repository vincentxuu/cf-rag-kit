'use client'

import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function AgenticTrace({ trace }: { trace: PipelineTrace }) {
  const a = trace.agentic
  if (!a) return <p className="text-[11px] text-wb-40">No trace data (legacy record)</p>

  const stepColors: Record<string, 'emerald' | 'violet' | 'amber' | 'blue' | 'default'> = {
    ANSWER: 'emerald',
    RETRIEVE: 'violet',
    BROADEN: 'amber',
    SWITCH_TOOL: 'blue',
    DECOMPOSE: 'default',
    VERIFY: 'amber',
  }

  const terminationLabels: Record<string, string> = {
    enough_docs: 'Sufficient documents found',
    max_steps: 'Maximum steps reached',
    no_improvement: 'No improvement in search results',
  }

  return (
    <div>
      <StageDesc>Multi-step Agentic RAG mode. The LLM autonomously plans multiple search rounds: each step the LLM decides the next action (RETRIEVE / BROADEN / SWITCH_TOOL / DECOMPOSE / VERIFY / ANSWER) and dynamically adjusts the query until enough high-quality documents are accumulated or the step limit is reached.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1">
          <KVRow label="Trigger" value="query_type = complex and agentic_mode = true" />
          <KVRow label="Max steps" value="max_steps (each step LLM decides whether to continue searching)" />
          <KVRow label="Strategy" value={<TraceBadge text="Agentic Multi-Step RAG" color="violet" />} />
          <KVRow label="Total search paths" value={`${a.total_paths} paths`} />
        </div>
      </StageSection>
      <StageSection type="decision">
        {a.steps.length > 0 ? (
          <div className="space-y-1.5">
            <p className="text-wb-40">LLM decision steps:</p>
            <ol className="space-y-1.5">
              {a.steps.map((s, i) => (
                <li key={i} className="space-y-0.5">
                  <div className="flex items-start gap-2">
                    <span className="shrink-0 text-wb-40 tabular-nums text-[10px] mt-0.5">Step {s.step}</span>
                    <TraceBadge text={s.type} color={stepColors[s.type] ?? 'default'} />
                    {s.refinedQuery && (
                      <span className="text-wb-60 italic text-[11px] line-clamp-1">{s.refinedQuery}</span>
                    )}
                    {s.type === 'SWITCH_TOOL' && s.targetTool && (
                      <span className="text-wb-60 text-[11px]">→ <TraceBadge text={s.targetTool} color="blue" /></span>
                    )}
                    {s.type === 'VERIFY' && s.verifyQuery && (
                      <span className="text-wb-60 italic text-[11px] line-clamp-1">{s.verifyQuery}</span>
                    )}
                    {s.docs_retrieved != null && (
                      <span className="ml-auto shrink-0 text-[10px] text-wb-40 tabular-nums">{s.docs_retrieved} records</span>
                    )}
                  </div>
                  {s.type === 'SWITCH_TOOL' && s.reason && (
                    <p className="ml-12 text-[10px] text-wb-40">{s.reason}</p>
                  )}
                  {s.type === 'DECOMPOSE' && s.subQueries && (
                    <div className="ml-12 space-y-0.5">
                      {s.subQueries.map((sq, j) => (
                        <p key={j} className="text-[10px] text-wb-50 font-mono">• {sq}</p>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="text-wb-40">LLM decided ANSWER on the first round — no additional search steps</p>
        )}
      </StageSection>
      <StageSection type="output">
        <div className="space-y-2">
          <div className="flex gap-4">
            <div>
              <p className="text-wb-40">Final docs</p>
              <p className="text-base font-bold text-wb-90 tabular-nums">{a.final_doc_count} records</p>
            </div>
            <div>
              <p className="text-wb-40">Total paths</p>
              <p className="text-base font-bold text-wb-90 tabular-nums">{a.total_paths}</p>
            </div>
          </div>
          {a.termination_reason && (
            <div className="flex items-center gap-2">
              <span className="text-wb-40 text-[10px]">Termination reason:</span>
              <TraceBadge
                text={terminationLabels[a.termination_reason] ?? a.termination_reason}
                color={a.termination_reason === 'enough_docs' ? 'emerald' : a.termination_reason === 'no_improvement' ? 'amber' : 'default'}
              />
            </div>
          )}
        </div>
      </StageSection>
    </IOFlow>
    </div>
  )
}
