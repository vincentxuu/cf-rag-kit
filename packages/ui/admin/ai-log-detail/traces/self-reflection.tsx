'use client'

import { CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge } from '../shared'
import type { PipelineTrace } from '../types'

export function SelfReflectionTrace({
  trace,
  pipelineStage,
}: {
  trace: PipelineTrace | null
  pipelineStage: Record<string, unknown> | null
}) {
  const sr = trace?.self_reflection
  const triggered = pipelineStage?.triggered as boolean | undefined

  const firstQuality = sr?.first_judge_quality ?? sr?.original_quality
  const firstGroundedness = sr?.first_judge_groundedness ?? sr?.original_groundedness
  const secondQuality = sr?.second_judge_quality ?? sr?.regen_quality
  const secondGroundedness = sr?.second_judge_groundedness ?? sr?.regen_groundedness
  const regenReason = sr?.regen_reason
  const acceptanceReason = sr?.acceptance_reason
  const regenAccepted = sr?.regen_accepted

  const regenReasonLabels: Record<string, string> = {
    quality_below_threshold: 'Quality score below threshold',
    groundedness_below_threshold: 'Groundedness below threshold',
    both: 'Both quality and groundedness insufficient',
  }

  return (
    <div>
      <StageDesc>After the LLM Judge scores the initial response, if Quality &lt; 2/4 or Groundedness &lt; 50%, a regeneration is automatically triggered. The regenerated response is scored again and the better-scoring version is selected as the final answer.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1.5">
          <p className="text-wb-50">Initial LLM response + first Judge scores</p>
          <p className="text-[10px] text-wb-30">Regen trigger: Quality &lt; 2 (max 4) or Groundedness &lt; 50%</p>
          {firstQuality != null && (
            <div className="flex gap-6 pt-0.5">
              <div>
                <p className="text-wb-40 text-[10px]">First Quality (1–4)</p>
                <p className={`font-bold tabular-nums ${firstQuality >= 3 ? 'text-emerald-600' : firstQuality >= 2 ? 'text-amber-600' : 'text-red-500'}`}>
                  {firstQuality} / 4
                </p>
              </div>
              {firstGroundedness != null && (
                <div>
                  <p className="text-wb-40 text-[10px]">First Groundedness (0–1)</p>
                  <p className={`font-bold tabular-nums ${firstGroundedness >= 0.7 ? 'text-emerald-600' : firstGroundedness >= 0.5 ? 'text-amber-600' : 'text-red-500'}`}>
                    {(firstGroundedness * 100).toFixed(0)}%
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </StageSection>
      <StageSection type="decision">
        {!triggered ? (
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
              <TraceBadge text="Regeneration not triggered" color="default" />
            </div>
            {firstQuality != null ? (
              <p className="text-wb-50">
                First Judge Quality {firstQuality}/4 above threshold — using original response
              </p>
            ) : (
              <ul className="text-wb-50 space-y-0.5 list-disc list-inside">
                <li>Non-complex query (simple / general-knowledge does not trigger)</li>
                <li>Initial quality score already above threshold</li>
              </ul>
            )}
          </div>
        ) : sr ? (
          <div className="space-y-2">
            <div className="space-y-1.5">
              {regenReason && (
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                  <span className="text-wb-50">Trigger reason:</span>
                  <TraceBadge text={regenReasonLabels[regenReason] ?? regenReason} color="amber" />
                </div>
              )}
              <div className="flex items-center gap-2">
                <RefreshCw className="h-3.5 w-3.5 text-violet-500 shrink-0" />
                <TraceBadge text="Regenerating" color="violet" />
              </div>
              {secondQuality != null && (
                <div className="flex gap-4 pl-5">
                  <div>
                    <p className="text-wb-40 text-[10px]">Second Judge Quality</p>
                    <p className={`font-bold tabular-nums ${secondQuality >= 3 ? 'text-emerald-600' : secondQuality >= 2 ? 'text-amber-600' : 'text-red-500'}`}>
                      {secondQuality} / 4
                    </p>
                  </div>
                  {secondGroundedness != null && (
                    <div>
                      <p className="text-wb-40 text-[10px]">Second Groundedness</p>
                      <p className={`font-bold tabular-nums ${secondGroundedness >= 0.7 ? 'text-emerald-600' : secondGroundedness >= 0.5 ? 'text-amber-600' : 'text-red-500'}`}>
                        {(secondGroundedness * 100).toFixed(0)}%
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <p className="text-wb-40">No detailed trace data (legacy record)</p>
        )}
      </StageSection>
      <StageSection type="output">
        {!triggered ? (
          <p className="text-wb-50">Keeping original response</p>
        ) : sr ? (
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <TraceBadge
                text={
                  acceptanceReason === 'regen_accepted' ? 'Using regenerated response'
                  : acceptanceReason === 'original_kept' ? 'Keeping original (regen did not improve)'
                  : regenAccepted ? 'Using regenerated response' : 'Keeping original (regen did not improve)'
                }
                color={regenAccepted ? 'emerald' : 'amber'}
              />
            </div>
            {!regenAccepted && secondGroundedness != null && firstGroundedness != null && (
              <p className="text-wb-40 text-[10px]">
                Comparing groundedness: original {(firstGroundedness * 100).toFixed(0)}% vs regen {(secondGroundedness * 100).toFixed(0)}% — keeping the higher
              </p>
            )}
          </div>
        ) : (
          <p className="text-wb-40">No trace data (legacy record)</p>
        )}
      </StageSection>
    </IOFlow>
    </div>
  )
}
