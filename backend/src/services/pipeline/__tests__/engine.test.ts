import { describe, it, expect } from 'vitest'
import { STEP_REGISTRY } from '../registry'

describe('STEP_REGISTRY', () => {
  it('contains exactly 14 steps', () => {
    expect(Object.keys(STEP_REGISTRY).length).toBe(14)
  })

  it('source-assembly step exists (renamed from popularity-rerank)', () => {
    expect(STEP_REGISTRY['source-assembly']).toBeDefined()
    expect((STEP_REGISTRY as Record<string, unknown>)['popularity-rerank']).toBeUndefined()
  })
})
