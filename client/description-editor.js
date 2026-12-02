// The settings page can be closed, or the Host can reconnect to another platform,
// while a user has an unsaved edit. Keep the draft with its original scope and revision.
function restoreDraft(key) {
  try {
    const draft = JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null')
    if (draft && Number.isSafeInteger(draft.revision) && draft.revision >= 0
      && typeof draft.text === 'string' && draft.text.length <= 2000) return draft
  } catch { /* Storage is optional in private browser sessions. */ }
  return null
}

export function createDescriptionEditor(React, Button) {
  const h = React.createElement
  return function DescriptionEditor({ snapshot, connection, writable, online, refresh }) {
    const key = JSON.stringify(['dsh-a2a-description', snapshot.gatewayUrl, snapshot.deviceId])
    const [draft, setDraft] = React.useState(() => restoreDraft(key))
    const [response, setResponse] = React.useState(null)
    const [pending, setPending] = React.useState(false)
    const [failed, setFailed] = React.useState(false)
    const current = snapshot.sharedDescription
    const remote = response && (!current || response.descriptionRevision > current.descriptionRevision)
      ? response : current
    const conflict = draft && remote && remote.descriptionRevision !== draft.revision
    const saveDraft = (next) => {
      setDraft(next)
      try {
        if (next) globalThis.localStorage?.setItem(key, JSON.stringify(next))
        else globalThis.localStorage?.removeItem(key)
      } catch { /* The in-memory draft remains editable. */ }
    }
    if (!remote && !draft) return null

    const save = async () => {
      if (!writable || !online || pending || !draft || !remote) return
      setPending(true)
      setFailed(false)
      try {
        const reply = await connection.saveDescription({
          gatewayUrl: snapshot.gatewayUrl, deviceId: snapshot.deviceId, description: draft.text.trim(),
          expectedRevision: conflict ? remote.descriptionRevision : draft.revision,
        })
        const latest = reply?.value?.sharedDescription
        if (!reply?.ok || reply.value.deviceId !== snapshot.deviceId
          || reply.value.gatewayUrl !== snapshot.gatewayUrl || !latest) throw new Error('Unavailable')
        setResponse(latest)
        if (latest.description === draft.text.trim()) saveDraft(null)
        void refresh()
      } catch { setFailed(true) }
      finally { setPending(false) }
    }
    return h('div', { style: { display: 'grid', gap: 6, minWidth: 0 } },
      h('label', { style: { display: 'grid', gap: 6 } }, '设备描述',
        h('textarea', {
          'aria-label': '设备描述', value: draft?.text ?? remote?.description ?? '',
          rows: 2, maxLength: 1000, disabled: !writable || pending || (!remote && !draft),
          placeholder: '说明这台设备适合处理的任务',
          style: { width: '100%', boxSizing: 'border-box', resize: 'vertical' },
          onChange: (event) => {
            const text = event.target.value
            if (!conflict && text === remote?.description) saveDraft(null)
            else saveDraft({ text, revision: draft?.revision ?? remote.descriptionRevision })
            setFailed(false)
          },
        })),
      conflict && h('div', { role: 'status', style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
        '另一端已修改设备描述。平台当前内容：', remote.description || '（空）'),
      draft && !online && h('p', { role: 'status' }, '连接恢复后可提交此草稿。'),
      failed && h('p', { role: 'alert' }, '未确认保存，请检查连接后重试。草稿已保留。'),
      draft && h('div', { style: { display: 'flex', gap: 8 } },
        h(Button, { type: 'button', disabled: !writable || !online || !remote || pending, onClick: save },
          pending ? '保存中…' : conflict ? '采用我的描述' : '保存描述'),
        h(Button, { type: 'button', variant: 'ghost', disabled: pending || !writable,
          onClick: () => { saveDraft(null); setFailed(false) } }, conflict ? '采用平台描述' : '撤销修改')),
    )
  }
}
