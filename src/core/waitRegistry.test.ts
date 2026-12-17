import { describe, expect, it } from 'vitest'
import { WaitChannelRegistry } from './waitRegistry.ts'

describe('WaitChannelRegistry', () => {
  it('awaits matching hierarchical channels and settles on settleAll', async () => {
    const registry = new WaitChannelRegistry()
    let settled = false
    let resolveFn!: () => void
    const promise = new Promise<void>((r) => {
      resolveFn = r
    })

    registry.register(
      'charaMove',
      {
        promise,
        settleNow: () => {
          settled = true
          resolveFn()
        },
      },
      'A',
    )

    expect(registry.hasActiveChannel('charaMove')).toBe(true)
    expect(registry.hasActiveChannel('charaMove', 'A')).toBe(true)
    expect(registry.hasActiveChannel('charaMove', 'B')).toBe(false)
    expect(registry.listActiveChannels()).toEqual([
      { channel: 'charaMove', target: 'A' },
    ])

    // Unrelated target returns immediately without deadlocking.
    await registry.awaitChannel('charaMove', 'B')
    expect(settled).toBe(false)

    // Prefix await resolves once settleAll is called.
    const pending = registry.awaitChannel('charaMove')
    registry.settleAll()
    await pending
    expect(settled).toBe(true)
    expect(registry.listActiveChannels()).toEqual([])
  })

  it('supports 3-argument hierarchical matching and instant channel settlement', async () => {
    const registry = new WaitChannelRegistry()
    let settledA = false
    let settledB = false
    let resolveA!: () => void
    let resolveB!: () => void

    registry.register(
      'charaEffect',
      {
        promise: new Promise<void>((r) => {
          resolveA = r
        }),
        settleNow: () => {
          settledA = true
          resolveA()
        },
      },
      'C',
      'bit_talk_21',
    )
    registry.register(
      'charaEffect',
      {
        promise: new Promise<void>((r) => {
          resolveB = r
        }),
        settleNow: () => {
          settledB = true
          resolveB()
        },
      },
      'C',
      'bit_talk_36',
    )

    // Instant await on specific subTarget settles only that entry.
    await registry.awaitChannel('charaEffect', 'C', 'bit_talk_21', undefined, true)
    expect(settledA).toBe(true)
    expect(settledB).toBe(false)

    // AbortSignal settles remaining matching entries.
    const ac = new AbortController()
    const waiting = registry.awaitChannel('charaEffect', 'C', undefined, ac.signal)
    ac.abort()
    await waiting
    expect(settledB).toBe(true)
  })

  it('tracks pending touch waiters and skips immediately when instant is true', async () => {
    const registry = new WaitChannelRegistry()
    await registry.waitSeconds(10, true)
    await registry.waitTouch(true)

    expect(registry.hasPendingTouch()).toBe(false)
    const touchPromise = registry.waitTouch(false)
    expect(registry.hasPendingTouch()).toBe(true)
    registry.notifyTouch()
    await touchPromise
    expect(registry.hasPendingTouch()).toBe(false)
  })
})
