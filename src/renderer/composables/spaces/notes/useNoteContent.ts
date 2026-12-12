import type { SaveRecoveryDraft } from '~/main/types/ipc'
import { useSaveRecoveryStaging } from '@/composables/useSaveRecoveryStaging'
import { markPersistedStorageMutation } from '@/composables/useStorageMutation'
import { isRetriableSaveError } from '@/utils'
import { api } from '~/renderer/services/api'
import { notes, selectedNoteRecord } from './useNotes'
import { notesBySearch } from './useNoteSearch'

// --- Module-level state ---

// Очереди не нужны в реактивности: на них никто не подписан, а операции
// выполняются на каждый keystroke.
const contentUpdateQueue = new Map<number, string>()
const contentUpdateTimers = new Map<number, ReturnType<typeof setTimeout>>()
const inFlightContentUpdates = new Map<number, Promise<void>>()
// Текст летящих PATCH: при таймауте выхода он ещё не сохранён.
const inFlightContents = new Map<number, string>()
const versions = new Map<number, number>()

const CONTENT_UPDATE_DEBOUNCE_MS = 500
const CONTENT_UPDATE_RETRY_MS = 2000
// Backoff растёт экспоненциально до потолка: без него клиентская ошибка или
// лежащий API-сервер молотили бы PATCH каждые 2 секунды бесконечно.
const CONTENT_UPDATE_RETRY_MAX_MS = 60_000

const retryAttemptsByNoteId = new Map<number, number>()

const { clearStagedDraft, stageDraft } = useSaveRecoveryStaging()

function nextRetryDelay(noteId: number): number {
  const attempts = (retryAttemptsByNoteId.get(noteId) ?? 0) + 1
  retryAttemptsByNoteId.set(noteId, attempts)
  return Math.min(
    CONTENT_UPDATE_RETRY_MS * 2 ** (attempts - 1),
    CONTENT_UPDATE_RETRY_MAX_MS,
  )
}

// --- Functions ---

function updateLocalNoteContent(noteId: number, content: string) {
  const now = Date.now()

  // Контент хранится только в полной записи выбранной заметки.
  // Мутация без замены объекта: редактор уже содержит этот текст,
  // реактивный каскад на каждый keystroke не нужен.
  const record = selectedNoteRecord.value
  if (record?.id === noteId) {
    record.content = content
    record.updatedAt = now
  }

  function touchCollection(collection?: { id: number, updatedAt: number }[]) {
    const note = collection?.find(item => item.id === noteId)
    if (note) {
      note.updatedAt = now
    }
  }

  touchCollection(notes.value)
  touchCollection(notesBySearch.value)
}

function scheduleContentUpdate(
  noteId: number,
  delayMs = CONTENT_UPDATE_DEBOUNCE_MS,
) {
  const currentTimer = contentUpdateTimers.get(noteId)
  if (currentTimer) {
    clearTimeout(currentTimer)
  }

  const timer = setTimeout(() => {
    contentUpdateTimers.delete(noteId)
    void flushContentUpdate(noteId).catch(console.error)
  }, delayMs)

  contentUpdateTimers.set(noteId, timer)
}

function flushContentUpdate(noteId: number): Promise<void> {
  const pending = inFlightContentUpdates.get(noteId)
  if (pending)
    return pending
  const content = contentUpdateQueue.get(noteId)
  if (content === undefined)
    return Promise.resolve()
  clearTimeout(contentUpdateTimers.get(noteId))
  contentUpdateTimers.delete(noteId)
  contentUpdateQueue.delete(noteId)
  inFlightContents.set(noteId, content)
  const version = versions.get(noteId) ?? 0
  const request = (async () => {
    try {
      markPersistedStorageMutation()
      await api.notes.patchNotesByIdContent(String(noteId), { content })
      retryAttemptsByNoteId.delete(noteId)
      // A successful save makes an earlier staged draft of this note obsolete,
      // unless a newer draft is queued: it may have been staged on quit while
      // this request was still in flight.
      if (contentUpdateQueue.has(noteId))
        scheduleContentUpdate(noteId)
      else
        void clearStagedDraft({ kind: 'note-content', noteId })
    }
    catch (error) {
      // Keep permanent failures too, but only retry transient errors automatically.
      if (!contentUpdateQueue.has(noteId))
        contentUpdateQueue.set(noteId, content)
      // A permanent failure will not retry by itself: stage the latest draft
      // so it survives a restart.
      if (!isRetriableSaveError(error)) {
        void stageDraft({
          kind: 'note-content',
          noteId,
          content: contentUpdateQueue.get(noteId)!,
        })
      }
      if ((versions.get(noteId) ?? 0) > version)
        scheduleContentUpdate(noteId)
      else if (isRetriableSaveError(error))
        scheduleContentUpdate(noteId, nextRetryDelay(noteId))
      throw error
    }
    finally {
      inFlightContentUpdates.delete(noteId)
      inFlightContents.delete(noteId)
    }
  })()
  inFlightContentUpdates.set(noteId, request)
  return request
}

// Drain only this note, including edits queued while its PATCH was in flight.
// Failure leaves the latest draft queued.
async function flushNoteContent(noteId: number): Promise<void> {
  while (contentUpdateQueue.has(noteId) || inFlightContentUpdates.has(noteId))
    await flushContentUpdate(noteId)
}

// A failed in-flight save must not strand a newer draft on quit: if the failure
// scheduled a resend (newer draft or transient error), try once more.
async function flushNoteContentBeforeLeave(noteId: number): Promise<void> {
  try {
    await flushNoteContent(noteId)
  }
  catch (error) {
    if (!contentUpdateTimers.has(noteId))
      throw error
    await flushNoteContent(noteId)
  }
}

// Drain every note before the app quits or reloads.
async function flushAllNoteContent(): Promise<void> {
  const noteIds = new Set([
    ...contentUpdateQueue.keys(),
    ...inFlightContentUpdates.keys(),
  ])
  const results = await Promise.allSettled(
    [...noteIds].map(flushNoteContentBeforeLeave),
  )
  const failed = results.find(result => result.status === 'rejected')
  if (failed)
    throw failed.reason
}

// Drafts not yet written to disk (queued or in flight), for staging after a
// failed or timed-out flush before leaving.
function getUnsavedNoteDrafts(): SaveRecoveryDraft[] {
  const contents = new Map([...inFlightContents, ...contentUpdateQueue])
  return [...contents].map(([noteId, content]) => ({
    kind: 'note-content',
    noteId,
    content,
  }))
}

function hasBusyNoteContentUpdates() {
  return contentUpdateTimers.size > 0 || inFlightContentUpdates.size > 0
}

function updateNoteContent(noteId: number, content: string) {
  updateLocalNoteContent(noteId, content)
  contentUpdateQueue.set(noteId, content)
  const version = (versions.get(noteId) ?? 0) + 1
  versions.set(noteId, version)
  // Новый ввод сбрасывает backoff: пользователь активен, сохранение снова
  // пробуется быстро.
  retryAttemptsByNoteId.delete(noteId)

  if (inFlightContentUpdates.has(noteId)) {
    return
  }

  scheduleContentUpdate(noteId)
}

export function useNoteContent() {
  return {
    flushAllNoteContent,
    flushNoteContent,
    getUnsavedNoteDrafts,
    hasBusyNoteContentUpdates,
    updateNoteContent,
  }
}
