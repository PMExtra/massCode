import type { SaveRecoveryDraft } from '../../types/ipc'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  discardDraft,
  getSaveRecoveryDir,
  getSaveRecoveryRoot,
  listDrafts,
  parseSaveRecoveryDraft,
  parseSaveRecoveryTarget,
  stageDraft,
} from '../store'

function snippetDraft(value: string): SaveRecoveryDraft {
  return {
    kind: 'snippet-content',
    snippetId: 1,
    contentId: 2,
    data: { label: 'main', language: 'js', value },
  }
}
const noteDraft: SaveRecoveryDraft = {
  kind: 'note-content',
  noteId: 7,
  content: 'note',
}

let root: string
let dir: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'masscode-recovery-test-'))
  dir = getSaveRecoveryDir(root, '/vault/a')
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('save recovery store', () => {
  it('stages drafts per key and lists them newest first', () => {
    stageDraft(dir, '/vault/a', snippetDraft('v1'), 100, 1000)
    stageDraft(dir, '/vault/a', noteDraft, 200, 2000)

    expect(listDrafts(dir)).toEqual([
      {
        id: 'note-7',
        draft: noteDraft,
        baseUpdatedAt: 200,
        createdAt: 2000,
        updatedAt: 2000,
      },
      {
        id: 'snippet-1-2',
        draft: snippetDraft('v1'),
        baseUpdatedAt: 100,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ])
  })

  it('replaces the draft of the same key and keeps when it was first staged', () => {
    stageDraft(dir, '/vault/a', snippetDraft('v1'), 100, 1000)
    stageDraft(dir, '/vault/a', snippetDraft('v2'), 150, 3000)

    expect(listDrafts(dir)).toEqual([
      {
        id: 'snippet-1-2',
        draft: snippetDraft('v2'),
        baseUpdatedAt: 150,
        createdAt: 1000,
        updatedAt: 3000,
      },
    ])
  })

  it('discards a staged draft', () => {
    stageDraft(dir, '/vault/a', snippetDraft('v1'), 100)
    stageDraft(dir, '/vault/a', noteDraft, 100)
    discardDraft(dir, { kind: 'snippet-content', snippetId: 1, contentId: 2 })
    // Повторное удаление отсутствующего файла не ошибка.
    discardDraft(dir, { kind: 'snippet-content', snippetId: 1, contentId: 2 })

    expect(listDrafts(dir).map(entry => entry.id)).toEqual(['note-7'])
  })

  it('scopes drafts to the vault', () => {
    stageDraft(dir, '/vault/a', noteDraft, 100)
    const otherDir = getSaveRecoveryDir(root, '/vault/b')

    expect(otherDir).not.toBe(dir)
    expect(getSaveRecoveryDir(root, '/vault/a/')).toBe(dir)
    expect(listDrafts(otherDir)).toEqual([])
    expect(listDrafts(dir)).toHaveLength(1)
  })

  it('writes atomically, leaving no temp files and skipping broken entries', () => {
    stageDraft(dir, '/vault/a', noteDraft, 100)
    fs.writeFileSync(path.join(dir, 'note-8.json'), '{"truncated')
    fs.writeFileSync(path.join(dir, 'note-9.json.abc.tmp'), '{}')

    expect(fs.readdirSync(dir).filter(name => name.startsWith('note-7'))).toEqual(
      ['note-7.json'],
    )
    expect(listDrafts(dir).map(entry => entry.id)).toEqual(['note-7'])
  })

  it('keeps the previous draft when writing a replacement fails', () => {
    stageDraft(dir, '/vault/a', snippetDraft('v1'), 100, 1000)
    const target = path.join(dir, 'snippet-1-2.json')
    // Сбой на rename: временный файл записан, но цель не заменена.
    const renameSync = fs.renameSync
    fs.renameSync = () => {
      throw new Error('EIO')
    }
    try {
      expect(() =>
        stageDraft(dir, '/vault/a', snippetDraft('v2'), 100, 2000),
      ).toThrow('EIO')
    }
    finally {
      fs.renameSync = renameSync
    }

    expect(JSON.parse(fs.readFileSync(target, 'utf8')).draft).toEqual(
      snippetDraft('v1'),
    )
    expect(fs.readdirSync(dir)).toEqual(['snippet-1-2.json'])
  })

  it('returns an empty list when nothing was staged', () => {
    expect(listDrafts(dir)).toEqual([])
  })

  it('validates renderer input before it reaches a file name', () => {
    expect(parseSaveRecoveryDraft(noteDraft)).toEqual(noteDraft)
    expect(parseSaveRecoveryDraft(snippetDraft('v'))).toEqual(snippetDraft('v'))
    expect(
      parseSaveRecoveryDraft({ ...noteDraft, noteId: '../../etc' }),
    ).toBeNull()
    expect(parseSaveRecoveryDraft({ ...noteDraft, content: 1 })).toBeNull()
    // Черновик частичный: достаточно одного валидного поля.
    expect(
      parseSaveRecoveryDraft({ ...snippetDraft('v'), data: { label: 'x' } }),
    ).toEqual({ ...snippetDraft('v'), data: { label: 'x' } })
    expect(
      parseSaveRecoveryDraft({ ...snippetDraft('v'), data: {} }),
    ).toBeNull()
    expect(
      parseSaveRecoveryDraft({ ...snippetDraft('v'), data: { value: 1 } }),
    ).toBeNull()
    expect(parseSaveRecoveryTarget({ kind: 'note-content', noteId: 0 })).toBeNull()
    expect(parseSaveRecoveryTarget({ kind: 'other', noteId: 1 })).toBeNull()
  })
})

describe.skipIf(process.platform === 'win32')('save recovery directory safety', () => {
  const modeOf = (target: string) => fs.statSync(target).mode & 0o777

  it('puts the uid into the root name and creates private directories', () => {
    expect(path.basename(getSaveRecoveryRoot())).toBe(
      `masscode-recovery-${os.userInfo().uid}`,
    )
    const nestedRoot = path.join(root, 'nested')
    const nestedDir = getSaveRecoveryDir(nestedRoot, '/vault/a')
    stageDraft(nestedDir, '/vault/a', noteDraft, 1)
    expect(modeOf(nestedRoot)).toBe(0o700)
    expect(modeOf(nestedDir)).toBe(0o700)
    expect(modeOf(path.join(nestedDir, 'note-7.json'))).toBe(0o600)
  })

  it('refuses a symlinked root or vault directory', () => {
    const target = fs.mkdtempSync(path.join(root, 'target-'))
    const linkedRoot = path.join(root, 'linked-root')
    fs.symlinkSync(target, linkedRoot)
    const linkedRootDir = getSaveRecoveryDir(linkedRoot, '/vault/a')
    expect(() => stageDraft(linkedRootDir, '/vault/a', noteDraft, 1)).toThrow(
      'Unsafe',
    )
    expect(() => listDrafts(linkedRootDir)).toThrow('Unsafe')

    fs.symlinkSync(target, dir)
    expect(() => stageDraft(dir, '/vault/a', noteDraft, 1)).toThrow('Unsafe')
    expect(() =>
      discardDraft(dir, { kind: 'note-content', noteId: 7 }),
    ).toThrow('Unsafe')
    expect(fs.readdirSync(target)).toEqual([])
  })

  it('refuses a directory owned by another user', () => {
    stageDraft(dir, '/vault/a', noteDraft, 1)
    vi.spyOn(process, 'getuid').mockReturnValue(process.getuid!() + 1)
    expect(() => stageDraft(dir, '/vault/a', noteDraft, 1)).toThrow(
      'another user',
    )
    expect(() => listDrafts(dir)).toThrow('another user')
  })

  it('tightens loose permissions and refuses when that fails', () => {
    stageDraft(dir, '/vault/a', noteDraft, 1)
    fs.chmodSync(dir, 0o755)
    expect(listDrafts(dir)).toHaveLength(1)
    expect(modeOf(dir)).toBe(0o700)

    fs.chmodSync(dir, 0o777)
    const chmodSync = fs.chmodSync
    fs.chmodSync = () => {
      throw new Error('EPERM')
    }
    try {
      expect(() => stageDraft(dir, '/vault/a', noteDraft, 2)).toThrow('EPERM')
      expect(() => listDrafts(dir)).toThrow('EPERM')
    }
    finally {
      fs.chmodSync = chmodSync
    }
  })
})
