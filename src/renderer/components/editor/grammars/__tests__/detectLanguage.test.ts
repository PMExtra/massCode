import { describe, expect, it } from 'vitest'
import {
  detectLanguageFromFileName,
  resolveRenamedFragmentLanguage,
} from '../detectLanguage'

describe('detectLanguageFromFileName', () => {
  it.each([
    ['index.ts', 'typescript'],
    ['App.vue', 'vue'],
    ['config.yaml', 'yaml'],
    ['config.yml', 'yaml'],
    ['main.go', 'golang'],
    ['main.cpp', 'c_cpp'],
    ['script.sh', 'sh'],
    ['README.md', 'markdown'],
    ['Dockerfile', 'dockerfile'],
    ['icon.svg', 'svg'],
    ['style.xsl', 'xsl'],
    ['.gitignore', 'gitignore'],
    ['schema.graphql', 'graphqlschema'],
  ])('%s → %s', (fileName, language) => {
    expect(detectLanguageFromFileName(fileName)).toBe(language)
  })

  it('ignores extension case', () => {
    expect(detectLanguageFromFileName('INDEX.TS')).toBe('typescript')
    expect(detectLanguageFromFileName('Main.Py')).toBe('python')
  })

  it('uses the last extension of multi-dot names', () => {
    expect(detectLanguageFromFileName('foo.test.ts')).toBe('typescript')
    expect(detectLanguageFromFileName('types.d.ts')).toBe('typescript')
    expect(detectLanguageFromFileName('app.config.json')).toBe('json')
  })

  it('returns undefined for unknown or missing extensions', () => {
    expect(detectLanguageFromFileName('Fragment 1')).toBeUndefined()
    expect(detectLanguageFromFileName('notes.unknownext')).toBeUndefined()
    expect(detectLanguageFromFileName('archive.')).toBeUndefined()
    // Известно language-data, но нет в massCode.
    expect(detectLanguageFromFileName('module.wat')).toBeUndefined()
  })
})

describe('resolveRenamedFragmentLanguage', () => {
  const fragment = { label: 'Fragment 1', language: 'plain_text', value: '' }

  it('detects language for a default-language fragment', () => {
    expect(
      resolveRenamedFragmentLanguage(
        { ...fragment, value: 'const a = 1' },
        'index.ts',
        'plain_text',
      ),
    ).toBe('typescript')
  })

  it('treats the folder default language as default', () => {
    expect(
      resolveRenamedFragmentLanguage(
        { ...fragment, language: 'python', value: 'print(1)' },
        'index.ts',
        'python',
      ),
    ).toBe('typescript')
  })

  it('detects language for an empty fragment with a non-default language', () => {
    expect(
      resolveRenamedFragmentLanguage(
        { ...fragment, language: 'python', value: ' \n' },
        'index.ts',
        'plain_text',
      ),
    ).toBe('typescript')
  })

  it('keeps a non-default language of a non-empty fragment', () => {
    expect(
      resolveRenamedFragmentLanguage(
        { ...fragment, language: 'python', value: 'print(1)' },
        'index.ts',
        'plain_text',
      ),
    ).toBe('python')
  })

  it('keeps the language when the label is unchanged', () => {
    expect(
      resolveRenamedFragmentLanguage(
        { ...fragment, label: 'index.ts' },
        'index.ts',
        'plain_text',
      ),
    ).toBe('plain_text')
  })

  it('keeps the language for an unknown extension', () => {
    expect(
      resolveRenamedFragmentLanguage(fragment, 'notes.unknownext', 'plain_text'),
    ).toBe('plain_text')
  })

  it('resolves intermediate input against the original fragment', () => {
    const base = { ...fragment, value: 'print(1)' }
    expect(resolveRenamedFragmentLanguage(base, 'main.p', 'plain_text')).toBe(
      'pascal',
    )
    expect(resolveRenamedFragmentLanguage(base, 'main.py', 'plain_text')).toBe(
      'python',
    )
    expect(resolveRenamedFragmentLanguage(base, 'main.pyz', 'plain_text')).toBe(
      'plain_text',
    )
  })
})
