'use client'

import type { ToolSelectionTraceData } from '../types'

interface Props {
  trace: ToolSelectionTraceData
}

export function ToolSelectionTrace({ trace }: Props) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="font-medium">Selected Tool:</span>
        <span className="rounded bg-blue-100 px-2 py-0.5 text-sm text-blue-800">
          {trace.selected_tool}
        </span>
      </div>
      {trace.alternative && (
        <div className="text-sm text-gray-500">Alternative: {trace.alternative}</div>
      )}
      {trace.confidence != null && (
        <div className="text-sm">Confidence: {(trace.confidence * 100).toFixed(0)}%</div>
      )}
      {trace.reason && (
        <div className="text-sm text-gray-600">{trace.reason}</div>
      )}
    </div>
  )
}
