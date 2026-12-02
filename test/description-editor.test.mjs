import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { act, create } from 'react-test-renderer'
import { createDescriptionEditor } from '../client/description-editor.js'

const Editor = createDescriptionEditor(React, (props) => React.createElement('button', props))
const scope = { deviceId: 'local', gatewayUrl: 'https://platform.example' }
const props = {
  snapshot: { ...scope, sharedDescription: { description: 'Synced intro', descriptionRevision: 1 } },
  writable: true, online: true, refresh() {},
}

test('keeps an offline draft scoped to the device and origin across settings opens and resolves conflicts explicitly', async (t) => {
  const storage = new Map()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key) => storage.get(key), removeItem: (key) => storage.delete(key),
    setItem: (key, value) => storage.set(key, value),
  } })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  })
  const writes = []
  let remote = { description: 'Changed remotely', descriptionRevision: 2 }
  const connection = { saveDescription: async (edit) => {
    writes.push(edit)
    if (edit.expectedRevision === remote.descriptionRevision) {
      remote = { description: edit.description, descriptionRevision: remote.descriptionRevision + 1 }
    }
    return { ok: true, value: { ...scope, sharedDescription: remote } }
  } }
  let view
  const open = async (options = {}) => {
    await act(async () => { view = create(React.createElement(Editor, { ...props, connection, ...options })) })
  }
  const close = () => act(() => view.unmount())
  const input = () => view.root.findByType('textarea')
  const button = (label) => view.root.findAllByType('button').find((entry) => entry.children[0] === label)
  await open({ online: false })
  assert.equal(input().props.value, 'Synced intro')
  act(() => input().props.onChange({ target: { value: 'My offline edit' } }))
  assert.ok(button('保存描述').props.disabled)
  close()
  await open({ snapshot: { ...props.snapshot, gatewayUrl: 'https://other.example' } })
  assert.equal(input().props.value, 'Synced intro')
  close()
  await open({ snapshot: { ...props.snapshot, deviceId: 'other' } })
  assert.equal(input().props.value, 'Synced intro')
  close()
  await open()
  assert.equal(input().props.value, 'My offline edit')
  assert.equal(writes.length, 0)
  await act(() => button('保存描述').props.onClick())
  assert.equal(writes[0].expectedRevision, 1)
  assert.equal(input().props.value, 'My offline edit')
  assert.match(view.root.findByProps({ role: 'status' }).children.join(''), /Changed remotely/u)
  await act(() => button('采用我的描述').props.onClick())
  assert.deepEqual(writes[1], { ...scope, description: 'My offline edit', expectedRevision: 2 })
  assert.equal(storage.size, 0)
  assert.equal(button('保存描述'), undefined)
  close()
})
