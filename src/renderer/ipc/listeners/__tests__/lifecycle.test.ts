import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  confirmLeave: vi.fn(async () => true),
  on: vi.fn(),
  send: vi.fn(),
  stageUnsavedEdits: vi.fn(async () => {}),
}))

vi.mock('@/composables/spaces/http/runtimeNavigation', () => ({
  httpRuntimeNavigation: { confirmLeave: mock.confirmLeave },
}))
vi.mock('@/electron', () => ({ ipc: { on: mock.on, send: mock.send } }))

async function setup(
  flushEditorUpdates: () => Promise<unknown>,
  flushMathWrites: () => Promise<void> = async () => {},
) {
  const { registerLifecycleListener, EDITOR_FLUSH_TIMEOUT_MS } = await import(
    '../lifecycle'
  )
  registerLifecycleListener(
    flushMathWrites,
    flushEditorUpdates,
    mock.stageUnsavedEdits,
  )
  const listener = mock.on.mock.calls[0]![1] as (
    event: unknown,
    payload: { id: number },
  ) => Promise<void>
  return { listener, timeout: EDITOR_FLUSH_TIMEOUT_MS }
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  mock.confirmLeave.mockResolvedValue(true)
  mock.stageUnsavedEdits.mockResolvedValue(undefined)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('lifecycle confirm-leave', () => {
  it('allows leaving only after pending editor updates are flushed', async () => {
    let finish!: () => void
    const flushEditorUpdates = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    const { listener } = await setup(flushEditorUpdates)
    const pending = listener(undefined, { id: 1 })
    await vi.waitFor(() => expect(flushEditorUpdates).toHaveBeenCalledOnce())
    expect(mock.send).not.toHaveBeenCalled()
    finish()
    await pending
    expect(mock.send).toHaveBeenCalledWith('system:confirm-leave-result', {
      id: 1,
      allowed: true,
    })
    expect(mock.stageUnsavedEdits).not.toHaveBeenCalled()
  })

  it('does not flush when the leave is cancelled', async () => {
    mock.confirmLeave.mockResolvedValue(false)
    const flushEditorUpdates = vi.fn(async () => {})
    const { listener } = await setup(flushEditorUpdates)
    await listener(undefined, { id: 2 })
    expect(flushEditorUpdates).not.toHaveBeenCalled()
    expect(mock.send).toHaveBeenCalledWith('system:confirm-leave-result', {
      id: 2,
      allowed: false,
    })
  })

  it('stages unsaved edits and still allows leaving when a save fails', async () => {
    let finishStaging!: () => void
    mock.stageUnsavedEdits.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishStaging = resolve
        }),
    )
    const { listener } = await setup(async () => {
      throw new Error('WRITE_DENIED')
    })
    const pending = listener(undefined, { id: 3 })
    await vi.waitFor(() => expect(mock.stageUnsavedEdits).toHaveBeenCalledOnce())
    // Выход разрешается только после записи в recovery-область.
    expect(mock.send).not.toHaveBeenCalled()
    finishStaging()
    await pending
    expect(mock.send).toHaveBeenCalledWith('system:confirm-leave-result', {
      id: 3,
      allowed: true,
    })
  })

  it('still allows leaving when staging fails too', async () => {
    mock.stageUnsavedEdits.mockRejectedValueOnce(new Error('ENOSPC'))
    const { listener } = await setup(async () => {
      throw new Error('WRITE_DENIED')
    })
    await listener(undefined, { id: 5 })
    expect(mock.send).toHaveBeenCalledWith('system:confirm-leave-result', {
      id: 5,
      allowed: true,
    })
  })

  it('stops waiting for a hung save after the timeout', async () => {
    vi.useFakeTimers()
    const { listener, timeout } = await setup(() => new Promise(() => {}))
    const pending = listener(undefined, { id: 4 })
    await vi.advanceTimersByTimeAsync(timeout - 1)
    expect(mock.send).not.toHaveBeenCalled()
    expect(mock.stageUnsavedEdits).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await pending
    expect(mock.stageUnsavedEdits).toHaveBeenCalledOnce()
    expect(mock.send).toHaveBeenCalledWith('system:confirm-leave-result', {
      id: 4,
      allowed: true,
    })
  })
})
