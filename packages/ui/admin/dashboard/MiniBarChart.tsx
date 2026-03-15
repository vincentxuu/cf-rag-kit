'use client'

import React from 'react'

export interface BarEntry {
  label: string
  value: number
  display: string
}

export interface MiniBarChartProps {
  title: string
  bars: BarEntry[]
  color?: string
}

export function MiniBarChart({ title, bars, color = 'bg-blue-400' }: MiniBarChartProps) {
  const max = Math.max(...bars.map((b) => b.value), 1)
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <h2 className="mb-5 text-sm font-semibold text-gray-900">{title}</h2>
      {bars.length > 0 ? (
        <div className="flex items-end gap-2 h-32">
          {bars.map((b) => (
            <div key={b.label} className="flex flex-1 flex-col items-center gap-1.5">
              <span className="text-xs font-medium text-gray-500">{b.display}</span>
              <div
                className={`w-full rounded-t-md min-h-[4px] transition-all ${color}`}
                style={{ height: `${Math.max(4, (b.value / max) * 96)}px` }}
              />
              <span className="text-[10px] text-gray-400 truncate w-full text-center">{b.label}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex items-center justify-center h-32 text-sm text-gray-400">No data yet</div>
      )}
    </div>
  )
}
