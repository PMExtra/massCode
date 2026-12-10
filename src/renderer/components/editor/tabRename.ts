import type { SnippetContentsAdd } from '@/services/api/generated'
import { resolveRenamedFragmentLanguage } from './grammars/detectLanguage'

/**
 * Переименование вкладки фрагмента. Во время ввода сохраняется только label;
 * язык определяется один раз при подтверждении относительно состояния до
 * начала переименования. Отмена язык не трогает.
 */
export function createTabRename() {
  let base: SnippetContentsAdd | undefined

  return {
    input(current: SnippetContentsAdd, label: string): SnippetContentsAdd {
      base ??= { ...current }
      return { ...current, label }
    },
    confirm(
      current: SnippetContentsAdd,
      label: string,
      defaultLanguage: string,
    ): SnippetContentsAdd | undefined {
      const start = base
      base = undefined
      if (!start || label === start.label)
        return

      const language = resolveRenamedFragmentLanguage(
        start,
        label,
        defaultLanguage,
      )
      if (language === current.language)
        return

      return { ...current, label, language }
    },
    cancel() {
      base = undefined
    },
  }
}
