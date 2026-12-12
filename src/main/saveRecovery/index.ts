import type {
  SaveRecoveryDraft,
  SaveRecoveryItem,
  SaveRecoveryStatus,
} from '../types/ipc'
import { useNotesStorage, useStorage } from '../storage'
import { getVaultPath } from '../storage/providers/markdown/runtime/paths'
import { log } from '../utils'
import {
  discardDraft,
  getSaveRecoveryDir,
  getSaveRecoveryRoot,
  listDrafts,
  parseSaveRecoveryDraft,
  parseSaveRecoveryTarget,
  stageDraft,
} from './store'

interface RecordState {
  name: string
  updatedAt: number
  // Запись уже содержит отложенный текст (например, зависший save всё же
  // дописал его после таймаута выхода).
  matches: boolean
}

function currentDir() {
  const vaultPath = getVaultPath()
  return { dir: getSaveRecoveryDir(getSaveRecoveryRoot(), vaultPath), vaultPath }
}

function findRecord(draft: SaveRecoveryDraft): RecordState | null {
  try {
    if (draft.kind === 'note-content') {
      const note = useNotesStorage().notes.getNoteById(draft.noteId)
      return note
        ? {
            name: note.name,
            updatedAt: note.updatedAt,
            matches: note.content === draft.content,
          }
        : null
    }
    const snippet = useStorage().snippets.getSnippetById(draft.snippetId)
    const content = snippet?.contents.find(item => item.id === draft.contentId)
    if (!snippet || !content)
      return null
    const { label, language, value } = draft.data
    return {
      name: snippet.name,
      updatedAt: snippet.updatedAt,
      // Сравниваются только поля, которые есть в частичном черновике.
      matches:
        (label === undefined || content.label === label)
        && (language === undefined || content.language === language)
        && (value === undefined || content.value === value),
    }
  }
  catch (error) {
    log('save-recovery:find-record', error)
    return null
  }
}

export function stageSaveRecovery(input: unknown): boolean {
  const draft = parseSaveRecoveryDraft(input)
  if (!draft)
    return false
  try {
    const { dir, vaultPath } = currentDir()
    stageDraft(dir, vaultPath, draft, findRecord(draft)?.updatedAt ?? null)
    return true
  }
  catch (error) {
    // Сбой отложения не должен блокировать ни сохранение, ни выход.
    log('save-recovery:stage', error)
    return false
  }
}

function listEntries() {
  try {
    return listDrafts(currentDir().dir)
  }
  catch (error) {
    log('save-recovery:list', error)
    return []
  }
}

export function listSaveRecovery(): SaveRecoveryItem[] {
  return listEntries().map((entry) => {
    const record = findRecord(entry.draft)
    let status: SaveRecoveryStatus = 'ready'
    if (!record)
      status = 'missing'
    else if (record.matches)
      status = 'saved'
    // Без базы изменения записи не проверить — считаем их возможными.
    else if (entry.baseUpdatedAt === null || record.updatedAt > entry.baseUpdatedAt)
      status = 'conflict'
    return { ...entry, name: record?.name ?? null, status }
  })
}

export function discardSaveRecovery(input: unknown): boolean {
  const target = parseSaveRecoveryTarget(input)
  if (!target)
    return false
  try {
    discardDraft(currentDir().dir, target)
    return true
  }
  catch (error) {
    log('save-recovery:discard', error)
    return false
  }
}
