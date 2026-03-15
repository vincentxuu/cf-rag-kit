'use client'

import { Database } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'

export function MemoryExtractionTrace({ pipelineStage }: { pipelineStage: Record<string, unknown> | null }) {
  const me = pipelineStage as {
    triggered?: boolean
    async?: boolean
    reason?: string
    skipped?: boolean
  } | null

  const triggered = me?.triggered
  const reason = me?.reason

  return (
    <div>
      <StageDesc>After the conversation ends, asynchronously extracts personal information disclosed by the user (preferences, goals, ability level, etc.) and stores it for future personalization. Uses ctx.waitUntil() to avoid blocking the main response. Only runs for authenticated users; cache hits skip this step.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1">
          <KVRow label="Trigger" value="User is authenticated and current query was not a cache hit" />
          <p className="text-wb-50 mt-0.5">Current conversation: query + AI response</p>
          <p className="text-wb-40">Combined with existing memory context for extraction</p>
        </div>
      </StageSection>
      <StageSection type="decision">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            {triggered === false ? (
              <TraceBadge text={`Not executed (${reason ?? 'anonymous user'})`} color="default" />
            ) : triggered === true ? (
              <TraceBadge text="Queued for async execution" color="violet" />
            ) : (
              <TraceBadge text="Skipped (cache hit or anonymous user)" color="default" />
            )}
          </div>
          {triggered === true && (
            <code className="rounded bg-wb-10 px-1.5 py-0.5 text-[10px] text-wb-80 font-mono block">
              ctx.waitUntil(extractMemory(conversation))
            </code>
          )}
          <p className="text-wb-40">Does not block the main response — continues after worker responds</p>
        </div>
      </StageSection>
      <StageSection type="output">
        {triggered === true ? (
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Database className="h-3.5 w-3.5 text-wb-50 shrink-0" />
              <span>Extracted asynchronously and stored in user_memories table</span>
            </div>
            <p className="text-wb-40">Available for personalization in future queries</p>
          </div>
        ) : (
          <p className="text-wb-40">Memory extraction skipped</p>
        )}
      </StageSection>
    </IOFlow>
    </div>
  )
}
