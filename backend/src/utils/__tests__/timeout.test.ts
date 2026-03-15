import { describe, it, expect } from 'vitest'
import { withTimeout, TimeoutError } from '../timeout'

describe('withTimeout', () => {
  it('resolves when promise completes within timeout', async () => {
    const result = await withTimeout(Promise.resolve('ok'), 1000, 'test-op')
    expect(result).toBe('ok')
  })

  it('throws TimeoutError when promise exceeds timeout', async () => {
    const slow = new Promise((resolve) => setTimeout(resolve, 500))
    await expect(withTimeout(slow, 50, 'slow-test')).rejects.toThrow(TimeoutError)
  })
})
