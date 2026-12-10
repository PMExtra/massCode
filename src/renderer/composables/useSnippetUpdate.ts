import type {
  SnippetContentsUpdate,
  SnippetsUpdate,
} from '../services/api/generated'
import type { SaveRecoveryDraft } from '~/main/types/ipc'
import { isRetriableSaveError } from '@/utils'
import { useSaveRecoveryStaging } from './useSaveRecoveryStaging'
import { useSnippets } from './useSnippets'
import { markUserEdit } from './useStorageMutation'

interface UpdateQueueItem {
  snippetId: number
  data: SnippetsUpdate
}

interface UpdateContentQueueItem {
  snippetId: number
  contentId: number
  data: SnippetContentsUpdate
}

const UPDATE_DEBOUNCE_TIME = 500
const UPDATE_RETRY_TIME = 2000
// Backoff растёт экспоненциально до потолка: без него клиентская ошибка или
// лежащий API-сервер молотили бы PATCH каждые 2 секунды бесконечно.
const UPDATE_RETRY_MAX_TIME = 60_000

const { updateSnippetContent, updateSnippet } = useSnippets()
const { clearStagedDraft, stageDraft } = useSaveRecoveryStaging()

const updateQueue = ref<Map<string, UpdateQueueItem>>(new Map())
const updateContentQueue = ref<Map<string, UpdateContentQueueItem>>(new Map())
const metadataUpdateTimers = ref<Map<string, ReturnType<typeof setTimeout>>>(
  new Map(),
)
const contentUpdateTimers = ref<Map<string, ReturnType<typeof setTimeout>>>(
  new Map(),
)
const inFlightContentPatches = ref<Map<string, SnippetContentsUpdate>>(
  new Map(),
)
const inFlightMetadataUpdates = new Set<Promise<void>>()
const inFlightContentUpdates = new Map<string, Promise<void>>()
// Payload летящих PATCH: при таймауте выхода они ещё не сохранены и должны
// попасть в recovery-область.
const inFlightContentItems = new Map<string, UpdateContentQueueItem>()
const retryAttemptsByKey = ref<Map<string, number>>(new Map())

function nextRetryDelay(key: string): number {
  const attempts = (retryAttemptsByKey.value.get(key) ?? 0) + 1
  retryAttemptsByKey.value.set(key, attempts)
  return Math.min(
    UPDATE_RETRY_TIME * 2 ** (attempts - 1),
    UPDATE_RETRY_MAX_TIME,
  )
}

// Дебаунс метаданных — по ключу сниппета: общий таймер терял бы обновление
// сниппета A, если в окне дебаунса тронули сниппет B (payload A остался бы
// в очереди навсегда).
function scheduleMetadataUpdate(
  snippetId: number,
  delayMs = UPDATE_DEBOUNCE_TIME,
) {
  const key = `${snippetId}`
  const pendingTimer = metadataUpdateTimers.value.get(key)
  if (pendingTimer) {
    clearTimeout(pendingTimer)
  }

  const timer = setTimeout(() => {
    metadataUpdateTimers.value.delete(key)
    void flushMetadataUpdate(snippetId)
  }, delayMs)

  metadataUpdateTimers.value.set(key, timer)
}

function flushMetadataUpdate(snippetId: number): Promise<void> {
  const key = `${snippetId}`
  const update = updateQueue.value.get(key)
  if (!update) {
    return Promise.resolve()
  }

  updateQueue.value.delete(key)

  const saving = (async () => {
    try {
      await updateSnippet(update.snippetId, update.data)
      retryAttemptsByKey.value.delete(key)
    }
    catch (error) {
      console.error(error)

      // Временный сбой возвращает payload в очередь и ретраит с backoff:
      // иначе правка метаданных молча гибла бы. Более свежий ввод приоритетнее.
      if (isRetriableSaveError(error) && !updateQueue.value.has(key)) {
        updateQueue.value.set(key, update)
        scheduleMetadataUpdate(snippetId, nextRetryDelay(key))
      }
    }
  })()
  // Выход из приложения ждёт и уже отправленные PATCH, а не только очередь.
  inFlightMetadataUpdates.add(saving)
  void saving.finally(() => inFlightMetadataUpdates.delete(saving))
  return saving
}

function getContentUpdateKey(snippetId: number, contentId: number) {
  return `${snippetId}-${contentId}`
}

function toRecoveryDraft({
  snippetId,
  contentId,
  data,
}: UpdateContentQueueItem): SaveRecoveryDraft {
  return {
    kind: 'snippet-content',
    snippetId,
    contentId,
    data: { ...data },
  }
}

function flushContentUpdate(key: string): Promise<void> {
  const pending = inFlightContentUpdates.get(key)
  if (pending)
    return pending
  const update = updateContentQueue.value.get(key)
  if (!update)
    return Promise.resolve()

  updateContentQueue.value.delete(key)
  inFlightContentPatches.value.set(key, update.data)
  inFlightContentItems.set(key, update)

  const saving = (async () => {
    let failed = false
    let shouldRetry = false
    try {
      await updateSnippetContent(
        update.snippetId,
        update.contentId,
        update.data,
      )
      retryAttemptsByKey.value.delete(key)
      // Сохранение прошло — ранее отложенная правка этого ключа устарела,
      // если только в очереди нет более нового черновика: его могли отложить
      // при выходе, пока этот PATCH ещё летел.
      if (!updateContentQueue.value.has(key))
        void clearStagedDraft(toRecoveryDraft(update))
    }
    catch (error) {
      failed = true
      shouldRetry = isRetriableSaveError(error)
      const queued = updateContentQueue.value.get(key)
      // Свежий PATCH может менять другие поля. Сохраняем прежние поля,
      // отдавая приоритет более свежим значениям.
      if (!queued) {
        updateContentQueue.value.set(key, update)
      }
      else {
        updateContentQueue.value.set(key, {
          ...queued,
          data: { ...update.data, ...queued.data },
        })
      }
      // Окончательный отказ сам не повторится: последний черновик ключа
      // откладывается в recovery-область, чтобы пережить перезапуск.
      if (!shouldRetry)
        void stageDraft(toRecoveryDraft(updateContentQueue.value.get(key)!))
      throw error
    }
    finally {
      inFlightContentPatches.value.delete(key)
      inFlightContentUpdates.delete(key)
      inFlightContentItems.delete(key)
      const queued = updateContentQueue.value.get(key)
      if (queued && (!failed || shouldRetry || queued !== update)) {
        scheduleContentUpdate(
          key,
          shouldRetry ? nextRetryDelay(key) : undefined,
        )
      }
    }
  })()
  inFlightContentUpdates.set(key, saving)
  return saving
}

async function drainContentUpdate(key: string) {
  do {
    const timer = contentUpdateTimers.value.get(key)
    if (timer) {
      clearTimeout(timer)
      contentUpdateTimers.value.delete(key)
    }
    await flushContentUpdate(key)
  } while (
    updateContentQueue.value.has(key)
    || inFlightContentUpdates.has(key)
  )
}

function flushSnippetContent(snippetId: number, contentId: number) {
  return drainContentUpdate(getContentUpdateKey(snippetId, contentId))
}

// На выходе неудачный летящий PATCH не должен оставлять неотправленным более
// свежий черновик: если модуль сам запланировал повторную отправку (новый ввод
// или временная ошибка), пробуем ещё раз, но не больше одного раза.
async function drainContentUpdateBeforeLeave(key: string) {
  try {
    await drainContentUpdate(key)
  }
  catch (error) {
    if (!contentUpdateTimers.value.has(key))
      throw error
    await drainContentUpdate(key)
  }
}

function clearMetadataUpdateTimers() {
  for (const timer of metadataUpdateTimers.value.values())
    clearTimeout(timer)
  metadataUpdateTimers.value.clear()
}

async function flushAllMetadataUpdates() {
  // Сначала дожидаемся летящих PATCH: иначе новый payload мог бы обогнать
  // старый, а упавший старый — вернуться в пустую очередь и затереть новый.
  // Таймеры гасим до ожидания, чтобы дебаунс не отправил payload в обход.
  clearMetadataUpdateTimers()
  await Promise.allSettled([...inFlightMetadataUpdates])
  // Упавший летящий PATCH мог вернуть payload в очередь с retry-таймером.
  clearMetadataUpdateTimers()
  await Promise.allSettled(
    [...updateQueue.value.values()].map(({ snippetId }) =>
      flushMetadataUpdate(snippetId),
    ),
  )
}

// Сохраняет все отложенные правки (контент и метаданные) без ожидания
// дебаунса, включая уже летящие запросы — нужно перед выходом из приложения.
async function flushAllUpdates() {
  const contentKeys = new Set([
    ...updateContentQueue.value.keys(),
    ...inFlightContentUpdates.keys(),
  ])
  const results = await Promise.allSettled([
    flushAllMetadataUpdates(),
    ...[...contentKeys].map(drainContentUpdateBeforeLeave),
  ])
  const failed = results.find(result => result.status === 'rejected')
  if (failed)
    throw failed.reason
}

// Черновики контента, ещё не записанные на диск (в очереди или в полёте):
// после неудачного или прерванного таймаутом сброса перед выходом.
function getUnsavedContentDrafts(): SaveRecoveryDraft[] {
  const items = new Map(inFlightContentItems)
  // Очередь хранит только изменённые поля: поля летящего PATCH, которых нет
  // в более свежей правке, тоже ещё не сохранены.
  for (const [key, item] of updateContentQueue.value) {
    const inFlight = items.get(key)
    items.set(
      key,
      inFlight ? { ...item, data: { ...inFlight.data, ...item.data } } : item,
    )
  }
  return [...items.values()].map(toRecoveryDraft)
}

function scheduleContentUpdate(key: string, delayMs = UPDATE_DEBOUNCE_TIME) {
  const pendingTimer = contentUpdateTimers.value.get(key)
  if (pendingTimer) {
    clearTimeout(pendingTimer)
  }

  const timer = setTimeout(() => {
    contentUpdateTimers.value.delete(key)
    void flushContentUpdate(key).catch(error => console.error(error))
  }, delayMs)

  contentUpdateTimers.value.set(key, timer)
}

function addToUpdateQueue(snippetId: number, data: SnippetsUpdate) {
  markUserEdit()
  const key = `${snippetId}`
  updateQueue.value.set(key, {
    snippetId,
    data: { ...updateQueue.value.get(key)?.data, ...data },
  })
  // Новый ввод сбрасывает backoff: пользователь активен, сохранение снова
  // пробуется быстро.
  retryAttemptsByKey.value.delete(key)
  scheduleMetadataUpdate(snippetId)
}

function addToUpdateContentQueue(
  snippetId: number,
  contentId: number,
  data: SnippetContentsUpdate,
) {
  markUserEdit()
  const key = getContentUpdateKey(snippetId, contentId)
  updateContentQueue.value.set(key, {
    snippetId,
    contentId,
    data: { ...updateContentQueue.value.get(key)?.data, ...data },
  })
  retryAttemptsByKey.value.delete(key)

  if (inFlightContentPatches.value.has(key)) {
    return
  }

  scheduleContentUpdate(key)
}

function getPendingContentUpdate(snippetId: number, contentId: number) {
  const key = getContentUpdateKey(snippetId, contentId)
  const inFlight = inFlightContentPatches.value.get(key)
  const queued = updateContentQueue.value.get(key)?.data
  return inFlight && queued ? { ...inFlight, ...queued } : (queued ?? inFlight)
}

function isContentUpdateBusy(snippetId: number, contentId: number) {
  const key = getContentUpdateKey(snippetId, contentId)
  return (
    updateContentQueue.value.has(key) || inFlightContentPatches.value.has(key)
  )
}

function hasBusyContentUpdates() {
  return (
    updateContentQueue.value.size > 0 || inFlightContentPatches.value.size > 0
  )
}

export function useSnippetUpdate() {
  return {
    addToUpdateContentQueue,
    addToUpdateQueue,
    getPendingContentUpdate,
    flushAllUpdates,
    flushSnippetContent,
    getUnsavedContentDrafts,
    hasBusyContentUpdates,
    isContentUpdateBusy,
  }
}
