import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { discardSaveRecovery, listSaveRecovery, stageSaveRecovery } from '..'
import { getSaveRecoveryRoot } from '../store'

const mock = vi.hoisted(() => ({
  getNoteById: vi.fn(),
  getSnippetById: vi.fn(),
}))

vi.mock('../../storage', () => ({
  useNotesStorage: () => ({ notes: { getNoteById: mock.getNoteById } }),
  useStorage: () => ({ snippets: { getSnippetById: mock.getSnippetById } }),
}))
vi.mock('../../storage/providers/markdown/runtime/paths', () => ({
  getVaultPath: () => '/vault',
}))
vi.mock('../../utils', () => ({ log: vi.fn() }))

let tmp: string

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'masscode-recovery-index-'))
  vi.spyOn(os, 'tmpdir').mockReturnValue(tmp)
  mock.getNoteById.mockReset()
  mock.getSnippetById.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(tmp, { recursive: true, force: true })
})

function note(content: string, updatedAt: number) {
  return {
    name: 'Note',
    content,
    updatedAt,
  }
}

it('stages the record updatedAt as base and reports the record status', () => {
  mock.getNoteById.mockReturnValue(note('saved text', 100))
  for (const noteId of [1, 2, 3, 4])
    stageSaveRecovery({ kind: 'note-content', noteId, content: 'draft' })
  expect(fs.readdirSync(getSaveRecoveryRoot())).toHaveLength(1)

  mock.getNoteById.mockImplementation((id: number) => {
    if (id === 1)
      return note('saved text', 100)
    if (id === 2)
      return note('changed elsewhere', 200)
    if (id === 3)
      return note('draft', 200)
    return null
  })
  const statuses = Object.fromEntries(
    listSaveRecovery().map(item => [item.id, [item.status, item.name]]),
  )
  expect(statuses).toEqual({
    'note-1': ['ready', 'Note'],
    'note-2': ['conflict', 'Note'],
    'note-3': ['saved', 'Note'],
    'note-4': ['missing', null],
  })
})

it('treats a missing fragment as missing and rejects invalid input', () => {
  mock.getSnippetById.mockReturnValue({
    name: 'Snippet',
    updatedAt: 100,
    contents: [{ id: 5, label: 'a', language: 'js', value: 'x' }],
  })
  const draft = {
    kind: 'snippet-content',
    snippetId: 1,
    contentId: 6,
    data: { label: 'a', language: 'js', value: 'y' },
  }
  expect(stageSaveRecovery(draft)).toBe(true)
  expect(stageSaveRecovery({ kind: 'note-content', noteId: -1 })).toBe(false)
  expect(listSaveRecovery().map(item => item.status)).toEqual(['missing'])

  expect(discardSaveRecovery(draft)).toBe(true)
  expect(listSaveRecovery()).toEqual([])
})

it('reports an unsafe directory as a staging failure and lists nothing', () => {
  mock.getNoteById.mockReturnValue(null)
  const elsewhere = fs.mkdtempSync(path.join(tmp, 'elsewhere-'))
  fs.symlinkSync(elsewhere, getSaveRecoveryRoot())
  expect(
    stageSaveRecovery({ kind: 'note-content', noteId: 1, content: 'x' }),
  ).toBe(false)
  expect(listSaveRecovery()).toEqual([])
  expect(discardSaveRecovery({ kind: 'note-content', noteId: 1 })).toBe(false)
  expect(fs.readdirSync(elsewhere)).toEqual([])
})
