'use client'

import React from 'react'
import type { MetricsDaily } from '@cf-rag-kit/api-client'

// ============================================
// MiniLineChart
// ============================================

export function MiniLineChart({
  data,
  lines,
  colors,
  labels,
  yDomain,
  height = 200,
  anomalyPrefix,
  formatY = (v: number) => String(Math.round(v)),
}: {
  data: MetricsDaily[]
  lines: string[]
  colors: Record<string, string>
  labels: Record<string, string>
  yDomain?: [number, number]
  height?: number
  anomalyPrefix?: string
  formatY?: (_v: number) => string
}) {
  const W = 600
  const H = height
  const PAD = { top: 20, right: 20, bottom: 40, left: 50 }
  const cw = W - PAD.left - PAD.right
  const ch = H - PAD.top - PAD.bottom

  const getValue = (d: MetricsDaily, key: string): number | null => {
    const parts = key.split('.')
    let obj: Record<string, unknown> = d as unknown as Record<string, unknown>
    for (const p of parts) {
      if (obj == null || typeof obj !== 'object') return null
      obj = (obj as Record<string, unknown>)[p] as Record<string, unknown>
    }
    return typeof obj === 'number' ? obj : null
  }

  let yMin = yDomain?.[0] ?? Infinity
  let yMax = yDomain?.[1] ?? -Infinity
  if (!yDomain) {
    for (const d of data) {
      for (const key of lines) {
        const v = getValue(d, key)
        if (v != null) {
          yMin = Math.min(yMin, v)
          yMax = Math.max(yMax, v)
        }
      }
    }
    if (yMin === Infinity) { yMin = 0; yMax = 1 }
    const pad = (yMax - yMin) * 0.1 || 1
    yMin = Math.max(0, yMin - pad)
    yMax = yMax + pad
  }

  const xScale = (i: number) => PAD.left + (data.length > 1 ? (i / (data.length - 1)) * cw : cw / 2)
  const yScale = (v: number) => PAD.top + ch - ((v - yMin) / (yMax - yMin)) * ch

  const buildPath = (key: string) => {
    const segments: string[] = []
    let drawing = false
    for (let i = 0; i < data.length; i++) {
      const v = getValue(data[i], key)
      if (v == null) { drawing = false; continue }
      const x = xScale(i)
      const y = yScale(v)
      segments.push(drawing ? `L${x},${y}` : `M${x},${y}`)
      drawing = true
    }
    return segments.join(' ')
  }

  const step = Math.max(1, Math.floor(data.length / 7))
  const xLabels = data.filter((_, i) => i % step === 0 || i === data.length - 1)
  const yTicks = Array.from({ length: 5 }, (_, i) => yMin + ((yMax - yMin) * i) / 4)

  const anomalyDots = anomalyPrefix
    ? data.flatMap((d, i) =>
        d.anomalies
          .filter((a: string) => a.startsWith(anomalyPrefix))
          .map((a: string) => {
            const matchedLine = lines.find((l) => a.endsWith(l.split('.').pop() ?? ''))
            const v = matchedLine ? getValue(d, matchedLine) : null
            return v != null ? { x: xScale(i), y: yScale(v), label: a } : null
          })
          .filter(Boolean) as Array<{ x: number; y: number; label: string }>
      )
    : []

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[400px]">
        {yTicks.map((t, i) => (
          <g key={i}>
            <line x1={PAD.left} y1={yScale(t)} x2={W - PAD.right} y2={yScale(t)} stroke="#e5e7eb" strokeDasharray="4 4" />
            <text x={PAD.left - 6} y={yScale(t) + 4} textAnchor="end" fill="#9ca3af" fontSize={10}>{formatY(t)}</text>
          </g>
        ))}

        {lines.map((key) => (
          <path key={key} d={buildPath(key)} fill="none" stroke={colors[key.split('.').pop() ?? key] ?? '#888'} strokeWidth={1.5} />
        ))}

        {anomalyDots.map((dot, i) => (
          <circle key={i} cx={dot.x} cy={dot.y} r={4} fill="#ef4444" opacity={0.8}>
            <title>{dot.label}</title>
          </circle>
        ))}

        {xLabels.map((d) => {
          const idx = data.indexOf(d)
          return (
            <text key={d.date} x={xScale(idx)} y={H - 8} textAnchor="middle" fill="#9ca3af" fontSize={9}>
              {d.date.slice(5)}
            </text>
          )
        })}
      </svg>

      <div className="flex flex-wrap gap-3 mt-2 px-2">
        {lines.map((key) => {
          const shortKey = key.split('.').pop() ?? key
          return (
            <div key={key} className="flex items-center gap-1.5 text-xs text-gray-400">
              <span className="w-3 h-0.5 rounded" style={{ backgroundColor: colors[shortKey] ?? '#888' }} />
              {labels[shortKey] ?? shortKey}
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ============================================
// StackedBarChart
// ============================================

export function StackedBarChart({
  data,
  keys,
  colors,
  labels,
  height = 200,
}: {
  data: MetricsDaily[]
  keys: string[]
  colors: Record<string, string>
  labels: Record<string, string>
  height?: number
}) {
  const W = 600
  const H = height
  const PAD = { top: 20, right: 20, bottom: 40, left: 50 }
  const cw = W - PAD.left - PAD.right
  const ch = H - PAD.top - PAD.bottom

  const totals = data.map((d) => keys.reduce((s, k) => s + ((d.query_types[k] as number) ?? 0), 0))
  const maxTotal = Math.max(...totals, 1)
  const barW = Math.max(4, Math.min(20, cw / data.length - 2))
  const step = Math.max(1, Math.floor(data.length / 7))

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[400px]">
        {[0, 0.25, 0.5, 0.75, 1].map((pct, i) => {
          const y = PAD.top + ch * (1 - pct)
          return (
            <g key={i}>
              <line x1={PAD.left} y1={y} x2={W - PAD.right} y2={y} stroke="#e5e7eb" strokeDasharray="4 4" />
              <text x={PAD.left - 6} y={y + 4} textAnchor="end" fill="#9ca3af" fontSize={10}>{Math.round(maxTotal * pct)}</text>
            </g>
          )
        })}

        {data.map((d, i) => {
          const x = PAD.left + (i + 0.5) * (cw / data.length) - barW / 2
          let y = PAD.top + ch
          return (
            <g key={d.date}>
              {keys.map((k) => {
                const val = (d.query_types[k] as number) ?? 0
                const h = (val / maxTotal) * ch
                y -= h
                return (
                  <rect key={k} x={x} y={y} width={barW} height={h} fill={colors[k]} rx={1}>
                    <title>{`${d.date} ${labels[k]}: ${val}`}</title>
                  </rect>
                )
              })}
            </g>
          )
        })}

        {data.map((d, i) => {
          if (i % step !== 0 && i !== data.length - 1) return null
          const x = PAD.left + (i + 0.5) * (cw / data.length)
          return (
            <text key={d.date} x={x} y={H - 8} textAnchor="middle" fill="#9ca3af" fontSize={9}>
              {d.date.slice(5)}
            </text>
          )
        })}
      </svg>

      <div className="flex flex-wrap gap-3 mt-2 px-2">
        {keys.map((k) => (
          <div key={k} className="flex items-center gap-1.5 text-xs text-gray-400">
            <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: colors[k] }} />
            {labels[k]}
          </div>
        ))}
      </div>
    </div>
  )
}

// ============================================
// AreaChart
// ============================================

export function AreaChart({
  data,
  valueKey,
  color = '#10b981',
  height = 200,
  anomalyPrefix,
  formatY = (v: number) => `${Math.round(v * 100)}%`,
}: {
  data: MetricsDaily[]
  valueKey: string
  color?: string
  height?: number
  anomalyPrefix?: string
  formatY?: (_v: number) => string
}) {
  const W = 600
  const H = height
  const PAD = { top: 20, right: 20, bottom: 40, left: 50 }
  const cw = W - PAD.left - PAD.right
  const ch = H - PAD.top - PAD.bottom

  const getValue = (d: MetricsDaily): number | null => {
    const parts = valueKey.split('.')
    let obj: Record<string, unknown> = d as unknown as Record<string, unknown>
    for (const p of parts) {
      if (obj == null || typeof obj !== 'object') return null
      obj = (obj as Record<string, unknown>)[p] as Record<string, unknown>
    }
    return typeof obj === 'number' ? obj : null
  }

  const xScale = (i: number) => PAD.left + (data.length > 1 ? (i / (data.length - 1)) * cw : cw / 2)
  const yScale = (v: number) => PAD.top + ch - v * ch

  const linePoints: string[] = []
  const areaDown: string[] = []
  let started = false
  for (let i = 0; i < data.length; i++) {
    const v = getValue(data[i])
    if (v == null) { started = false; continue }
    const x = xScale(i)
    const y = yScale(v)
    linePoints.push(started ? `L${x},${y}` : `M${x},${y}`)
    areaDown.push(started ? `L${x},${y}` : `M${x},${y}`)
    started = true
  }

  let areaPath = ''
  if (areaDown.length > 0) {
    const lastValidIdx = data.length - 1 - [...data].reverse().findIndex((d) => getValue(d) != null)
    const firstValidIdx = data.findIndex((d) => getValue(d) != null)
    areaPath = areaDown.join(' ') +
      `L${xScale(lastValidIdx)},${PAD.top + ch}` +
      `L${xScale(firstValidIdx)},${PAD.top + ch}Z`
  }

  const step = Math.max(1, Math.floor(data.length / 7))

  const anomalyDots = anomalyPrefix
    ? data.flatMap((d, i) => {
        if (!d.anomalies.some((a: string) => a.startsWith(anomalyPrefix))) return []
        const v = getValue(d)
        return v != null ? [{ x: xScale(i), y: yScale(v), date: d.date }] : []
      })
    : []

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[400px]">
        {[0, 0.25, 0.5, 0.75, 1].map((pct, i) => {
          const y = PAD.top + ch * (1 - pct)
          return (
            <g key={i}>
              <line x1={PAD.left} y1={y} x2={W - PAD.right} y2={y} stroke="#e5e7eb" strokeDasharray="4 4" />
              <text x={PAD.left - 6} y={y + 4} textAnchor="end" fill="#9ca3af" fontSize={10}>{formatY(pct)}</text>
            </g>
          )
        })}

        {areaPath && <path d={areaPath} fill={color} opacity={0.15} />}
        <path d={linePoints.join(' ')} fill="none" stroke={color} strokeWidth={1.5} />

        {anomalyDots.map((dot, i) => (
          <circle key={i} cx={dot.x} cy={dot.y} r={4} fill="#ef4444" opacity={0.8}>
            <title>{`${dot.date} anomaly`}</title>
          </circle>
        ))}

        {data.map((d, i) => {
          if (i % step !== 0 && i !== data.length - 1) return null
          return (
            <text key={d.date} x={xScale(i)} y={H - 8} textAnchor="middle" fill="#9ca3af" fontSize={9}>
              {d.date.slice(5)}
            </text>
          )
        })}
      </svg>
    </div>
  )
}
