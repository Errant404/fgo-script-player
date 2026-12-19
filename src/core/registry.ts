import type { CommandGapDeclaration, CommandHandler } from './types.ts'
export type { CommandGapDeclaration }

/**
 * Plugin registry for FGO script commands.
 *
 * Each command lives in its own file under `src/commands/<cmd>.ts` and calls
 * `registerCommand(...)` at module evaluation time (loaded via Vite's eager
 * `import.meta.glob` in `src/commands/index.ts`), avoiding merge conflicts
 * when multiple developers implement commands in parallel.
 */
class CommandRegistry {
  private readonly handlers = new Map<string, CommandHandler>()

  register(handler: CommandHandler): void {
    this.handlers.set(handler.name, handler)
  }

  get(name: string): CommandHandler | undefined {
    return this.handlers.get(name)
  }

  has(name: string): boolean {
    return this.handlers.has(name)
  }

  listNames(): string[] {
    return Array.from(this.handlers.keys()).sort()
  }

  unregister(name: string): boolean {
    return this.handlers.delete(name)
  }
}

export const commandRegistry = new CommandRegistry()

export function registerCommand(handler: CommandHandler): CommandHandler {
  commandRegistry.register(handler)
  return handler
}

/**
 * Resolves a command handler's declared per-command gap (unimplemented / degraded)
 * for either static script analysis or runtime execution fallback.
 */
export function resolveCommandGap(
  handler: CommandHandler,
  args: string[] = [],
): CommandGapDeclaration | null {
  const inspected = handler.inspectGap?.(args)
  if (inspected) return inspected
  if (!handler.gapLevel) return null
  return {
    level: handler.gapLevel,
    reason:
      handler.gapReason ??
      handler.description ??
      `[${handler.name}] is ${handler.gapLevel}`,
  }
}
