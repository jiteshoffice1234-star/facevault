// Backend API smoke tests. Run: npm run test (backend/).
// Spawns the real server on a random port and hits it with fetch - no test
// framework dependencies, node:test only.
import { test, before, after } from 'node:test'
import assert from 'node:assert'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PORT = 3000 + Math.floor(Math.random() * 900)
const BASE = `http://127.0.0.1:${PORT}`
let child

before(async () => {
  child = spawn(process.execPath, ['--env-file-if-exists=.env', path.join(__dirname, '..', 'src', 'server.js')], {
    env: { ...process.env, PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout.on('data', () => {})
  child.stderr.on('data', () => {})
  // Wait until the server answers /api/health (max ~10s).
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/api/health`)
      if (res.ok) return
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error('server did not start within 10s')
})

after(() => {
  child?.kill('SIGTERM')
})

test('GET /api/health returns ok:true with the service name', async () => {
  const res = await fetch(`${BASE}/api/health`)
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.ok, true)
  assert.equal(body.service, 'facevault-backend')
})

test('GET /api/features reports the analysis features and ai config flag', async () => {
  const res = await fetch(`${BASE}/api/features`)
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.localAnalysis, true)
  assert.equal(body.privacy, 'on-device')
  assert.ok(Array.isArray(body.models) && body.models.length > 0)
  assert.ok(Array.isArray(body.avatarExport))
  assert.equal(typeof body.ai.configured, 'boolean')
})

test('POST /api/ai/advice returns the not-configured fallback when no key is set', async () => {
  // With AI_API_KEY unset the route short-circuits to the rule-based
  // unavailable payload for ANY body - validation only runs on the configured
  // path (covered in ai.test.js against sanitizeAIInput directly).
  const res = await fetch(`${BASE}/api/ai/advice`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nonsense: true }),
  })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.available, false)
  assert.equal(body.reason, 'not-configured')
  assert.ok(typeof body.message === 'string' && body.message.length > 0)
})

test('POST /api/ai/advice answers a non-JSON body with the same fallback', async () => {
  // express.json only parses application/json: text/plain falls through with
  // no body, and the unconfigured route still answers with its fallback.
  const res = await fetch(`${BASE}/api/ai/advice`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: 'hello',
  })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.available, false)
  assert.equal(body.reason, 'not-configured')
})

test('unknown /api routes return JSON 404, never the SPA shell', async () => {
  const res = await fetch(`${BASE}/api/does-not-exist`)
  assert.equal(res.status, 404)
  const body = await res.json()
  assert.equal(body.error, 'Not found')
})

test('CORS rejects a disallowed origin', async () => {
  const res = await fetch(`${BASE}/api/health`, {
    headers: { Origin: 'https://evil.example' },
  })
  assert.equal(res.status, 400)
  const body = await res.json()
  assert.match(body.error, /not allowed/i)
})

test('CORS allows the GitHub Pages origin', async () => {
  const res = await fetch(`${BASE}/api/health`, {
    headers: { Origin: 'https://jiteshoffice1234-star.github.io' },
  })
  assert.equal(res.status, 200)
})
