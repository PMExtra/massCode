import type { SaveRecoveryItem } from '~/main/types/ipc'
import { i18n, ipc } from '@/electron'
import { api } from '~/renderer/services/api'
import { refreshSelectedNote } from './spaces/notes/useNotes'
import { useNotesApp } from './spaces/notes/useNotesApp'
import { useSnippets } from './useSnippets'
import { useSonner } from './useSonner'
import { markPersistedStorageMutation } from './useStorageMutation'

const { updateSnippetContent } = useSnippets()
const { notesState } = useNotesApp()
const { sonner } = useSonner()

// Правки, отложенные в recovery-область после сбоя сохранения в прошлой
// сессии. Непустой список открывает диалог восстановления.
const recoveryItems = ref<SaveRecoveryItem[]>([])
const busyRecoveryId = ref<string | null>(null)
let isChecked = false

async function discardFile(item: SaveRecoveryItem) {
  await ipc.invoke('system:recovery-discard', item.draft)
}

function removeFromList(item: SaveRecoveryItem) {
  recoveryItems.value = recoveryItems.value.filter(({ id }) => id !== item.id)
}

// Один раз за запуск renderer, после загрузки vault.
async function checkSaveRecovery() {
  if (isChecked)
    return
  isChecked = true
  try {
    const items = (await ipc.invoke(
      'system:recovery-list',
      null,
    )) as SaveRecoveryItem[]
    // Текст уже лежит в записи (зависший save дописал его после таймаута
    // выхода) — спрашивать не о чем.
    const saved = items.filter(item => item.status === 'saved')
    await Promise.allSettled(saved.map(discardFile))
    recoveryItems.value = items.filter(item => item.status !== 'saved')
  }
  catch (error) {
    console.error('Failed to list staged edits:', error)
  }
}

// Применяет правку через обычный API сохранения. Для missing недоступно,
// для conflict UI явно предупреждает о перезаписи.
async function recoverItem(item: SaveRecoveryItem) {
  if (item.status === 'missing' || busyRecoveryId.value)
    return
  busyRecoveryId.value = item.id
  try {
    const { draft } = item
    if (draft.kind === 'snippet-content') {
      await updateSnippetContent(draft.snippetId, draft.contentId, draft.data)
    }
    else {
      markPersistedStorageMutation()
      await api.notes.patchNotesByIdContent(String(draft.noteId), {
        content: draft.content,
      })
      if (notesState.noteId === draft.noteId)
        await refreshSelectedNote()
    }
    removeFromList(item)
    void discardFile(item).catch(console.error)
  }
  catch (error) {
    console.error('Failed to recover staged edit:', error)
    sonner({
      message: i18n.t('saveRecovery.recoverFailed'),
      type: 'error',
    })
  }
  finally {
    busyRecoveryId.value = null
  }
}

async function discardItem(item: SaveRecoveryItem) {
  removeFromList(item)
  try {
    await discardFile(item)
  }
  catch (error) {
    console.error('Failed to discard staged edit:', error)
  }
}

// Закрытие без решения оставляет файлы: вопрос повторится при следующем
// запуске.
function closeSaveRecovery() {
  recoveryItems.value = []
}

export function useSaveRecovery() {
  return {
    busyRecoveryId,
    checkSaveRecovery,
    closeSaveRecovery,
    discardItem,
    recoverItem,
    recoveryItems,
  }
}
