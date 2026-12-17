/**
 * Auto-registers every command module under `src/commands/<cmd>.ts`.
 *
 * Using Vite's eager `import.meta.glob` allows parallel developers to add
 * independent `src/commands/<cmd>.ts` files with zero merge conflicts here.
 */
import.meta.glob(['./*.ts', '!./*.test.ts', '!./index.ts'], { eager: true })
