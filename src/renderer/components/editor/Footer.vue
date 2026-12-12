<script setup lang="ts">
import {
  useApp,
  useEditor,
  useSnippets,
  useSnippetUpdate,
} from '@/composables'

const { cursorPosition } = useEditor()
const {
  displayedSnippetContent,
  selectedSnippetContent,
  selectedSnippet,
  selectedSnippetRecordStatus,
} = useSnippets()
const { addToUpdateContentQueue, flushSnippetContent } = useSnippetUpdate()
const { state } = useApp()

function onSelect(value: string) {
  const content = selectedSnippetContent.value

  if (
    selectedSnippetRecordStatus.value !== 'ready'
    || selectedSnippet.value?.id !== state.snippetId
    || !content
  ) {
    return
  }

  // Через очередь: язык сливается с ожидающим/отправляемым вводом, поэтому
  // ни несохранённый текст, ни сам язык не перетираются устаревшей записью.
  // Сразу сбрасываем очередь, чтобы подсветка сменилась без дебаунса.
  const snippetId = selectedSnippet.value.id
  addToUpdateContentQueue(snippetId, content.id, { language: value })
  flushSnippetContent(snippetId, content.id).catch(error =>
    console.error(error),
  )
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
