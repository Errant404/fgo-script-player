import type { WaitHandle } from './types.ts'

interface RegisteredWaitEntry {
  channel: string
  target?: string
  subTarget?: string
  handle: WaitHandle
}

/**
 * Hierarchical wait-channel registry supporting `[wait <channel> [target] [subTarget]]`
 * and instant settle/skip during `?step=N` seek or user skip.
 */
export class WaitChannelRegistry {
  private readonly entries = new Set<RegisteredWaitEntry>()
  private touchResolvers: Array<() => void> = []

  register(
    channel: string,
    handleOrPromise: WaitHandle | Promise<void>,
    target?: string,
    subTarget?: string,
  ): void {
    const handle: WaitHandle =
      'promise' in handleOrPromise
        ? handleOrPromise
        : {
            promise: handleOrPromise,
            settleNow: () => {},
          }

    const entry: RegisteredWaitEntry = {
      channel,
      target,
      subTarget,
      handle,
    }
    this.entries.add(entry)
    void handle.promise.finally(() => {
      this.entries.delete(entry)
    })
  }

  hasActiveChannel(
    channel: string,
    target?: string,
    subTarget?: string,
  ): boolean {
    for (const entry of this.entries) {
      if (entry.channel !== channel) continue
      if (target !== undefined && entry.target !== target) continue
      if (subTarget !== undefined && entry.subTarget !== subTarget) continue
      return true
    }
    return false
  }

  hasPendingTouch(): boolean {
    return this.touchResolvers.length > 0
  }

  listActiveChannels(): Array<{
    channel: string
    target?: string
    subTarget?: string
  }> {
    return Array.from(this.entries, (entry) => ({
      channel: entry.channel,
      ...(entry.target !== undefined ? { target: entry.target } : {}),
      ...(entry.subTarget !== undefined ? { subTarget: entry.subTarget } : {}),
    }))
  }

  settleChannel(channel: string, target?: string, subTarget?: string): void {
    for (const entry of Array.from(this.entries)) {
      if (entry.channel !== channel) continue
      if (target !== undefined && entry.target !== target) continue
      if (subTarget !== undefined && entry.subTarget !== subTarget) continue
      this.entries.delete(entry)
      entry.handle.settleNow()
    }
  }

  async awaitChannel(
    channel: string,
    target?: string,
    subTarget?: string,
    signal?: AbortSignal,
    instant = false,
  ): Promise<void> {
    if (instant) {
      this.settleChannel(channel, target, subTarget)
      return
    }
    if (signal?.aborted) return

    const matching: RegisteredWaitEntry[] = []
    for (const entry of this.entries) {
      if (entry.channel !== channel) continue
      if (target !== undefined && entry.target !== target) continue
      if (subTarget !== undefined && entry.subTarget !== subTarget) continue
      matching.push(entry)
    }

    if (matching.length === 0) {
      return
    }

    const allDone = Promise.all(matching.map((e) => e.handle.promise)).then(
      () => undefined,
    )

    if (!signal) {
      await allDone
      return
    }

    await new Promise<void>((resolve) => {
      const onAbort = () => {
        for (const entry of matching) {
          entry.handle.settleNow()
        }
        resolve()
      }
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
      void allDone.finally(() => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      })
    })
  }

  waitSeconds(sec: number, instant: boolean, signal?: AbortSignal): Promise<void> {
    const safeSec = Number.isFinite(sec) ? Math.max(0, sec) : 0
    if (instant || safeSec <= 0 || signal?.aborted) {
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }, safeSec * 1000)

      const onAbort = () => {
        clearTimeout(timer)
        resolve()
      }
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  waitTouch(instant: boolean, signal?: AbortSignal): Promise<void> {
    if (instant || signal?.aborted) {
      return Promise.resolve()
    }
    return new Promise<void>((resolve) => {
      const done = () => {
        signal?.removeEventListener('abort', done)
        this.touchResolvers = this.touchResolvers.filter((fn) => fn !== done)
        resolve()
      }
      this.touchResolvers.push(done)
      signal?.addEventListener('abort', done, { once: true })
    })
  }

  notifyTouch(): void {
    const resolvers = this.touchResolvers.splice(0)
    for (const resolve of resolvers) {
      resolve()
    }
  }

  settleAll(): void {
    for (const entry of Array.from(this.entries)) {
      entry.handle.settleNow()
    }
    this.entries.clear()
    this.notifyTouch()
  }
}
