import { describe, it, expect } from 'vitest'
import { parseSSELine } from '../ai'

describe('parseSSELine', () => {
  it('parses token events', () => {
    // Backend emits { type: 'token', token: '<chunk>' } — field is 'token' not 'content'
    const result = parseSSELine('data: {"type":"token","token":"hello"}')
    expect(result).toEqual({ type: 'token', token: 'hello' })
  })

  it('parses done events', () => {
    const result = parseSSELine('data: {"type":"done","answer":"full response"}')
    expect(result).toEqual({ type: 'done', answer: 'full response' })
  })

  it('returns null for empty lines', () => {
    expect(parseSSELine('')).toBeNull()
    expect(parseSSELine(': keep-alive')).toBeNull()
  })
})
