import type { CodeLanguageId } from '~/shared/codeLanguages'
import { LanguageDescription } from '@codemirror/language'
import { languages as nativeLanguages } from '@codemirror/language-data'
import { codeLanguageIds, normalizeCodeLanguage } from '~/shared/codeLanguages'

const knownIds = new Set<unknown>(codeLanguageIds)

// Расширения, которые @codemirror/language-data не знает или относит к более
// общему языку, хотя в massCode есть точный.
const extensionOverrides: Record<string, CodeLanguageId> = {
  bat: 'batchfile',
  cmd: 'batchfile',
  ex: 'elixir',
  exs: 'elixir',
  gitignore: 'gitignore',
  gql: 'graphqlschema',
  graphql: 'graphqlschema',
  handlebars: 'handlebars',
  hbs: 'handlebars',
  json5: 'json5',
  properties: 'properties',
  svg: 'svg',
  tf: 'terraform',
  xsl: 'xsl',
  zsh: 'sh',
}

function toCodeLanguageId(value: string): CodeLanguageId | undefined {
  const id = normalizeCodeLanguage(value)
  return knownIds.has(id) ? (id as CodeLanguageId) : undefined
}

export function detectLanguageFromFileName(
  fileName: string,
): CodeLanguageId | undefined {
  const name = fileName.trim()
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase()

  if (extension && Object.hasOwn(extensionOverrides, extension))
    return extensionOverrides[extension]

  // Расширение приводится к нижнему регистру: language-data сравнивает его
  // регистрозависимо; имена вроде `Dockerfile` проверяются как есть.
  const description = LanguageDescription.matchFilename(
    nativeLanguages,
    extension ? `${name.slice(0, -extension.length)}${extension}` : name,
  )
  if (!description)
    return undefined

  return [description.name, ...description.alias]
    .map(toCodeLanguageId)
    .find(id => id !== undefined)
}

interface RenamedFragment {
  label: string
  language: string
  value: string | null
}

/**
 * Язык фрагмента после переименования. `fragment` — состояние до начала
 * переименования. Язык определяется по расширению нового названия, только
 * если язык фрагмента дефолтный или фрагмент пустой; иначе не меняется.
 */
export function resolveRenamedFragmentLanguage(
  fragment: RenamedFragment,
  label: string,
  defaultLanguage: string,
): string {
  if (label === fragment.label)
    return fragment.language

  const isDefaultLanguage
    = !fragment.language
      || fragment.language === 'plain_text'
      || fragment.language === defaultLanguage

  if (!isDefaultLanguage && fragment.value?.trim())
    return fragment.language

  return detectLanguageFromFileName(label) ?? fragment.language
}
