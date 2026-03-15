'use client'

import React, { useState } from 'react'
import { Loader2, TrendingUp, Clock, Shield, Database, AlertTriangle } from 'lucide-react'
import { MiniLineChart, StackedBarChart, AreaChart } from './MetricsCharts'
import type { MetricsDaily, MetricsRange, MetricsResponse } from '@cf-rag-kit/api-client'

// ============================================
// Constants
// ============================================

const RANGE_OPTIONS: { value: MetricsRange; label: string }[] = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
]

const LATENCY_COLORS: Record<string, string> = {
  embedding_p50: '#10b981',
  embedding_p95: '#6ee7b4',
  retrieval_p50: '#3b82f6',
  retrieval_p95: '#93c5fd',
  generation_p50: '#f59e0b',
  generation_p95: '#fcd34d',
}

const QUALITY_COLORS: Record<string, string> = {
  avg_groundedness: '#10b981',
  avg_auto_score: '#3b82f6',
  avg_feedback_score: '#f59e0b',
}

const QUERY_TYPE_COLORS: Record<string, string> = {
  simple: '#10b981',
  complex: '#3b82f6',
  'general-knowledge': '#f59e0b',
  guardrails_blocked: '#ef4444',
}

const QUERY_TYPE_LABELS: Record<string, string> = {
  simple: 'Simple',
  complex: 'Complex',
  'general-knowledge': 'General Knowledge',
  guardrails_blocked: 'Blocked',
}

// ============================================
// StatCard
// ============================================

function StatCard({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 flex flex-col gap-1.5">
      <div className="flex items-center gap-2 text-gray-400">
        {icon}
        <span className="text-xs">{label}</span>
      </div>
      <div className="text-2xl font-semibold text-gray-900">{value}</div>
      {sub && <div className="text-xs text-gray-400">{sub}</div>}
    </div>
  )
}

// ============================================
// MetricsPage props
// ============================================

export interface MetricsPageProps {
  /** Fetch function that accepts a range and returns MetricsResponse */
  fetchMetrics: (range: MetricsRange) => Promise<MetricsResponse>
}

// ============================================
// MetricsPage
// ============================================

export function MetricsPage({ fetchMetrics }: MetricsPageProps) {
  const [range, setRange] = useState<MetricsRange>('30d')
  const [data, setData] = useState<MetricsResponse | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  React.useEffect(() => {
    setIsLoading(true)
    setError(null)
    fetchMetrics(range)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load metrics'))
      .finally(() => setIsLoading(false))
  }, [range, fetchMetrics])

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-red-500 text-center">
        Failed to load metrics data
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Header + range selector */}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-gray-900">Trend Analysis</h2>
        <div className="flex gap-1 rounded-lg border border-gray-200 p-0.5">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              onClick={() => setRange(opt.value)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                range === opt.value
                  ? 'bg-gray-200 text-gray-900'
                  : 'text-gray-400 hover:text-gray-600'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading || !data ? (
        <div className="flex items-center justify-center py-20">
          <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
        </div>
      ) : (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              icon={<TrendingUp className="h-4 w-4" />}
              label="Total Queries"
              value={data.summary.total_queries.toLocaleString()}
              sub={`Last ${range.replace('d', ' days')}`}
            />
            <StatCard
              icon={<Clock className="h-4 w-4" />}
              label="Avg Latency"
              value={data.summary.avg_latency_ms != null ? `${data.summary.avg_latency_ms}ms` : '-'}
            />
            <StatCard
              icon={<Shield className="h-4 w-4" />}
              label="Avg Groundedness"
              value={data.summary.avg_groundedness != null ? data.summary.avg_groundedness.toFixed(2) : '-'}
            />
            <StatCard
              icon={<Database className="h-4 w-4" />}
              label="Cache Hit Rate"
              value={data.summary.cache_hit_rate != null ? `${(data.summary.cache_hit_rate * 100).toFixed(0)}%` : '-'}
            />
          </div>

          {/* Charts 2x2 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Latency trend */}
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-gray-400" />
                <span className="text-sm font-medium text-gray-700">Latency Trend</span>
                {data.daily.some((d: MetricsDaily) => d.anomalies.some((a: string) => a.startsWith('latency'))) && (
                  <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
                )}
              </div>
              <MiniLineChart
                data={data.daily}
                lines={[
                  'latency.embedding_p50', 'latency.embedding_p95',
                  'latency.retrieval_p50', 'latency.retrieval_p95',
                  'latency.generation_p50', 'latency.generation_p95',
                ]}
                colors={LATENCY_COLORS}
                labels={{
                  embedding_p50: 'Embed P50',
                  embedding_p95: 'Embed P95',
                  retrieval_p50: 'Retrieval P50',
                  retrieval_p95: 'Retrieval P95',
                  generation_p50: 'Gen P50',
                  generation_p95: 'Gen P95',
                }}
                anomalyPrefix="latency"
                formatY={(v) => `${Math.round(v)}ms`}
              />
            </div>

            {/* Quality trend */}
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-gray-400" />
                <span className="text-sm font-medium text-gray-700">Quality Trend</span>
                {data.daily.some((d: MetricsDaily) => d.anomalies.some((a: string) => a.startsWith('quality'))) && (
                  <AlertTriangle className="h-3.5 w-3.5 text-red-400" />
                )}
              </div>
              <MiniLineChart
                data={data.daily}
                lines={[
                  'quality.avg_groundedness',
                  'quality.avg_auto_score',
                  'quality.avg_feedback_score',
                ]}
                colors={QUALITY_COLORS}
                labels={{
                  avg_groundedness: 'Groundedness',
                  avg_auto_score: 'Auto Score',
                  avg_feedback_score: 'Feedback',
                }}
                yDomain={[0, 5]}
                anomalyPrefix="quality"
                formatY={(v) => v.toFixed(1)}
              />
            </div>

            {/* Cache efficiency */}
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-gray-400" />
                <span className="text-sm font-medium text-gray-700">Cache Efficiency</span>
              </div>
              <AreaChart
                data={data.daily}
                valueKey="cache.hit_rate"
                color="#10b981"
                anomalyPrefix="cache"
              />
            </div>

            {/* Query type distribution */}
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-gray-400" />
                <span className="text-sm font-medium text-gray-700">Query Type Distribution</span>
              </div>
              <StackedBarChart
                data={data.daily}
                keys={['simple', 'complex', 'general-knowledge', 'guardrails_blocked']}
                colors={QUERY_TYPE_COLORS}
                labels={QUERY_TYPE_LABELS}
              />
            </div>
          </div>
        </>
      )}
    </div>
  )
}
