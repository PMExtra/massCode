import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  invoke: vi.fn(),
  isRetriable: false,
  patch: vi.fn(),
}))
vi.mock('@/electron', () => ({ ipc: { invoke: mock.invoke } }))
vi.mock('@/composables/useStorageMutation', () => ({
  markPersistedStorageMutation: vi.fn(),
}))
vi.mock('@/utils', () => ({ isRetriableSaveError: () => mock.isRetriable }))
vi.mock('~/renderer/services/api', () => ({
  api: { notes: { patchNotesByIdContent: mock.patch } },
}))
vi.mock('../useNotes', () => ({
  notes: { value: [] },
  selectedNoteRecord: { value: undefined },
}))
vi.mock('../useNoteSearch', () => ({ notesBySearch: { value: [] } }))
beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  mock.isRetriable = false
  mock.invoke.mockResolvedValue(true)
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

it('waits for the in-flight save and newer edits before allowing navigation', async () => {
  let finish!: () => void
  mock.patch
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValue(undefined)
  const { updateNoteContent, flushNoteContent } = (
    await import('../useNoteContent')
  ).useNoteContent()
  updateNoteContent(1, 'before')
  await vi.advanceTimersByTimeAsync(500)
  updateNoteContent(1, 'after [[note:9|Planned]]')
  const done = vi.fn()
  const flush = flushNoteContent(1).then(done)
  await Promise.resolve()
  expect(done).not.toHaveBeenCalled()
  finish()
  await flush
  expect(mock.patch.mock.calls).toEqual([
    ['1', { content: 'before' }],
    ['1', { content: 'after [[note:9|Planned]]' }],
  ])
  expect(done).toHaveBeenCalledOnce()
})
it('keeps a rejected draft queued so explicit retry saves it', async () => {
  const error = new Error('SAVE_FAILED')
  mock.patch.mockRejectedValueOnce(error).mockResolvedValue(undefined)
  const { updateNoteContent, flushNoteContent } = (
    await import('../useNoteContent')
  ).useNoteContent()
  updateNoteContent(1, 'draft')
  await expect(flushNoteContent(1)).rejects.toBe(error)
  await flushNoteContent(1)
  expect(mock.patch).toHaveBeenCalledTimes(2)
  expect(mock.patch).toHaveBeenLastCalledWith('1', { content: 'draft' })
})
it('flushes every pending note before quitting, including in-flight saves', async () => {
  let finish!: () => void
  mock.patch
    .mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    .mockResolvedValue(undefined)
  const { updateNoteContent, flushAllNoteContent, hasBusyNoteContentUpdates }
    = (await import('../useNoteContent')).useNoteContent()
  updateNoteContent(1, 'in flight')
  await vi.advanceTimersByTimeAsync(500)
  updateNoteContent(1, 'latest')
  updateNoteContent(2, 'debounced')
  const done = vi.fn()
  const flush = flushAllNoteContent().then(done)
  await Promise.resolve()
  expect(done).not.toHaveBeenCalled()
  finish()
  await flush
  expect(mock.patch.mock.calls).toEqual(
    expect.arrayContaining([
      ['1', { content: 'latest' }],
      ['2', { content: 'debounced' }],
    ]),
  )
  expect(mock.patch).toHaveBeenCalledTimes(3)
  expect(hasBusyNoteContentUpdates()).toBe(false)
})
it('still sends a newer note draft when the in-flight save fails on quit', async () => {
  let failOld!: () => void
  mock.patch
    .mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          failOld = () => reject(new Error('WRITE_DENIED'))
        }),
    )
    .mockResolvedValue(undefined)
  const { updateNoteContent, flushAllNoteContent, hasBusyNoteContentUpdates }
    = (await import('../useNoteContent')).useNoteContent()
  updateNoteContent(1, 'old')
  await vi.advanceTimersByTimeAsync(500)
  updateNoteContent(1, 'latest')
  const flush = flushAllNoteContent()
  await Promise.resolve()
  failOld()
  await flush
  expect(mock.patch).toHaveBeenLastCalledWith('1', { content: 'latest' })
  expect(hasBusyNoteContentUpdates()).toBe(false)
})
it('stages a note draft on a final failure and clears it after a later success', async () => {
  mock.patch
    .mockRejectedValueOnce(new Error('WRITE_DENIED'))
    .mockResolvedValue(undefined)
  const { updateNoteContent, flushNoteContent } = (
    await import('../useNoteContent')
  ).useNoteContent()
  updateNoteContent(1, 'draft')
  await expect(flushNoteContent(1)).rejects.toThrow()
  expect(mock.invoke).toHaveBeenCalledExactlyOnceWith('system:recovery-stage', {
    kind: 'note-content',
    noteId: 1,
    content: 'draft',
  })
  await flushNoteContent(1)
  expect(mock.invoke).toHaveBeenLastCalledWith('system:recovery-discard', {
    kind: 'note-content',
    noteId: 1,
  })
})
it('does not stage a transient note failure', async () => {
  mock.isRetriable = true
  mock.patch.mockRejectedValueOnce(new Error('503')).mockResolvedValue(undefined)
  const { updateNoteContent } = (
    await import('../useNoteContent')
  ).useNoteContent()
  updateNoteContent(1, 'draft')
  await vi.advanceTimersByTimeAsync(500)
  await vi.advanceTimersByTimeAsync(2000)
  expect(mock.patch).toHaveBeenCalledTimes(2)
  expect(mock.invoke).not.toHaveBeenCalled()
})
it('reports queued and in-flight note drafts as unsaved for quit staging', async () => {
  mock.patch.mockImplementationOnce(() => new Promise<void>(() => {}))
  const { updateNoteContent, getUnsavedNoteDrafts } = (
    await import('../useNoteContent')
  ).useNoteContent()
  updateNoteContent(1, 'hung')
  await vi.advanceTimersByTimeAsync(500)
  updateNoteContent(2, 'queued')
  expect(getUnsavedNoteDrafts()).toEqual([
    { kind: 'note-content', noteId: 1, content: 'hung' },
    { kind: 'note-content', noteId: 2, content: 'queued' },
  ])
})
it('keeps a newer note draft staged on quit when the older in-flight save succeeds', async () => {
  let finish!: () => void
  mock.patch.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const { updateNoteContent, getUnsavedNoteDrafts } = (
    await import('../useNoteContent')
  ).useNoteContent()
  const { useSaveRecoveryStaging } = await import(
    '@/composables/useSaveRecoveryStaging'
  )
  updateNoteContent(1, 'old')
  await vi.advanceTimersByTimeAsync(500)
  updateNoteContent(1, 'newer')
  await Promise.all(
    getUnsavedNoteDrafts().map(useSaveRecoveryStaging().stageDraft),
  )
  finish()
  await vi.advanceTimersByTimeAsync(0)
  expect(mock.invoke).toHaveBeenCalledExactlyOnceWith('system:recovery-stage', {
    kind: 'note-content',
    noteId: 1,
    content: 'newer',
  })
})
