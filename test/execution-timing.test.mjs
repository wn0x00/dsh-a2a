import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TaskTimer } from '../dist/task-timing.js'
import { TaskRunner } from '../dist/task-runner.js'
import { TaskJournal } from '../dist/task-journal.js'
import { createNativeHarnessContext } from '../dist/harness.js'

const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done }); return { promise, resolve } }
const tick = () => new Promise((resolve) => setImmediate(resolve))
const envelope = (id, extra = {}) => ({ type: 'task', envelope: {
  task: { id, contextId: id, state: 'TASK_STATE_WORKING' },
  executionMode: 'a2a-message', deliveryId: id + ':delivery',
  message: { messageId: id, role: 'ROLE_USER', parts: [{ text: 'work' }] }, ...extra,
} })

test('duration uses a monotonic clock and is frozen at finish', () => {
  let monotonic = 100, wall = '2026-12-29T10:00:00Z'
  const timer = new TaskTimer('delivery', () => monotonic, () => wall)
  assert.equal(timer.snapshot(), undefined)
  timer.finish()
  assert.equal(timer.snapshot(), undefined)
  timer.start()
  monotonic = 12445
  wall = '2026-12-29T09:00:00Z'
  timer.finish()
  monotonic = 999999
  timer.start(); timer.finish()
  assert.deepEqual(timer.snapshot(), { delivery_id: 'delivery', started_at: '2026-12-29T10:00:00Z',
    finished_at: '2026-12-29T09:00:00Z', duration_ms: 12345 })
  timer.snapshot().duration_ms = 9
  assert.equal(timer.snapshot().duration_ms, 12345)
})

test('native adapter starts after preparation and ends before result scan and disposal', async () => {
  const order = []
  let input
  const ctx = {
    get(name) { if (name === 'agentPresets') return { async resolve() { return { id: 'standard' } }, async mount() {} } },
    agents: { async create(options) {
      order.push('prepare')
      const handle = { agent: {
        session: { header: options.meta, deriveMessages() { order.push('read-result'); return [input, { role: 'assistant', content: [{ type: 'text', text: 'done' }] }] } },
        followup(message) { order.push('submit'); input = message },
        async whenIdle() { order.push('idle') },
      }, async dispose() { order.push('dispose') } }
      await options.setup?.({}, handle.agent)
      return handle
    } }, effect() {},
  }
  await createNativeHarnessContext(ctx, { provider: 'test', model: 'test' }).agents.run('demo', 'work', {
    taskId: 'native', contextId: 'native', signal: new AbortController().signal,
    requestApproval: async () => true,
    executionStarted() { order.push('start') }, executionFinished() { order.push('finish') },
  })
  assert.ok(order.indexOf('prepare') < order.indexOf('start'))
  assert.equal(order[order.indexOf('start') + 1], 'submit')
  assert.equal(order[order.indexOf('idle') + 1], 'finish')
  assert.ok(order.indexOf('finish') < order.indexOf('read-result'))
  assert.ok(order.indexOf('finish') < order.indexOf('dispose'))
})

test('queued tasks have no start; final timing survives a lost ack and journal restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-execution-timing-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const gate = deferred(), entered = deferred(), events = []
  let offline = false
  const runner = new TaskRunner({ agents: { run: async () => ({}) } }, [], {}, async (id, event) => {
    events.push({ id, ...structuredClone(event) })
    if (offline) throw new Error('offline')
    if (id === 'first' && event.state === 'TASK_STATE_COMPLETED') { offline = true; throw new Error('ack lost') }
  }, () => {}, async (_message, context) => {
    if (context.taskId === 'first') {
      context.executionStarted()
      entered.resolve()
      await gate.promise
      context.executionFinished()
    } else assert.fail('queued cancelled task must never execute')
    return { text: 'done' }
  }, async () => 'scope', { storageDirectory: directory, getTask: async (id) => ({ id, state: 'TASK_STATE_WORKING' }), activeTasks: async () => [] })
  await runner.initialize(1, 0, 1)
  const first = runner.handle(envelope('first'))
  await entered.promise
  const second = runner.handle(envelope('second'))
  await tick()
  assert.equal(events.some((e) => e.id === 'second' && e.timing), false)
  runner.cancel('second')
  gate.resolve()
  await Promise.all([first, second])
  assert.equal(events.some((e) => e.id === 'second' && e.timing), false)
  const final = events.find((e) => e.id === 'first' && e.state === 'TASK_STATE_COMPLETED')
  assert.ok(final.timing.finished_at)
  assert.ok(final.timing.duration_ms >= 0)
  const journal = new TaskJournal(directory, 'scope')
  await journal.load()
  const pending = journal.get('first').pending.find((e) => e.state === 'TASK_STATE_COMPLETED')
  assert.deepEqual(pending.timing, final.timing)
  assert.equal(pending.event_id, final.event_id)
})

test('denied pre-execution approval has no timing measurement', async () => {
  const events = []
  const runner = new TaskRunner({ agents: { run: async () => ({}) }, ui: { confirm: async () => false } }, [], {},
    async (_id, event) => { events.push(event) }, () => {}, async () => assert.fail('not approved'), async () => 'scope')
  await runner.handle(envelope('denied', { approvalRequired: true }))
  assert.equal(events.at(-1).state, 'TASK_STATE_CANCELED')
  assert.equal(events.some((event) => event.timing), false)
})
