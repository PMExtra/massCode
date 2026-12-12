import type { SnippetContentsAdd } from '@/services/api/generated'
import { describe, expect, it } from 'vitest'
import { createTabRename } from '../tabRename'

const fragment: SnippetContentsAdd = {
  label: 'Fragment 1',
  language: 'plain_text',
  value: '',
}

function typeName(
  rename: ReturnType<typeof createTabRename>,
  name: string,
  start = fragment,
) {
  let current = start
  for (let i = 1; i <= name.length; i++)
    current = { ...current, ...rename.input(current, name.slice(0, i)) }
  return current
}

describe('createTabRename', () => {
  it('does not detect the language while typing', () => {
    const rename = createTabRename()

    expect(rename.input(fragment, 'main.p')).toEqual({ label: 'main.p' })
    expect(rename.input(fragment, 'main.py')).toEqual({ label: 'main.py' })
  })

  it('saves the final label with the detected language on confirm', () => {
    const rename = createTabRename()
    const current = typeName(rename, 'main.py')

    expect(rename.confirm(current, 'main.py', 'plain_text')).toEqual({
      label: 'main.py',
      language: 'python',
    })
  })

  it('does not detect the language on cancel', () => {
    const rename = createTabRename()
    const current = typeName(rename, 'main.py')
    rename.cancel()

    expect(rename.confirm(current, 'main.py', 'plain_text')).toBeUndefined()
  })

  it('does not detect the language when the name is unchanged', () => {
    const rename = createTabRename()
    typeName(rename, 'main.py')
    rename.input(fragment, 'Fragment 1')

    expect(rename.confirm(fragment, 'Fragment 1', 'plain_text')).toBeUndefined()
  })

  it('does not detect the language without input', () => {
    const rename = createTabRename()

    expect(rename.confirm(fragment, 'main.py', 'plain_text')).toBeUndefined()
  })

  it('keeps a non-default language of a non-empty fragment', () => {
    const rename = createTabRename()
    const base = { ...fragment, language: 'ruby', value: 'puts 1' }
    rename.input(base, 'main.py')

    expect(
      rename.confirm({ ...base, label: 'main.py' }, 'main.py', 'plain_text'),
    ).toBeUndefined()
  })

  it('starts a new snapshot after confirm', () => {
    const rename = createTabRename()
    const base = { ...fragment, value: 'print(1)' }
    const current = typeName(rename, 'main.py', base)
    const renamed = {
      ...current,
      ...rename.confirm(current, 'main.py', 'plain_text'),
    }

    expect(renamed.language).toBe('python')
    rename.input(renamed, 'main.ts')
    expect(
      rename.confirm({ ...renamed, label: 'main.ts' }, 'main.ts', 'plain_text'),
    ).toBeUndefined()
  })
})
