'use client'

import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function PlanAndExecuteTrace({ trace }: { trace: PipelineTrace }) {
  const pe = trace.plan_execute
  if (!pe) return <p className="text-[11px] text-wb-40">No trace data</p>

  const hasFallback = !!pe.plan_fallback

  if (hasFallback) {
    const fb = pe.plan_fallback!
    const reasonLabels: Record<string, string> = {
      timeout: 'Planning timed out',
      json_parse_error: 'JSON parse error',
      empty_steps: 'No valid sub-tasks',
      too_few_steps: 'Insufficient sub-tasks',
      planning_failed: 'Planning failed',
      execution_error: 'Execution error',
    }
    return (
      <div>
        <StageDesc>Plan-and-Execute: LLM plans sub-tasks → independent searches → synthesized context. Planning failed this run — fell back to Agentic mode.</StageDesc>
        <IOFlow>
          <StageSection type="input">
            <KVRow label="Strategy" value={<TraceBadge text={pe.strategy} color="violet" />} />
            <KVRow label="Planning duration" value={`${pe.planning_duration_ms} ms`} />
          </StageSection>
          <StageSection type="decision">
            <div className="flex items-center gap-2 flex-wrap">
              <TraceBadge text="Fallback" color="amber" />
              <span className="text-wb-60">{reasonLabels[fb.reason] ?? fb.reason}</span>
              <span className="text-wb-40">→</span>
              <TraceBadge text={fb.target} color="blue" />
            </div>
            {fb.step_count != null && (
              <p className="text-[10px] text-wb-40 mt-1">
                Sub-task count {fb.step_count}, minimum required {fb.min_required}
              </p>
            )}
            {fb.error && <p className="text-[10px] text-wb-40 mt-1 font-mono">{fb.error}</p>}
          </StageSection>
          <StageSection type="output">
            <KVRow label="Total duration" value={`${pe.total_duration_ms} ms`} />
          </StageSection>
        </IOFlow>
      </div>
    )
  }

  // Normal execution
  return (
    <div>
      <StageDesc>Plan-and-Execute: LLM decomposes the query into sub-tasks → each sub-task runs an independent search (embedding + BM25 + RRF) → LLM synthesizes into structured context. Best for comparative queries involving multiple entities.</StageDesc>
      <IOFlow>
        <StageSection type="input">
          <div className="space-y-1">
            <KVRow label="Strategy" value={<TraceBadge text={pe.strategy} color="violet" />} />
            <KVRow label="Planning duration" value={`${pe.planning_duration_ms} ms`} />
            {pe.plan && (
              <>
                <KVRow label="Execution mode" value={pe.plan.execution_mode === 'parallel' ? 'Parallel' : pe.plan.execution_mode === 'sequential' ? 'Sequential' : pe.plan.execution_mode} />
                <KVRow label="Planned sub-tasks" value={`${pe.plan.steps.length} steps`} />
              </>
            )}
          </div>
        </StageSection>
        <StageSection type="decision">
          {pe.steps && pe.steps.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-wb-40">Sub-task execution results:</p>
              <ol className="space-y-1.5">
                {pe.steps.map((s, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="shrink-0 text-wb-40 tabular-nums text-[10px] mt-0.5">#{s.stepId}</span>
                    <TraceBadge text={s.tool} color="blue" />
                    <span className="text-wb-60 italic text-[11px] line-clamp-1 flex-1">{s.query}</span>
                    <span className="shrink-0 text-[10px] text-wb-40 tabular-nums">{s.result_count} records / {s.duration_ms} ms</span>
                    {s.error && <TraceBadge text="Error" color="red" />}
                  </li>
                ))}
              </ol>
            </div>
          ) : (
            <p className="text-wb-40">No step execution data</p>
          )}
          {pe.adaptive_replan && pe.adaptive_replan_info && (
            <div className="mt-2 rounded border border-amber-200 bg-amber-50/50 px-2.5 py-2 space-y-1">
              <div className="flex items-center gap-2">
                <TraceBadge text="Adaptive Replan" color="amber" />
                <span className="text-[10px] text-wb-50">Triggered at step #{pe.adaptive_replan_info.trigger_step_id} ({pe.adaptive_replan_info.reason})</span>
              </div>
              {pe.adaptive_replan_info.new_steps.map((ns, i) => (
                <div key={i} className="flex items-center gap-2 text-[10px]">
                  <span className="text-wb-40">Replaced with:</span>
                  <TraceBadge text={ns.tool} color="blue" />
                  <span className="text-wb-60 italic">{ns.query}</span>
                </div>
              ))}
            </div>
          )}
        </StageSection>
        <StageSection type="output">
          <div className="space-y-2">
            <div className="flex gap-4">
              <div>
                <p className="text-wb-40">Sources</p>
                <p className="text-base font-bold text-wb-90 tabular-nums">{pe.sources_count ?? 0} records</p>
              </div>
              {pe.execution_duration_ms != null && (
                <div>
                  <p className="text-wb-40">Execution</p>
                  <p className="text-base font-bold text-wb-90 tabular-nums">{pe.execution_duration_ms} ms</p>
                </div>
              )}
              {pe.synthesis_duration_ms != null && (
                <div>
                  <p className="text-wb-40">Synthesis</p>
                  <p className="text-base font-bold text-wb-90 tabular-nums">{pe.synthesis_duration_ms} ms</p>
                </div>
              )}
              <div>
                <p className="text-wb-40">Total</p>
                <p className="text-base font-bold text-wb-90 tabular-nums">{pe.total_duration_ms} ms</p>
              </div>
            </div>
          </div>
        </StageSection>
      </IOFlow>
    </div>
  )
}
