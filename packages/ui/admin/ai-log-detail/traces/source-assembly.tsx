'use client'

import type { SourceAssemblyTraceData } from '../types'

interface Props {
  trace: SourceAssemblyTraceData
}

export function SourceAssemblyTrace({ trace }: Props) {
  return (
    <div className="space-y-2">
      <div className="text-sm">
        Input: <strong>{trace.input_count}</strong> → Selected: <strong>{trace.selected_count}</strong>
      </div>
      {trace.popularity_weight != null && (
        <div className="text-sm text-gray-500">
          Popularity weight: {trace.popularity_weight}
        </div>
      )}
      {trace.sources && trace.sources.length > 0 && (
        <div className="text-sm text-gray-600">
          Sources: {trace.sources.join(', ')}
        </div>
      )}
    </div>
  )
}
