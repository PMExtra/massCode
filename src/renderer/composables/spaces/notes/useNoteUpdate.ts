import { markUserEdit } from '@/composables/useStorageMutation'
import { useNotes } from './useNotes'

interface NoteUpdateQueueItem {
  data: Parameters<ReturnType<typeof useNotes>['updateNote']>[1]
  noteId: number
}

const UPDATE_DEBOUNCE_TIME = 500

const { updateNote } = useNotes()
const updateQueue = ref<Map<string, NoteUpdateQueueItem>>(new Map())
// Дебаунс по ключу заметки: общий таймер терял бы правку заметки A, если в
// окне дебаунса тронули заметку B. Свои таймеры также позволяют сбросить
// очередь перед выходом из приложения.
const updateTimers = new Map<string, ReturnType<typeof setTimeout>>()
const inFlightUpdates = new Set<Promise<void>>()

function flushUpdate(queueKey: string): Promise<void> {
  clearTimeout(updateTimers.get(queueKey))
  updateTimers.delete(queueKey)
  const update = updateQueue.value.get(queueKey)

  if (!update) {
    return Promise.resolve()
  }

  updateQueue.value.delete(queueKey)
  const saving = updateNote(update.noteId, update.data)
  inFlightUpdates.add(saving)
  void saving.finally(() => inFlightUpdates.delete(saving)).catch(() => {})
  return saving
}

function addToUpdateQueue(
  noteId: number,
  data: Parameters<ReturnType<typeof useNotes>['updateNote']>[1],
) {
  markUserEdit()
  const queueKey = `${noteId}`
  updateQueue.value.set(queueKey, {
    data,
    noteId,
  })
  clearTimeout(updateTimers.get(queueKey))
  updateTimers.set(
    queueKey,
    setTimeout(() => {
      void flushUpdate(queueKey).catch(console.error)
    }, UPDATE_DEBOUNCE_TIME),
  )
}

// Сохраняет отложенные правки всех заметок без ожидания дебаунса, включая уже
// летящие запросы — нужно перед выходом из приложения.
async function flushAllNoteUpdates() {
  // Сначала дожидаемся летящих PATCH, чтобы новое имя не обогнало старое;
  // таймеры гасим заранее, чтобы дебаунс не отправил payload в обход.
  for (const timer of updateTimers.values())
    clearTimeout(timer)
  updateTimers.clear()
  const inFlightResults = await Promise.allSettled([...inFlightUpdates])
  const results = [
    ...inFlightResults,
    ...(await Promise.allSettled(
      [...updateQueue.value.keys()].map(flushUpdate),
    )),
  ]
  const failed = results.find(result => result.status === 'rejected')
  if (failed)
    throw failed.reason
}

export function useNoteUpdate() {
  return {
    addToUpdateQueue,
    flushAllNoteUpdates,
  }
}
