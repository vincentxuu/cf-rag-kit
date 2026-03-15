'use client'

import { CheckCircle2 } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'

export function QuotaCheckTrace({ pipelineStage }: { pipelineStage: Record<string, unknown> | null }) {
  const qc = pipelineStage as {
    rank?: string
    daily_ai_used?: number
    daily_ai_limit?: number
    estimated_tokens?: number
    result?: string
  } | null

  const isAdminBypass = qc?.result === 'admin_bypass'
  const used = qc?.daily_ai_used
  const limit = qc?.daily_ai_limit

  return (
    <div>
      <StageDesc>Verifies the user&apos;s remaining daily AI query quota based on their rank tier. Uses an atomic SQL UPDATE to deduct quota (WHERE used &lt; limit) to prevent concurrent over-usage. Exhausted quota returns 429. Admin accounts bypass limits. Resets daily at midnight UTC.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1">
          <KVRow label="Trigger" value="All non-cached queries; admins bypass; exhausted quota returns 429" />
          <KVRow label="User rank" value={qc?.rank ? <TraceBadge text={qc.rank} color={qc.rank === 'admin' ? 'violet' : qc.rank === 'summit' ? 'emerald' : 'blue'} /> : '—'} />
          {used != null && limit != null && (
            <KVRow label="Usage today" value={`${used} / ${limit === -1 ? '∞' : limit}`} />
          )}
          {qc?.estimated_tokens != null && (
            <KVRow label="Est. tokens" value={`${qc.estimated_tokens} tokens`} />
          )}
        </div>
      </StageSection>
      <StageSection type="decision">
        {isAdminBypass ? (
          <div className="flex items-center gap-2">
            <TraceBadge text="Admin: quota bypassed" color="violet" />
            <span className="text-wb-50">No quota deduction</span>
          </div>
        ) : (
          <div className="space-y-1.5">
            <code className="rounded bg-wb-10 px-1.5 py-0.5 text-[10px] text-wb-80 font-mono block whitespace-pre">
              {`UPDATE user_ranks\n  SET daily_ai_used = daily_ai_used + 1\n  WHERE user_id = ? AND daily_ai_used < daily_ai_limit`}
            </code>
            <p className="text-wb-50">Atomic SQL UPDATE prevents concurrent double-counting</p>
          </div>
        )}
      </StageSection>
      <StageSection type="output">
        {qc?.result ? (
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
            <TraceBadge
              text={qc.result === 'admin_bypass' ? 'Admin — no quota' : `Passed (${limit != null && limit !== -1 ? Math.max(0, limit - ((used ?? 0) + 1)) : '∞'} remaining)`}
              color="emerald"
            />
          </div>
        ) : (
          <div className="space-y-1">
            <KVRow label="Success" value="Quota -1, query proceeds" />
            <KVRow label="Over limit" value="Returns 429 Too Many Requests" />
          </div>
        )}
      </StageSection>
    </IOFlow>
    </div>
  )
}
