import { describe, it, expect } from 'vitest'
import { isContextDependentQuery, extractTagFilter } from '../nlp'

describe('isContextDependentQuery', () => {
  it('detects follow-up queries', () => {
    expect(isContextDependentQuery('tell me more about it')).toBe(true)
    expect(isContextDependentQuery('what is Cloudflare Workers')).toBe(false)
  })
})

describe('extractTagFilter (stub)', () => {
  it('returns empty array by default', () => {
    expect(extractTagFilter('articles tagged javascript')).toEqual([])
  })
})
