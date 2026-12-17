import fs from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * Dev-only middleware that serves local JP corpus scripts from
 * `.corpus-cache/JP/scripts/<scriptId>.txt` at `/__corpus/JP/<scriptId>.txt`
 * for fast deterministic E2E verification. Production builds fall back to
 * Atlas Academy static CDN (`https://static.atlasacademy.io/...`).
 */
function jpCorpusMiddleware(): Plugin {
  const candidates = [
    path.resolve(import.meta.dirname, '.corpus-cache/JP/scripts'),
    path.resolve(
      import.meta.dirname,
      '../../fgo-script-player/.corpus-cache/JP/scripts',
    ),
  ]
  const jpCorpusDir = candidates.find((dir) => fs.existsSync(dir)) ?? null

  return {
    name: 'fgo-jp-corpus-middleware',
    configureServer(server) {
      server.middlewares.use('/__corpus/JP/', (req, res, next) => {
        if (!jpCorpusDir || !req.url) {
          next()
          return
        }
        const cleanName = path.basename(req.url.split('?')[0])
        if (!/^[0-9A-Za-z_-]+\.txt$/.test(cleanName)) {
          res.statusCode = 400
          res.end('Invalid script filename')
          return
        }
        const filePath = path.join(jpCorpusDir, cleanName)
        if (!fs.existsSync(filePath)) {
          res.statusCode = 404
          res.end('Script not found in local JP corpus cache')
          return
        }
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        fs.createReadStream(filePath).pipe(res)
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), jpCorpusMiddleware()],
})
