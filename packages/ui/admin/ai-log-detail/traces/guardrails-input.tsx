'use client'

import { CheckCircle2, AlertCircle } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'

export function GuardrailsInputTrace({ query, pipelineStage }: { query: string; pipelineStage: Record<string, unknown> | null }) {
  const gi = pipelineStage as {
    checks_run?: string[]
    query_length?: number
    blocklist_size?: number
    triggered_check?: string | null
  } | null

  const checksRun = gi?.checks_run ?? []
  const checkLabels: Record<string, { label: string; desc: string }> = {
    prompt_injection: { label: 'Prompt Injection', desc: 'Detects malicious input attempting to override the system prompt' },
    jailbreak: { label: 'Jailbreak', desc: 'Detects prompts attempting to bypass safety restrictions' },
    meaningless: { label: 'Invalid Input', desc: 'Pure symbols or consecutive repeated characters' },
    blocklist: { label: 'Blocklist Filter', desc: `Matches against blocklist (${gi?.blocklist_size ?? 0} entries)` },
  }

  return (
    <div>
      <StageDesc>First security checkpoint before the pipeline. Runs multiple safety checks on user input to guard against Prompt Injection, Jailbreak, and invalid input. Any triggered check immediately blocks the query from proceeding.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <KVRow label="Trigger" value="All queries are checked unconditionally — any failure is blocked" />
        <p className="font-mono text-xs text-wb-80 bg-wb-5 rounded px-2 py-1.5 break-all mt-1">{query}</p>
        <p className="text-wb-40 mt-1">Length: {gi?.query_length ?? query.length} chars</p>
      </StageSection>
      <StageSection type="decision">
        <div className="space-y-1.5">
          {(checksRun.length > 0 ? checksRun : ['prompt_injection', 'jailbreak', 'meaningless', 'blocklist']).map((key) => {
            const cfg = checkLabels[key] ?? { label: key, desc: '' }
            return (
              <div key={key} className="flex items-center gap-2">
                <CheckCircle2 className="h-3 w-3 text-emerald-500 shrink-0" />
                <TraceBadge text={cfg.label} color="blue" />
                <span className="text-wb-50">{cfg.desc}</span>
              </div>
            )
          })}
        </div>
      </StageSection>
      <StageSection type="output">
        {gi?.triggered_check ? (
          <div className="flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 text-red-500 shrink-0" />
            <TraceBadge text={`Blocked: ${gi.triggered_check}`} color="red" />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            <span>All {checksRun.length || 4} checks passed — query proceeds</span>
          </div>
        )}
      </StageSection>
    </IOFlow>
    </div>
  )
}
