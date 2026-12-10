import { afterEach, describe, expect, it, vi } from 'vitest'

import { withSpinner } from '../../../src/lib/shared/spinner.js'

afterEach(() => {
  vi.restoreAllMocks()
})

/* stderr is not a TTY under vitest, so these exercise the pass-through path. */
describe('withSpinner', () => {
  it('returns the task result', async () => {
    await expect(withSpinner('working', async () => 42)).resolves.toBe(42)
  })

  it('propagates task errors', async () => {
    await expect(
      withSpinner('working', async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')
  })

  it('is a pass-through in quiet mode', async () => {
    await expect(withSpinner('working', async () => 'ok', { quiet: true })).resolves.toBe('ok')
  })

  it('renders sanitized progress and clears it on an interactive stderr', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY')
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      Object.defineProperty(process.stderr, 'isTTY', { value: true, configurable: true })
      await expect(withSpinner('\u001B[31mworking', async () => 'ok')).resolves.toBe('ok')
      const output = write.mock.calls.map(call => String(call[0])).join('')
      expect(output).toContain('working')
      expect(output).not.toContain('\u001B[31m')
      expect(output).toContain('\u001B[2K')
    } finally {
      if (descriptor) Object.defineProperty(process.stderr, 'isTTY', descriptor)
      else delete (process.stderr as { isTTY?: boolean }).isTTY
    }
  })
})

describe('withSpinner pause and resume', () => {
  it('clears the spinner while the task prompts, then shows it again', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process.stderr, 'isTTY')
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      Object.defineProperty(process.stderr, 'isTTY', { value: true, configurable: true })
      await withSpinner('working', async spinner => {
        spinner.pause()
        const paused = write.mock.calls.length
        await new Promise(resolve => setTimeout(resolve, 200))
        expect(write.mock.calls.length).toBe(paused)
        expect(String(write.mock.calls.at(-1)?.[0])).toContain('\u001B[2K')
        spinner.resume()
        expect(write.mock.calls.length).toBe(paused + 1)
      })
    } finally {
      if (descriptor) Object.defineProperty(process.stderr, 'isTTY', descriptor)
      else delete (process.stderr as { isTTY?: boolean }).isTTY
    }
  })

  it('gives quiet tasks a spinner handle that does nothing', async () => {
    await expect(
      withSpinner(
        'working',
        async spinner => {
          spinner.pause()
          spinner.resume()
          return 'ok'
        },
        { quiet: true }
      )
    ).resolves.toBe('ok')
  })
})
