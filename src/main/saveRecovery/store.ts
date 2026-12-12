import type {
  SaveRecoveryDraft,
  SaveRecoveryEntry,
  SaveRecoveryTarget,
} from '../types/ipc'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'

const STORE_VERSION = 1

interface StoredEntry extends SaveRecoveryEntry {
  vaultPath: string
  version: number
}

// Временный каталог в POSIX общий для всех пользователей: uid в имени не
// даёт столкнуться с чужим каталогом. В Windows uid = -1, а tmpdir и так
// принадлежит пользователю.
export function getSaveRecoveryRoot(): string {
  const { uid } = os.userInfo()
  return path.join(
    os.tmpdir(),
    uid >= 0 ? `masscode-recovery-${uid}` : 'masscode-recovery',
  )
}

// Каталог должен быть настоящим каталогом текущего пользователя с правами
// не шире 0700: иначе чужой пользователь мог бы подменить его симлинком или
// читать несохранённый текст. Небезопасный каталог не используется.
function assertPrivateDir(dir: string): void {
  const stat = fs.lstatSync(dir)
  if (stat.isSymbolicLink() || !stat.isDirectory())
    throw new Error(`Unsafe save recovery directory: ${dir}`)
  const uid = process.getuid?.()
  if (uid === undefined)
    return
  if (stat.uid !== uid)
    throw new Error(`Save recovery directory is owned by another user: ${dir}`)
  if (stat.mode & 0o077)
    fs.chmodSync(dir, 0o700)
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

// Проверяет корень и каталог vault перед чтением; false — каталога ещё нет.
function hasPrivateDir(dir: string): boolean {
  try {
    assertPrivateDir(path.dirname(dir))
    assertPrivateDir(dir)
    return true
  }
  catch (error) {
    if (isMissing(error))
      return false
    throw error
  }
}

function ensurePrivateDir(dir: string): void {
  for (const current of [path.dirname(dir), dir]) {
    try {
      fs.mkdirSync(current, { mode: 0o700 })
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST')
        throw error
    }
    assertPrivateDir(current)
  }
}

// Каталог отдельного vault: правки одного vault не предлагаются в другом.
export function getSaveRecoveryDir(root: string, vaultPath: string): string {
  const vaultId = createHash('sha256')
    .update(path.resolve(vaultPath))
    .digest('hex')
    .slice(0, 16)
  return path.join(root, vaultId)
}

// Id собирается только из числовых полей: значения из renderer не попадают
// в имя файла как есть.
export function getSaveRecoveryId(target: SaveRecoveryTarget): string {
  return target.kind === 'snippet-content'
    ? `snippet-${target.snippetId}-${target.contentId}`
    : `note-${target.noteId}`
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function parseSaveRecoveryTarget(
  input: unknown,
): SaveRecoveryTarget | null {
  const value = input as Partial<Record<string, unknown>> | null
  if (value?.kind === 'snippet-content') {
    return isId(value.snippetId) && isId(value.contentId)
      ? {
          kind: 'snippet-content',
          snippetId: value.snippetId,
          contentId: value.contentId,
        }
      : null
  }
  if (value?.kind === 'note-content')
    return isId(value.noteId) ? { kind: 'note-content', noteId: value.noteId } : null
  return null
}

export function parseSaveRecoveryDraft(
  input: unknown,
): SaveRecoveryDraft | null {
  const target = parseSaveRecoveryTarget(input)
  const value = input as Partial<Record<string, unknown>>
  if (target?.kind === 'note-content') {
    return typeof value.content === 'string'
      ? { ...target, content: value.content }
      : null
  }
  if (target?.kind === 'snippet-content') {
    const data = value.data as Partial<Record<string, unknown>> | undefined
    // Черновик частичный: присутствующие поля должны быть валидны, и хотя бы
    // одно поле обязано быть.
    const { label, language, value: text } = data ?? {}
    if (
      (label !== undefined && typeof label !== 'string')
      || (language !== undefined && typeof language !== 'string')
      || (text !== undefined && typeof text !== 'string' && text !== null)
      || (label === undefined && language === undefined && text === undefined)
    ) {
      return null
    }
    return {
      ...target,
      data: {
        ...(label !== undefined && { label }),
        ...(language !== undefined && { language }),
        ...(text !== undefined && { value: text }),
      },
    }
  }
  return null
}

function readEntry(filePath: string): StoredEntry | null {
  try {
    const entry = JSON.parse(fs.readFileSync(filePath, 'utf8')) as StoredEntry
    const draft = parseSaveRecoveryDraft(entry?.draft)
    if (
      entry.version !== STORE_VERSION
      || !draft
      || entry.id !== getSaveRecoveryId(draft)
    ) {
      return null
    }
    return entry
  }
  catch {
    return null
  }
}

// Запись идёт через временный файл и rename: оборванная запись (выход,
// нехватка места) не оставляет вместо прежней правки обрезанный JSON.
// Временные каталоги бывают общими для пользователей системы, поэтому права
// только у владельца.
function writeFileAtomic(filePath: string, content: string): void {
  const tempPath = `${filePath}.${randomBytes(6).toString('hex')}.tmp`
  try {
    fs.writeFileSync(tempPath, content, { flag: 'wx', mode: 0o600 })
    fs.renameSync(tempPath, filePath)
  }
  catch (error) {
    fs.rmSync(tempPath, { force: true })
    throw error
  }
}

export function stageDraft(
  dir: string,
  vaultPath: string,
  draft: SaveRecoveryDraft,
  baseUpdatedAt: number | null,
  now = Date.now(),
): SaveRecoveryEntry {
  const id = getSaveRecoveryId(draft)
  const filePath = path.join(dir, `${id}.json`)
  ensurePrivateDir(dir)
  const previous = readEntry(filePath)
  const entry: StoredEntry = {
    version: STORE_VERSION,
    vaultPath,
    id,
    draft,
    baseUpdatedAt,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
  }
  writeFileAtomic(filePath, JSON.stringify(entry))
  return toEntry(entry)
}

function toEntry({
  id,
  draft,
  baseUpdatedAt,
  createdAt,
  updatedAt,
}: StoredEntry): SaveRecoveryEntry {
  return { id, draft, baseUpdatedAt, createdAt, updatedAt }
}

export function listDrafts(dir: string): SaveRecoveryEntry[] {
  if (!hasPrivateDir(dir))
    return []
  return fs
    .readdirSync(dir)
    .filter(fileName => fileName.endsWith('.json'))
    .map(fileName => readEntry(path.join(dir, fileName)))
    .filter((entry): entry is StoredEntry => entry !== null)
    .map(toEntry)
    .sort((a, b) => b.updatedAt - a.updatedAt)
}

export function discardDraft(dir: string, target: SaveRecoveryTarget): void {
  if (!hasPrivateDir(dir))
    return
  fs.rmSync(path.join(dir, `${getSaveRecoveryId(target)}.json`), {
    force: true,
  })
}
