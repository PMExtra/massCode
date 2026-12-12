import type {
  SnippetContentsAdd,
  SnippetContentsUpdate,
} from '@/services/api/generated'
import { resolveRenamedFragmentLanguage } from './grammars/detectLanguage'

/**
 * Переименование вкладки фрагмента. В очередь уходят только изменённые поля
 * (value не отправляется). Во время ввода сохраняется только label;
 * язык определяется один раз при подтверждении относительно состояния до
 * начала переименования. Отмена язык не трогает.
 */
export function createTabRename() {
  let base: SnippetContentsAdd | undefined

  return {
    input(current: SnippetContentsAdd, label: string): SnippetContentsUpdate {
      base ??= { ...current }
      return { label }
    },
    confirm(
      current: SnippetContentsAdd,
      label: string,
      defaultLanguage: string,
    ): SnippetContentsUpdate | undefined {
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

      return { label, language }
    },
    cancel() {
      base = undefined
    },
  }
}
