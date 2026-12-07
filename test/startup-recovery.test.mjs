import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../dist/harness.js'
import { A2ABridge } from '../dist/plugin.js'
import { lockProfile, profileStorageDirectory } from '../dist/token-store.js'

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(check) {
  for (let i = 0; i < 800; i++) { if (check()) return; await sleep(5) }
  assert.ok(check(), 'startup did not recover')
}
const metadata = () => Response.json({ authorization_endpoint: 'https://platform.example/authorize', token_endpoint: 'https://platform.example/token' })

async function fixture(t, fetchImpl) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-startup-recovery-'))
  let cleanup, starts = 0
  const listeners = new Map()
  const config = { gatewayUrl: 'https://platform.example', storageDirectory: root, profile: 'recovery', pollIntervalMs: 250 }
  t.mock.method(globalThis, 'fetch', fetchImpl)
  t.mock.method(A2ABridge.prototype, 'start', async () => { starts++ })
  apply({ effect(effect) { cleanup = effect() }, on(event, callback) { listeners.set(event, callback) } }, config)
  t.after(async () => { await cleanup(); await rm(root, { recursive: true, force: true }) })
  return { config, listeners, cleanup: () => cleanup(), starts: () => starts,
    directory: profileStorageDirectory(config.gatewayUrl, 'platform:recovery', root) }
}

for (const failure of ['network', '503', 'body']) {
  test(`native startup automatically recovers from ${failure} discovery failure`, async t => {
    const attempts = []
    const f = await fixture(t, async (_url, init) => {
      assert.ok(init.signal)
      attempts.push(Date.now())
      if (attempts.length > 1) return metadata()
      if (failure === 'network') throw new TypeError('offline')
      if (failure === '503') return new Response(null, { status: 503 })
      return new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('terminated')) } }))
    })
    await until(() => f.starts() === 1)
    assert.equal(attempts.length, 2)
    assert.ok(attempts[1] - attempts[0] >= 950, 'discovery retries must be bounded')
    await assert.rejects(lockProfile(f.directory), /already connected/)
    await f.cleanup()
    await (await lockProfile(f.directory))()
  })
}

test('unload cancels in-flight discovery and releases profile ownership', async t => {
  let signal
  const f = await fixture(t, async (_url, init) => {
    signal = init.signal
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  await until(() => signal)
  await f.cleanup()
  assert.equal(signal.aborted, true)
  assert.equal(f.starts(), 0)
  await (await lockProfile(f.directory))()
})

test('unload cancels scheduled discovery retries', async t => {
  let attempts = 0
  const f = await fixture(t, async () => { attempts++; return new Response(null, { status: 503 }) })
  await until(() => attempts === 1)
  await f.cleanup()
  await sleep(1100)
  assert.equal(attempts, 1)
  assert.equal(f.starts(), 0)
})

test('discovery keeps retrying across outages and committed edits share one initialization', async t => {
  let attempts = 0, active = 0, maximum = 0
  const f = await fixture(t, async () => {
    attempts++; active++; maximum = Math.max(maximum, active)
    await sleep(30)
    active--
    return attempts < 3 ? new Response(null, { status: 429 }) : metadata()
  })
  await until(() => attempts === 1)
  f.config.deviceName = 'renamed during startup'
  f.listeners.get('loader/volatile-update')()
  await until(() => f.starts() === 1)
  assert.equal(attempts, 3)
  assert.equal(maximum, 1)
  await assert.rejects(lockProfile(f.directory), /already connected/)
})

test('changing platform cancels old discovery before initializing the new profile', async t => {
  const origins = []
  let oldSignal
  const f = await fixture(t, async (url, init) => {
    origins.push(new URL(url).origin)
    if (origins.length === 1) {
      oldSignal = init.signal
      return new Promise((_resolve, reject) => oldSignal.addEventListener('abort', () => reject(oldSignal.reason), { once: true }))
    }
    return Response.json({ authorization_endpoint: 'https://other.example/authorize', token_endpoint: 'https://other.example/token' })
  })
  await until(() => oldSignal)
  f.config.gatewayUrl = 'https://other.example'
  f.listeners.get('loader/volatile-update')()
  await until(() => f.starts() === 1)
  assert.equal(oldSignal.aborted, true)
  assert.deepEqual(origins, ['https://platform.example', 'https://other.example'])
  await (await lockProfile(f.directory))()
})

test('invalid metadata requires attention and is not retried as a network failure', async t => {
  let attempts = 0
  const f = await fixture(t, async () => { attempts++; return new Response('{broken') })
  await until(() => attempts === 1)
  await sleep(1100)
  assert.equal(attempts, 1)
  assert.equal(f.starts(), 0)
  await (await lockProfile(f.directory))()
})
