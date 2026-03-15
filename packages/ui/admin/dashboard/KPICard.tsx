'use client'

import React from 'react'

export interface KPICardProps {
  title: string
  value: string
  sub?: string
  icon: React.ElementType
  accent?: string
}

export function KPICard({ title, value, sub, icon: Icon, accent }: KPICardProps) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex items-start justify-between">
        <p className="text-sm text-gray-500">{title}</p>
        <span className={`rounded-lg p-1.5 ${accent ?? 'bg-gray-100'}`}>
          <Icon className="h-4 w-4 text-gray-500" />
        </span>
      </div>
      <p className="mt-3 text-2xl font-bold tracking-tight text-gray-900">{value}</p>
      {sub && <p className="mt-1 text-xs text-gray-400">{sub}</p>}
    </div>
  )
}
