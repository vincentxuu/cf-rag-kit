'use client'

import React from 'react'
import type { AiQuota, RankId } from '@cf-rag-kit/types'

// ============================================
// Rank display names
// ============================================

const RANK_DISPLAY: Record<RankId, string> = {
  free: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  enterprise: 'Enterprise',
}

const RANK_COLORS: Record<RankId, string> = {
  free: 'text-gray-500 bg-gray-100',
  starter: 'text-blue-600 bg-blue-50',
  pro: 'text-purple-600 bg-purple-50',
  enterprise: 'text-amber-600 bg-amber-50',
}

// ============================================
// QuotaIndicator
// ============================================

export interface QuotaIndicatorProps {
  quota: AiQuota
  /** Optional: show "unlimited" when daily_ai_limit === -1 */
  showUnlimited?: boolean
  className?: string
}

export function QuotaIndicator({ quota, showUnlimited = true, className = '' }: QuotaIndicatorProps) {
  const isUnlimited = quota.daily_ai_limit === -1

  if (isUnlimited && showUnlimited) {
    return (
      <div className={`flex items-center gap-1.5 ${className}`}>
        <span className={`text-xs font-medium px-1.5 py-0.5 rounded-full ${RANK_COLORS[quota.rank_id]}`}>
          {RANK_DISPLAY[quota.rank_id]}
        </span>
        <span className="text-xs text-muted-foreground">Unlimited</span>
      </div>
    )
  }

  const remaining = quota.daily_ai_limit - quota.daily_ai_used
  const usageRatio = quota.daily_ai_limit > 0 ? quota.daily_ai_used / quota.daily_ai_limit : 0
  const isLow = usageRatio >= 0.8

  return (
    <div className={`flex items-center gap-1.5 ${className}`}>
      <span className={`text-xs font-medium px-1.5 py-0.5 rounded-full ${RANK_COLORS[quota.rank_id]}`}>
        {RANK_DISPLAY[quota.rank_id]}
      </span>
      <span className={`text-xs ${isLow ? 'text-amber-500' : 'text-muted-foreground'}`}>
        {remaining}/{quota.daily_ai_limit} remaining
      </span>
    </div>
  )
}

export type { AiQuota }
