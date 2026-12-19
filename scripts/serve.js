import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createHandler } from '../api/work.js'
import { providerSettings } from '../lib/accounts.js'
import { settings } from '../lib/config.js'
import { store } from '../lib/storage.js'
import deployment from '../vercel.json' with { type: 'json' }

const headers = Object.fromEntries(deployment.headers[0].headers.map(({ key, value }) => [key, value]))
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  // The pdf.js worker is emitted as an ES module.
  '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
}
export async function launch(env = process.env) {
  const config = settings(env)
  config.auth = providerSettings(env)
  if (config.hosted) throw Error('The development server requires local storage.')
  const database = store(config)
  database.sweepDisk()
  const timer = setInterval(() => database.sweepDisk(), 3600000).unref()
  const work = createHandler(config, { database })
  const server = createServer(async (req, res) => {
    for (const [key, value] of Object.entries(headers)) res.setHeader(key, value)
    const path = req.url.split('?')[0]
    if (path === '/api/work') return work(req, res)
    const file = ['/', '/auth/callback', '/auth/confirm'].includes(path) ? '/index.html' : path
    if (req.method === 'GET' && /^\/(assets\/)?[\w.-]+$/.test(file) && mime[extname(file)]) {
      try {
        const bytes = await readFile(join('dist', file))
        res.writeHead(200, { 'Content-Type': mime[extname(file)] })
        return res.end(bytes)
      } catch {
        /* No fallback to the source tree. */
      }
    }
    res.writeHead(404)
    res.end()
  })
  server.on('close', () => clearInterval(timer))
  await new Promise((resolve, reject) =>
    server.once('error', reject).listen(Number(env.PORT || 3000), '127.0.0.1', resolve),
  )
  config.origin = 'http://127.0.0.1:' + server.address().port
  return { origin: config.origin, server, config }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { origin } = await launch()
  console.log('SealByte is listening on ' + origin)
}
