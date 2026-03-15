import { describe, it, expect } from 'vitest'
import { scoreToRank } from '../rank'

describe('scoreToRank', () => {
  it('maps 0 to free tier', () => expect(scoreToRank(0)).toBe('free'))
  it('maps 20 to starter tier', () => expect(scoreToRank(20)).toBe('starter'))
  it('maps 70 to pro tier', () => expect(scoreToRank(70)).toBe('pro'))
  it('maps 100 to enterprise tier', () => expect(scoreToRank(100)).toBe('enterprise'))
  it('maps 19 to free tier', () => expect(scoreToRank(19)).toBe('free'))
  it('maps 99 to pro tier', () => expect(scoreToRank(99)).toBe('pro'))
})
