import type { CommandHandler } from './types.ts'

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
