import type { SaveRecoveryDraft, SaveRecoveryTarget } from '~/main/types/ipc'
import { ipc } from '@/electron'

// Ключи, отложенные в recovery-область в этой сессии: успешное сохранение
// чистит только их, без IPC на каждый обычный save.
const stagedKeys = new Set<string>()

function getTargetKey(target: SaveRecoveryTarget) {
  return target.kind === 'snippet-content'
    ? `snippet-${target.snippetId}-${target.contentId}`
    : `note-${target.noteId}`
}

// Best effort: сбой записи в recovery-область не должен ломать сохранение
// или выход из приложения.
async function stageDraft(draft: SaveRecoveryDraft): Promise<void> {
  stagedKeys.add(getTargetKey(draft))
  try {
    await ipc.invoke('system:recovery-stage', draft)
  }
  catch (error) {
    console.error('Failed to stage unsaved edit:', error)
  }
}

async function clearStagedDraft(target: SaveRecoveryTarget): Promise<void> {
  if (!stagedKeys.delete(getTargetKey(target)))
    return
  try {
    await ipc.invoke('system:recovery-discard', target)
  }
  catch (error) {
    console.error('Failed to clear staged edit:', error)
  }
}

export function useSaveRecoveryStaging() {
  return { clearStagedDraft, stageDraft }
}
