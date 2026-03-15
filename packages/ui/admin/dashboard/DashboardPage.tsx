'use client'

import React, { useState, useEffect, useMemo } from 'react'
import {
  Clock,
  ThumbsUp,
  MessageSquare,
  CheckCircle,
  AlertCircle,
  Loader2,
  Zap,
  RefreshCw,
} from 'lucide-react'
import { KPICard } from './KPICard'
import { MiniBarChart } from './MiniBarChart'
import type { AIDashboardData, AIStats, CostProvider } from '@cf-rag-kit/api-client'

// ============================================
// Cost providers default
// ============================================

export const DEFAULT_COST_PROVIDERS: CostProvider[] = [
  { id: 'cf-gemma-3-12b',         name: 'Cloudflare Gemma 3 12B',    input_per_1m: 0.345, output_per_1m: 0.556 },
  { id: 'openai-gpt-5-mini',      name: 'OpenAI GPT-5 mini',         input_per_1m: 0.25,  output_per_1m: 2.00  },
  { id: 'openai-gpt-5',           name: 'OpenAI GPT-5',              input_per_1m: 1.25,  output_per_1m: 10.00 },
  { id: 'google-gemini-3-flash',  name: 'Google Gemini 3 Flash',     input_per_1m: 0.50,  output_per_1m: 3.00  },
  { id: 'anthropic-claude-sonnet-46', name: 'Anthropic Claude Sonnet 4.6', input_per_1m: 3.00, output_per_1m: 15.00 },
  { id: 'anthropic-claude-haiku-45',  name: 'Anthropic Claude Haiku 4.5',  input_per_1m: 1.00, output_per_1m: 5.00  },
]

// ============================================
// Helpers
// ============================================

const NEURONS_PER_TOKEN = (0.4 * 31.371 + 0.6 * 50.560) / 1000
const FREE_TIER_NEURONS = 10_000
const COST_PER_1K_NEURONS = 0.011
const DASHBOARD_INPUT_RATIO = 0.4

function estimateNeurons(tokens: number) {
  return Math.round(tokens * NEURONS_PER_TOKEN)
}

function formatTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toString()
}

function formatUSD(val: number): string {
  if (val < 0.000001) return '$0.000000'
  if (val < 0.001) return `$${val.toFixed(6)}`
  if (val < 1) return `$${val.toFixed(4)}`
  return `$${val.toFixed(2)}`
}

function calcProviderCost(inputTokens: number, outputTokens: number, provider: CostProvider): number {
  return (inputTokens * provider.input_per_1m + outputTokens * provider.output_per_1m) / 1_000_000
}

function useResetCountdown() {
  const [countdown, setCountdown] = useState('')

  useEffect(() => {
    const update = () => {
      const now = new Date()
      const reset = new Date()
      reset.setUTCHours(24, 0, 0, 0)
      const diff = reset.getTime() - now.getTime()
      const h = Math.floor(diff / 3_600_000)
      const m = Math.floor((diff % 3_600_000) / 60_000)
      const s = Math.floor((diff % 60_000) / 1_000)
      setCountdown(`${h}h ${m}m ${s}s`)
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [])

  return countdown
}

// ============================================
// DashboardPage
// ============================================

export interface DashboardPageProps {
  fetchDashboard: () => Promise<AIDashboardData>
  fetchTodayStats?: () => Promise<AIStats | null>
  costProviders?: CostProvider[]
}

export function DashboardPage({ fetchDashboard, fetchTodayStats, costProviders }: DashboardPageProps) {
  const [data, setData] = useState<AIDashboardData | null>(null)
  const [todayStats, setTodayStats] = useState<AIStats | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const countdown = useResetCountdown()

  const providers = useMemo<CostProvider[]>(() => {
    return costProviders ?? DEFAULT_COST_PROVIDERS
  }, [costProviders])

  useEffect(() => {
    setIsLoading(true)
    fetchDashboard()
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load dashboard'))
      .finally(() => setIsLoading(false))
  }, [fetchDashboard])

  useEffect(() => {
    if (fetchTodayStats) {
      fetchTodayStats().then(setTodayStats).catch(() => {})
    }
  }, [fetchTodayStats])

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-500">
        Failed to load KPI data. Please try again later.
      </div>
    )
  }

  const neuronsToday = estimateNeurons(data.tokens_today ?? 0)
  const neuronsTotal = estimateNeurons(data.total_tokens ?? 0)
  const usageRatio = Math.min(neuronsToday / FREE_TIER_NEURONS, 1)
  const remaining = Math.max(FREE_TIER_NEURONS - neuronsToday, 0)
  const estimatedCostToday = (neuronsToday / 1000) * COST_PER_1K_NEURONS

  const isWarning = usageRatio >= 0.7
  const isDanger = usageRatio >= 0.9

  const barColor = isDanger ? 'bg-red-500' : isWarning ? 'bg-amber-400' : 'bg-emerald-400'
  const textColor = isDanger ? 'text-red-600' : isWarning ? 'text-amber-600' : 'text-emerald-600'

  const queryBars = (data.queries_weekly ?? []).map((d: { day: string; count: number }) => ({
    label: d.day.slice(5),
    value: d.count,
    display: String(d.count),
  }))

  const neuronBars = (data.tokens_weekly ?? []).map((d: { day: string; tokens: number }) => ({
    label: d.day.slice(5),
    value: estimateNeurons(d.tokens),
    display: formatTokens(estimateNeurons(d.tokens)),
  }))

  const todayTokens = data.tokens_today ?? 0
  const useExact = todayStats && todayStats.trace_count > 0
  const inputTokens = useExact
    ? todayStats!.total_prompt_tokens
    : Math.round(todayTokens * DASHBOARD_INPUT_RATIO)
  const outputTokens = useExact
    ? todayStats!.total_completion_tokens
    : todayTokens - Math.round(todayTokens * DASHBOARD_INPUT_RATIO)
  const costRows = providers
    .map((p) => ({ p, usd: calcProviderCost(inputTokens, outputTokens, p) }))
    .sort((a, b) => a.usd - b.usd)
  const cheapest = costRows[0]?.usd ?? Infinity

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-900">AI Dashboard</h1>
          <p className="mt-1 text-sm text-gray-500">Query stats, Neurons usage and cost estimation</p>
        </div>
        {data.health.status === 'healthy' ? (
          <span className="flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 border border-emerald-200">
            <CheckCircle className="h-3.5 w-3.5" />
            Healthy
          </span>
        ) : (
          <span className="flex items-center gap-1.5 rounded-full bg-red-50 px-3 py-1.5 text-xs font-medium text-red-600 border border-red-200">
            <AlertCircle className="h-3.5 w-3.5" />
            Unhealthy
          </span>
        )}
      </div>

      {/* Daily free quota */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex items-start justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold text-gray-900">Daily Free Quota (10,000 Neurons / day)</h2>
            <p className="mt-0.5 text-xs text-gray-400">Resets at UTC 00:00 · Based on gemma-3-12b-it pricing estimate</p>
          </div>
          <div className="flex items-center gap-1.5 text-xs text-gray-400">
            <RefreshCw className="h-3 w-3" />
            resets in {countdown}
          </div>
        </div>

        <div className="h-3 w-full rounded-full bg-gray-100 overflow-hidden mb-3">
          <div
            className={`h-full rounded-full transition-all duration-500 ${barColor}`}
            style={{ width: `${usageRatio * 100}%` }}
          />
        </div>

        <div className="flex items-center justify-between text-sm">
          <div className="flex items-center gap-1.5">
            <Zap className={`h-4 w-4 ${textColor}`} />
            <span className={`font-semibold ${textColor}`}>
              {neuronsToday.toLocaleString()} Neurons used
            </span>
            <span className="text-gray-400">({(usageRatio * 100).toFixed(1)}%)</span>
          </div>
          <span className="text-gray-500">
            <span className="font-medium text-gray-900">{remaining.toLocaleString()}</span> Neurons remaining
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-4 border-t border-gray-100 pt-4 text-xs text-gray-500">
          <span>
            Today estimated cost:
            <span className="font-medium text-gray-800 ml-1">
              {estimatedCostToday < 0.001 ? '< $0.001' : `$${estimatedCostToday.toFixed(4)}`} USD
            </span>
          </span>
          <span>
            Total Neurons: <span className="font-medium text-gray-800 ml-1">{neuronsTotal.toLocaleString()}</span>
          </span>
          <span>
            Total Tokens: <span className="font-medium text-gray-800 ml-1">{formatTokens(data.total_tokens ?? 0)}</span>
          </span>
        </div>

        {isDanger && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-600">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            Usage at 90% — charges apply beyond free tier ($0.011 / 1,000 Neurons on Workers Paid plan)
          </div>
        )}
        {isWarning && !isDanger && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-700">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            Usage at 70% — monitor remaining quota
          </div>
        )}
      </div>

      {/* Cost comparison */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="flex items-start justify-between mb-4 flex-wrap gap-2">
          <div>
            <h2 className="text-sm font-semibold text-gray-900">Today Cost Comparison</h2>
            <p className="mt-0.5 text-xs text-gray-400">
              {useExact
                ? `Input ${inputTokens.toLocaleString()} / Output ${outputTokens.toLocaleString()} tokens (actual split)`
                : '40% input / 60% output estimate'}
            </p>
          </div>
          <span className="text-xs text-gray-400">Today: {todayTokens.toLocaleString()} tokens</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-separate border-spacing-0">
            <thead>
              <tr className="text-gray-400 text-xs">
                <th className="text-left py-2 px-3 font-medium">Provider</th>
                <th className="text-right py-2 px-3 font-medium">Today USD</th>
              </tr>
            </thead>
            <tbody>
              {costRows.map(({ p, usd }) => {
                const isCheapest = usd <= cheapest
                return (
                  <tr key={p.id} className={`border-t border-gray-100 ${isCheapest ? 'bg-emerald-50/50' : 'hover:bg-gray-50'}`}>
                    <td className={`py-2 px-3 font-medium text-sm ${isCheapest ? 'text-emerald-700' : 'text-gray-600'}`}>
                      {p.name}
                      {isCheapest && (
                        <span className="ml-2 text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full">
                          cheapest
                        </span>
                      )}
                    </td>
                    <td className={`py-2 px-3 text-right font-mono text-sm ${isCheapest ? 'text-emerald-700 font-medium' : 'text-gray-600'}`}>
                      {formatUSD(usd)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <KPICard
          title="Total Queries"
          value={data.total_queries.toLocaleString()}
          sub={`Today: ${data.queries_today}`}
          icon={MessageSquare}
          accent="bg-blue-50"
        />
        <KPICard
          title="Avg Latency"
          value={data.avg_latency_ms != null ? `${data.avg_latency_ms} ms` : '-'}
          sub="Last 7 days"
          icon={Clock}
          accent="bg-amber-50"
        />
        <KPICard
          title="Positive Feedback Rate"
          value={data.success_rate != null ? `${(data.success_rate * 100).toFixed(1)}%` : '-'}
          sub="Score >= 4 / total feedback"
          icon={ThumbsUp}
          accent="bg-emerald-50"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <MiniBarChart title="Queries (last 7 days)" bars={queryBars} color="bg-blue-400" />
        <MiniBarChart title="Neurons Usage (last 7 days, estimated)" bars={neuronBars} color="bg-purple-400" />
      </div>

      {/* Top queries */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <h2 className="mb-4 text-sm font-semibold text-gray-900">Top Queries (last 7 days)</h2>
        {data.top_queries && data.top_queries.length > 0 ? (
          <ol className="divide-y divide-gray-100">
            {data.top_queries.slice(0, 8).map((item: { query: string; count: number }, idx: number) => (
              <li key={idx} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="w-5 shrink-0 text-right text-xs font-medium text-gray-300">{idx + 1}</span>
                <span className="flex-1 truncate text-gray-700">{item.query}</span>
                <span className="shrink-0 rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-500">
                  {item.count}x
                </span>
              </li>
            ))}
          </ol>
        ) : (
          <div className="flex items-center justify-center h-16 text-sm text-gray-400">No data yet</div>
        )}
      </div>
    </div>
  )
}
