import { registerCommand } from '../core/registry.ts'

function awaitWithAbort(
  promise: Promise<void>,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      resolve()
    }
    signal.addEventListener('abort', onAbort, { once: true })
    void promise.finally(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    })
  })
}

/**
 * Command: `[wait <channel> [target] [subTarget]]`
 *
 * ## JP Corpus Specification (8,897 JP scripts scanned)
 * - **Coverage**: 8,793 / 8,897 JP scripts (98.8%), 89,579 total occurrences
 *   (88,947 standalone lines + 632 inline occurrences inside dialogue lines).
 * - **Case**: Strictly lowercase `wait` across all 89,579 hits.
 * - **Arity distribution**:
 *   - 1-arg `[wait <channel>]`: 83,645 hits (e.g. `[wait fade]`, `[wait wipe]`, `[wait touch]`, `[wait camera]`, `[wait charaMove]`, `[wait se]`).
 *   - 2-arg `[wait <channel> <target>]`: 5,843 hits (e.g. `[wait se ad1]`, `[wait charaMove F]`, `[wait charaCrossFade A]`, `[wait time 3]`, `[wait fastPlayDraw 1.0]`).
 *   - 3-arg `[wait <channel> <target> <subTarget>]`: 91 hits (`[wait charaEffect C bit_talk_21]` x53, `[wait charaSpecialEffect C flashErasure]` x37, `[wait charaBackEffect E bit_talk_11]` x1).
 *
 * ## Wait Channels (54 distinct channels observed in JP corpus)
 * - **Global transitions / camera / overlays**: `fade` (56,251), `wipe` (22,014),
 *   `communicationChara` (1,718), `mask` (1,011), `camera` (819), `scene` (206),
 *   `flash` (59), `distortion` (21), `specialEffect` (10), `cameraRoll` (9),
 *   `subRenderMove` (8), `backEffectStart` (7), `backEffect` (5), `subCamera` (4),
 *   `stretch` (4), `blur` (3), `subStretch` (2), `subRenderMoveFSSideR` (1),
 *   `subRenderMoveFSSideL` (1), `blurOff` (1), `subRenderMoveScale` (1).
 * - **Character / slot-scoped channels** (1-arg awaits any active slot on the channel;
 *   2-arg awaits a specific slot; 3-arg awaits slot + specific effect):
 *   `charaSpecialEffect` (1,606), `charaMove` (1,385), `charaCrossFade` (1,227),
 *   `fsmObjFinished` (401), `charaChange` (322), `charaEffect` (155),
 *   `charaCut` (72), `charaFadeTimeLoop` (53), `charaFade` (40),
 *   `charaEffectStart` (24), `equipSet` (17), `charaMoveReturn` (9),
 *   `imageSet` (5), `charaMoveScale` (5), `advPlayAnimator` (5),
 *   `charaRollMoveEx` (2), `charaBackEffect` (1), `charaRollMove` (1),
 *   `imageChange` (1).
 * - **Audio channels**: `se` (736: 4x 1-arg + 732x `[wait se <seId>]`),
 *   `tVoice` (296), `voice` (100, `[wait voice <voiceId>]`), `cueSe` (2).
 * - **Visual effects**: `fowardEffect` (342), `effect` (180),
 *   `insertionAnimationStart` (16), `insertionAnimationEnd` (16),
 *   `effectStart` (14), `fowardEffectStart` (11), `effectmessage` (1).
 * - **Built-in pacing / input channels**:
 *   - `touch` (334): suspends execution until user click/tap/advance input.
 *   - `time` (20): wall-clock delay `[wait time <sec>]` (e.g. `0.3`, `1`, `2`, `3`; no duration clamp).
 *   - `fastPlayDraw` (25): `[wait fastPlayDraw <sec>]` (all `1.0` in corpus; awaits channel if registered, otherwise waits exact `<sec>`).
 *
 * ## Semantics
 * - Awaits all currently active wait handles matching `(channel, target?, subTarget?)`.
 *   Omitting `target` or `subTarget` awaits every active handle under that prefix.
 * - If no active operation is registered for the channel (already completed or producer
 *   command not active), resolves immediately without deadlocking.
 * - During seek / fast-forward (`ctx.instant === true`), settles matching active waits
 *   and skips wall-clock timers and touch waits immediately.
 * - Honors exact script durations with zero artificial clamps.
 *
 * ## Classic Real JP Script Examples
 * - `JP/0100000010:L13`, `L41`, `L61` (Part 1 Fuyuki Prologue — `[wait fade]`, `[wait se ad1]`)
 * - `JP/0200011410:L247`, `L503` (Part 1.5 Shinjuku — inline `[wait charaMove F]` & `[wait charaMove D]`)
 * - `JP/0300080110:L46`, `L53` (Part 2 Lostbelt — standalone `[wait touch]`)
 * - `JP/0400020240:L588`, `L590` (Ordeal Call — `[wait charaCrossFade F]`, `[wait fastPlayDraw 1.0]`)
 * - `JP/9140030130:L25` (Interlude — `[wait time 3]`)
 * - `JP/9400090211:L229`, `L230`, `L231` (Event — `[wait se ba5]`, `[wait charaSpecialEffect F flashErasure]`, `[wait time 0.3]`)
 */
export const waitCommand = registerCommand({
  name: 'wait',
  description:
    'Waits for an active transition, audio, animation channel, timer, or user touch.',
  async execute(ctx, args) {
    const channel = args[0]
    if (!channel) return

    const target = args[1]
    const subTarget = args[2]

    if (channel === 'time') {
      const sec = Number.parseFloat(target ?? '0')
      if (Number.isFinite(sec) && sec > 0) {
        await ctx.waitSeconds(sec, ctx.signal)
      }
      return
    }

    if (channel === 'touch') {
      await ctx.waitTouch(ctx.signal)
      return
    }

    if (channel === 'fastPlayDraw') {
      const sec = Number.parseFloat(target ?? '0')
      const tasks: Promise<void>[] = [
        ctx.awaitWait('fastPlayDraw', target, subTarget, ctx.signal),
      ]
      if (Number.isFinite(sec) && sec > 0) {
        tasks.push(ctx.waitSeconds(sec, ctx.signal))
      }
      await Promise.all(tasks)
      return
    }

    await ctx.awaitWait(channel, target, subTarget, ctx.signal)

    if (
      channel === 'fade' &&
      !ctx.instant &&
      !ctx.signal.aborted &&
      ctx.stage?.getFadeState().active
    ) {
      await awaitWithAbort(ctx.stage.waitFade(), ctx.signal)
    }
  },
})
