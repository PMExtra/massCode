import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'

vi.stubGlobal('ref', ref)

const mock = vi.hoisted(() => ({ updateNote: vi.fn() }))
vi.mock('@/composables/useStorageMutation', () => ({ markUserEdit: vi.fn() }))
vi.mock('../useNotes', () => ({
  useNotes: () => ({ updateNote: mock.updateNote }),
}))

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  mock.updateNote.mockResolvedValue(undefined)
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

async function setup() {
  return (await import('../useNoteUpdate')).useNoteUpdate()
}

it('debounces per note so editing another note keeps the first update', async () => {
  const { addToUpdateQueue } = await setup()
  addToUpdateQueue(1, { name: 'A' })
  addToUpdateQueue(2, { name: 'B' })
  await vi.advanceTimersByTimeAsync(500)
  expect(mock.updateNote).toHaveBeenCalledWith(1, { name: 'A' })
  expect(mock.updateNote).toHaveBeenCalledWith(2, { name: 'B' })
})

it('flushes debounced and in-flight updates before quitting', async () => {
  let finish!: () => void
  mock.updateNote.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const { addToUpdateQueue, flushAllNoteUpdates } = await setup()
  addToUpdateQueue(1, { name: 'A' })
  await vi.advanceTimersByTimeAsync(500)
  addToUpdateQueue(2, { name: 'B' })
  const done = vi.fn()
  addToUpdateQueue(1, { name: 'A2' })
  const flushing = flushAllNoteUpdates().then(done)
  await vi.advanceTimersByTimeAsync(500)
  // Newer rename of note 1 waits for its in-flight PATCH, even past debounce.
  expect(mock.updateNote).toHaveBeenCalledTimes(1)
  expect(done).not.toHaveBeenCalled()
  finish()
  await flushing
  expect(done).toHaveBeenCalled()
  expect(mock.updateNote).toHaveBeenCalledWith(2, { name: 'B' })
  expect(mock.updateNote).toHaveBeenLastCalledWith(1, { name: 'A2' })
  expect(mock.updateNote).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(500)
  expect(mock.updateNote).toHaveBeenCalledTimes(3)
})
