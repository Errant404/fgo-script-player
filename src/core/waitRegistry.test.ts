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

    // Unrelated target returns immediately without deadlocking.
    await registry.awaitChannel('charaMove', 'B')
    expect(settled).toBe(false)

    // Prefix await resolves once settleAll is called.
    const pending = registry.awaitChannel('charaMove')
    registry.settleAll()
    await pending
    expect(settled).toBe(true)
  })

  it('skips waitSeconds and waitTouch immediately when instant is true', async () => {
    const registry = new WaitChannelRegistry()
    await registry.waitSeconds(10, true)
    await registry.waitTouch(true)
  })
})
