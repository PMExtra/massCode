<script setup lang="ts">
import { useApp, useEditor, useSnippets } from '@/composables'

const { cursorPosition } = useEditor()
const {
  displayedSnippetContent,
  selectedSnippetContent,
  selectedSnippet,
  selectedSnippetRecordStatus,
  updateSnippetContent,
} = useSnippets()
const { state } = useApp()

function onSelect(value: string) {
  const content = selectedSnippetContent.value

  // value === undefined: тело фрагмента ещё не загружено, смена языка
  // отправила бы пустой контент.
  if (
    selectedSnippetRecordStatus.value !== 'ready'
    || selectedSnippet.value?.id !== state.snippetId
    || !content
    || content.value === undefined
  ) {
    return
  }

  updateSnippetContent(selectedSnippet.value.id, content.id, {
    label: content.label,
    value: content.value,
    language: value,
  })
}
</script>

<template>
  <div
    data-editor-footer
    class="border-border flex items-center justify-between border-t px-2 py-1 text-xs"
  >
    <div>
      <EditorLanguageSelect
        :language="displayedSnippetContent?.language"
        @select="onSelect"
      />
    </div>
    <div class="mr-1">
      Ln {{ cursorPosition.row + 1 }}, Col {{ cursorPosition.column + 1 }}
    </div>
  </div>
</template>
