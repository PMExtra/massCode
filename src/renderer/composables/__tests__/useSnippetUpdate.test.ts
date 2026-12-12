import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

globalThis.ref = ref

async function setup(isRetriable = false) {
  vi.resetModules()
  vi.useFakeTimers()
  const invoke = vi.fn(async (..._args: unknown[]) => true)
  vi.doMock('@/electron', () => ({ ipc: { invoke } }))
  const updateSnippet = vi.fn(async () => undefined)
  const updateSnippetContent = vi.fn(
    async (..._args: unknown[]): Promise<void> => undefined,
  )
  vi.doMock('../useSnippets', () => ({
    useSnippets: () => ({ updateSnippet, updateSnippetContent }),
  }))
  vi.doMock('../useStorageMutation', () => ({ markUserEdit: vi.fn() }))
  vi.doMock('@/utils', () => ({ isRetriableSaveError: () => isRetriable }))
  const { useSnippetUpdate } = await import('../useSnippetUpdate')
  return { ...useSnippetUpdate(), invoke, updateSnippet, updateSnippetContent }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('snippet content persistence', () => {
  const content = (value: string) => ({
    label: 'main',
    language: 'javascript',
    value,
  })
  it('flushes only the requested fragment without waiting for debounce', async () => {
    const context = await setup()
    context.addToUpdateContentQueue(1, 11, content('AI edit'))
    context.addToUpdateContentQueue(2, 22, content('Another edit'))
    await context.flushSnippetContent(1, 11)
    expect(context.updateSnippetContent).toHaveBeenCalledExactlyOnceWith(
      1,
      11,
      content('AI edit'),
    )
    expect(context.isContentUpdateBusy(1, 11)).toBe(false)
    expect(context.getPendingContentUpdate(2, 22)).toEqual(
      content('Another edit'),
    )
    await vi.advanceTimersByTimeAsync(500)
    expect(context.updateSnippetContent).toHaveBeenCalledTimes(2)
  })

  it('waits for an in-flight save and drains newer edits without concurrent writes', async () => {
    const context = await setup()
    let finish!: () => void
    context.updateSnippetContent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    context.addToUpdateContentQueue(1, 11, content('first'))
    await vi.advanceTimersByTimeAsync(500)
    // Отправленный, но ещё не сохранённый payload свежее записи сниппета.
    expect(context.getPendingContentUpdate(1, 11)).toEqual(content('first'))
    context.addToUpdateContentQueue(1, 11, content('latest'))
    const flushed = vi.fn()
    const first = context.flushSnippetContent(1, 11).then(flushed)
    const duplicate = context.flushSnippetContent(1, 11)
    await Promise.resolve()
    expect(flushed).not.toHaveBeenCalled()
    expect(context.updateSnippetContent).toHaveBeenCalledTimes(1)
    finish()
    await Promise.all([first, duplicate])
    expect(context.updateSnippetContent).toHaveBeenCalledTimes(2)
    expect(context.updateSnippetContent).toHaveBeenLastCalledWith(
      1,
      11,
      content('latest'),
    )
    expect(context.isContentUpdateBusy(1, 11)).toBe(false)
    expect(context.getPendingContentUpdate(1, 11)).toBeUndefined()
  })

  it('exposes an in-flight draft until the save is confirmed', async () => {
    const context = await setup()
    let finish!: () => void
    context.updateSnippetContent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    context.addToUpdateContentQueue(1, 11, content('in flight'))
    await vi.advanceTimersByTimeAsync(500)
    expect(context.getPendingContentUpdate(1, 11)).toEqual(
      content('in flight'),
    )
    finish()
    await context.flushSnippetContent(1, 11)
    expect(context.getPendingContentUpdate(1, 11)).toBeUndefined()
  })

  it('rejects an unsuccessful flush and keeps the latest draft for explicit retry', async () => {
    const context = await setup()
    context.updateSnippetContent.mockRejectedValueOnce(
      new Error('WRITE_DENIED'),
    )
    context.addToUpdateContentQueue(1, 11, content('unsaved'))
    await expect(context.flushSnippetContent(1, 11)).rejects.toThrow(
      'WRITE_DENIED',
    )
    expect(context.getPendingContentUpdate(1, 11)).toEqual(content('unsaved'))
    await vi.advanceTimersByTimeAsync(60_000)
    expect(context.updateSnippetContent).toHaveBeenCalledTimes(1)
    await context.flushSnippetContent(1, 11)
    expect(context.isContentUpdateBusy(1, 11)).toBe(false)
  })
})

describe('partial fragment field updates', () => {
  // Сервер применяет PATCH частично, как storage.updateSnippetContent.
  async function setupWithServer() {
    const context = await setup()
    const stored = { label: 'main', language: 'javascript', value: 'old' }
    context.updateSnippetContent.mockImplementation(async (...args) => {
      Object.assign(stored, args[2])
    })
    return { ...context, stored }
  }

  it('persists typing and a language change made within the debounce window', async () => {
    const context = await setupWithServer()
    context.addToUpdateContentQueue(1, 11, { value: 'typed' })
    context.addToUpdateContentQueue(1, 11, { language: 'python' })
    await context.flushSnippetContent(1, 11)
    expect(context.updateSnippetContent).toHaveBeenCalledExactlyOnceWith(
      1,
      11,
      { value: 'typed', language: 'python' },
    )
    expect(context.stored).toEqual({
      label: 'main',
      language: 'python',
      value: 'typed',
    })
  })

  it('does not revert a language change with typing that follows it', async () => {
    const context = await setupWithServer()
    let finish!: () => void
    context.updateSnippetContent.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      Object.assign(context.stored, args[2])
    })
    context.addToUpdateContentQueue(1, 11, { language: 'python' })
    const flushing = context.flushSnippetContent(1, 11)
    context.addToUpdateContentQueue(1, 11, { value: 'typed' })
    finish()
    await flushing
    await vi.advanceTimersByTimeAsync(500)
    expect(context.updateSnippetContent).toHaveBeenLastCalledWith(1, 11, {
      value: 'typed',
    })
    expect(context.stored).toEqual({
      label: 'main',
      language: 'python',
      value: 'typed',
    })
  })

  it('does not revert a rename with typing that follows it', async () => {
    const context = await setupWithServer()
    context.addToUpdateContentQueue(1, 11, { label: 'renamed' })
    await vi.advanceTimersByTimeAsync(200)
    context.addToUpdateContentQueue(1, 11, { value: 'typed' })
    await vi.advanceTimersByTimeAsync(500)
    expect(context.updateSnippetContent).toHaveBeenCalledExactlyOnceWith(
      1,
      11,
      { label: 'renamed', value: 'typed' },
    )
    expect(context.stored).toEqual({
      label: 'renamed',
      language: 'javascript',
      value: 'typed',
    })
  })

  it('keeps fields of a failed save when newer input is queued', async () => {
    const context = await setupWithServer()
    let fail!: (error: Error) => void
    context.updateSnippetContent.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          fail = reject
        }),
    )
    context.addToUpdateContentQueue(1, 11, { language: 'python' })
    const flushing = context.flushSnippetContent(1, 11)
    context.addToUpdateContentQueue(1, 11, { value: 'typed' })
    fail(new Error('WRITE_DENIED'))
    await expect(flushing).rejects.toThrow('WRITE_DENIED')
    expect(context.getPendingContentUpdate(1, 11)).toEqual({
      language: 'python',
      value: 'typed',
    })
    await context.flushSnippetContent(1, 11)
    expect(context.stored).toEqual({
      label: 'main',
      language: 'python',
      value: 'typed',
    })
  })
})

describe('snippet metadata debounce', () => {
  it.each([true, false])(
    'preserves both fields when description is first: %s',
    async (descriptionFirst) => {
      const context = await setup()
      const changes = [
        { description: 'New description' },
        { name: 'New name' },
      ]
      if (!descriptionFirst)
        changes.reverse()
      context.addToUpdateQueue(1, changes[0]!)
      await vi.advanceTimersByTimeAsync(200)
      context.addToUpdateQueue(1, changes[1]!)
      await vi.advanceTimersByTimeAsync(499)
      expect(context.updateSnippet).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(context.updateSnippet).toHaveBeenCalledExactlyOnceWith(1, {
        name: 'New name',
        description: 'New description',
      })
    },
  )

  it('keeps the latest field value, including an empty description', async () => {
    const context = await setup()
    context.addToUpdateQueue(1, {
      description: 'Old description',
      name: 'First',
    })
    context.addToUpdateQueue(1, { description: '' })
    context.addToUpdateQueue(1, { name: 'Last' })
    await vi.advanceTimersByTimeAsync(500)
    expect(context.updateSnippet).toHaveBeenCalledExactlyOnceWith(1, {
      name: 'Last',
      description: '',
    })
  })

  it('keeps updates for different snippets separate', async () => {
    const context = await setup()
    context.addToUpdateQueue(1, { description: 'A' })
    context.addToUpdateQueue(2, { name: 'B' })
    context.addToUpdateQueue(1, { name: 'A' })
    await vi.advanceTimersByTimeAsync(500)
    expect(context.updateSnippet).toHaveBeenCalledTimes(2)
    expect(context.updateSnippet).toHaveBeenCalledWith(1, {
      description: 'A',
      name: 'A',
    })
    expect(context.updateSnippet).toHaveBeenCalledWith(2, { name: 'B' })
  })
})

describe('flush before quit', () => {
  const content = (value: string) => ({
    label: 'main',
    language: 'javascript',
    value,
  })

  it('saves debounced content and metadata of every snippet immediately', async () => {
    const context = await setup()
    context.addToUpdateContentQueue(1, 11, content('first'))
    context.addToUpdateContentQueue(2, 22, content('second'))
    context.addToUpdateQueue(1, { name: 'Renamed' })
    await context.flushAllUpdates()
    expect(context.updateSnippetContent).toHaveBeenCalledWith(
      1,
      11,
      content('first'),
    )
    expect(context.updateSnippetContent).toHaveBeenCalledWith(
      2,
      22,
      content('second'),
    )
    expect(context.updateSnippet).toHaveBeenCalledExactlyOnceWith(1, {
      name: 'Renamed',
    })
    expect(context.hasBusyContentUpdates()).toBe(false)
    await vi.advanceTimersByTimeAsync(500)
    expect(context.updateSnippetContent).toHaveBeenCalledTimes(2)
    expect(context.updateSnippet).toHaveBeenCalledTimes(1)
  })

  it('waits for in-flight metadata and content saves', async () => {
    const context = await setup()
    let finishContent!: () => void
    let finishMetadata!: () => void
    context.updateSnippetContent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishContent = resolve
        }),
    )
    context.updateSnippet.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishMetadata = () => resolve(undefined)
        }),
    )
    context.addToUpdateContentQueue(1, 11, content('first'))
    context.addToUpdateQueue(1, { name: 'Renamed' })
    await vi.advanceTimersByTimeAsync(500)
    context.addToUpdateContentQueue(1, 11, content('latest'))
    const done = vi.fn()
    const flushing = context.flushAllUpdates().then(done)
    await Promise.resolve()
    finishContent()
    await vi.advanceTimersByTimeAsync(0)
    expect(done).not.toHaveBeenCalled()
    finishMetadata()
    await flushing
    expect(context.updateSnippetContent).toHaveBeenLastCalledWith(
      1,
      11,
      content('latest'),
    )
    expect(context.hasBusyContentUpdates()).toBe(false)
  })

  it('saves the other snippets and rejects when one save fails', async () => {
    const context = await setup()
    context.updateSnippetContent.mockRejectedValueOnce(
      new Error('WRITE_DENIED'),
    )
    context.addToUpdateContentQueue(1, 11, content('failing'))
    context.addToUpdateContentQueue(2, 22, content('saved'))
    await expect(context.flushAllUpdates()).rejects.toThrow('WRITE_DENIED')
    expect(context.updateSnippetContent).toHaveBeenCalledWith(
      2,
      22,
      content('saved'),
    )
    expect(context.getPendingContentUpdate(1, 11)).toEqual(content('failing'))
  })
})

describe('flush before quit: ordering and retries', () => {
  const content = (value: string) => ({
    label: 'main',
    language: 'javascript',
    value,
  })

  it('sends newer metadata only after the in-flight PATCH settles', async () => {
    const context = await setup()
    let finishOld!: () => void
    context.updateSnippet.mockImplementationOnce(
      () =>
        new Promise<undefined>((resolve) => {
          finishOld = () => resolve(undefined)
        }),
    )
    context.addToUpdateQueue(1, { name: 'A' })
    await vi.advanceTimersByTimeAsync(500)
    context.addToUpdateQueue(1, { name: 'B' })
    const flushing = context.flushAllUpdates()
    await vi.advanceTimersByTimeAsync(500)
    expect(context.updateSnippet).toHaveBeenCalledTimes(1)
    finishOld()
    await flushing
    expect(context.updateSnippet).toHaveBeenLastCalledWith(1, { name: 'B' })
    expect(context.updateSnippet).toHaveBeenCalledTimes(2)
  })

  it('still sends a newer draft when the in-flight content save fails', async () => {
    const context = await setup()
    let failOld!: () => void
    context.updateSnippetContent.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          failOld = () => reject(new Error('WRITE_DENIED'))
        }),
    )
    context.addToUpdateContentQueue(1, 11, content('old'))
    await vi.advanceTimersByTimeAsync(500)
    context.addToUpdateContentQueue(1, 11, content('latest'))
    const flushing = context.flushAllUpdates()
    await vi.advanceTimersByTimeAsync(0)
    failOld()
    await flushing
    expect(context.updateSnippetContent).toHaveBeenLastCalledWith(
      1,
      11,
      content('latest'),
    )
    expect(context.hasBusyContentUpdates()).toBe(false)
  })
})

describe('save recovery staging', () => {
  const content = (value: string) => ({
    label: 'main',
    language: 'javascript',
    value,
  })
  const draft = (value: string) => ({
    kind: 'snippet-content',
    snippetId: 1,
    contentId: 11,
    data: content(value),
  })
  const target = { kind: 'snippet-content', snippetId: 1, contentId: 11 }

  it('does not touch the recovery area when saves succeed', async () => {
    const context = await setup()
    context.addToUpdateContentQueue(1, 11, content('ok'))
    await context.flushSnippetContent(1, 11)
    expect(context.invoke).not.toHaveBeenCalled()
  })

  it('stages the latest draft on a final failure and clears it after a later success', async () => {
    const context = await setup()
    context.updateSnippetContent.mockRejectedValueOnce(
      new Error('WRITE_DENIED'),
    )
    context.addToUpdateContentQueue(1, 11, content('lost'))
    await expect(context.flushSnippetContent(1, 11)).rejects.toThrow()
    expect(context.invoke).toHaveBeenCalledExactlyOnceWith(
      'system:recovery-stage',
      draft('lost'),
    )
    context.addToUpdateContentQueue(1, 11, content('saved'))
    await context.flushSnippetContent(1, 11)
    expect(context.invoke).toHaveBeenLastCalledWith(
      'system:recovery-discard',
      expect.objectContaining(target),
    )
    // Следующие успешные сохранения больше не ходят в recovery-область.
    context.addToUpdateContentQueue(1, 11, content('again'))
    await context.flushSnippetContent(1, 11)
    expect(context.invoke).toHaveBeenCalledTimes(2)
  })

  it('does not stage transient failures that are retried', async () => {
    const context = await setup(true)
    context.updateSnippetContent.mockRejectedValueOnce(new Error('503'))
    context.addToUpdateContentQueue(1, 11, content('retry'))
    await vi.advanceTimersByTimeAsync(500)
    await vi.advanceTimersByTimeAsync(2000)
    expect(context.updateSnippetContent).toHaveBeenCalledTimes(2)
    expect(context.invoke).not.toHaveBeenCalled()
  })

  it('reports queued and in-flight drafts as unsaved for quit staging', async () => {
    const context = await setup()
    context.updateSnippetContent.mockImplementationOnce(
      () => new Promise<void>(() => {}),
    )
    context.addToUpdateContentQueue(1, 11, content('hung'))
    await vi.advanceTimersByTimeAsync(500)
    context.addToUpdateContentQueue(2, 22, content('queued'))
    expect(context.getUnsavedContentDrafts()).toEqual([
      draft('hung'),
      { ...draft('queued'), snippetId: 2, contentId: 22 },
    ])
    // Новый ввод того же фрагмента вытесняет летящий payload.
    context.addToUpdateContentQueue(1, 11, content('newer'))
    expect(context.getUnsavedContentDrafts()).toContainEqual(draft('newer'))
    expect(context.getUnsavedContentDrafts()).toHaveLength(2)
  })

  it('keeps a newer draft staged on quit when the older in-flight save succeeds', async () => {
    const context = await setup()
    const { useSaveRecoveryStaging } = await import('../useSaveRecoveryStaging')
    let finish!: () => void
    context.updateSnippetContent.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    context.addToUpdateContentQueue(1, 11, content('old'))
    await vi.advanceTimersByTimeAsync(500)
    context.addToUpdateContentQueue(1, 11, content('newer'))
    // Таймаут выхода: несохранённое откладывается, пока старый PATCH летит.
    await Promise.all(
      context.getUnsavedContentDrafts().map(useSaveRecoveryStaging().stageDraft),
    )
    finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(context.invoke).toHaveBeenCalledExactlyOnceWith(
      'system:recovery-stage',
      draft('newer'),
    )
  })
})
