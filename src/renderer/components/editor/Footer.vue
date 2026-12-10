<script setup lang="ts">
import { Button } from '@/components/ui/shadcn/button'
import * as Command from '@/components/ui/shadcn/command'
import * as Popover from '@/components/ui/shadcn/popover'
import {
  useApp,
  useEditor,
  useSnippets,
  useSnippetUpdate,
} from '@/composables'
import { i18n } from '@/electron'
import { Check } from 'lucide-vue-next'
import { languages } from './grammars/languages'

const { cursorPosition } = useEditor()
const {
  displayedSnippetContent,
  selectedSnippetContent,
  selectedSnippet,
  selectedSnippetRecordStatus,
} = useSnippets()
const { addToUpdateContentQueue, flushSnippetContent } = useSnippetUpdate()
const { state } = useApp()

const isOpen = ref(false)
const languageListRef = ref<HTMLElement>()

function onSelect(value: string) {
  isOpen.value = false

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

const selectedLanguageName = computed(() => {
  return languages.find(
    language => language.value === displayedSnippetContent.value?.language,
  )?.name
})

function fuzzySearch(list: string[], searchTerm: string) {
  return list.filter((value) => {
    const language = languages.find(l => l.value === value)
    const name = language?.name || value
    const searchChars = searchTerm.toLowerCase().split('')
    let currentIndex = 0

    return searchChars.every((char) => {
      const index = name.toLowerCase().indexOf(char, currentIndex)
      if (index === -1)
        return false
      currentIndex = index + 1
      return true
    })
  })
}

function scrollToSelectedLanguage() {
  const selectedLanguage = displayedSnippetContent.value?.language

  if (!languageListRef.value || !selectedLanguage)
    return

  const selectedItem = Array.from(
    languageListRef.value.querySelectorAll<HTMLElement>('[data-language-item]'),
  ).find(item => item.dataset.languageItem === selectedLanguage)

  selectedItem?.scrollIntoView({ block: 'center' })
}

watch(isOpen, async (open) => {
  if (!open)
    return

  await nextTick()
  requestAnimationFrame(scrollToSelectedLanguage)
})
</script>

<template>
  <div
    data-editor-footer
    class="border-border flex items-center justify-between border-t px-2 py-1 text-xs"
  >
    <div>
      <Popover.Popover v-model:open="isOpen">
        <Popover.PopoverTrigger as-child>
          <Button
            variant="ghost"
            class="-ml-1"
            :class="!selectedLanguageName && 'text-muted-foreground'"
          >
            {{ selectedLanguageName || i18n.t("placeholder.selectLanguage") }}
          </Button>
        </Popover.PopoverTrigger>
        <Popover.PopoverContent class="w-auto px-1 py-0">
          <Command.Command
            :filter-function="fuzzySearch as any"
            :model-value="displayedSnippetContent?.language"
          >
            <Command.CommandInput
              class="h-9"
              placeholder="Select Language Mode"
            />
            <Command.CommandEmpty>No language found</Command.CommandEmpty>
            <Command.CommandList>
              <Command.CommandGroup>
                <div
                  ref="languageListRef"
                  class="scrollbar max-h-[150px] overflow-y-auto"
                >
                  <Command.CommandItem
                    v-for="language in languages"
                    :key="language.value"
                    :data-language-item="language.value"
                    class="hover:bg-accent-hover transition-colors"
                    :value="language.value"
                    @select="onSelect(language.value)"
                  >
                    {{ language.name }}
                    <Check
                      class="ml-auto h-4 w-4"
                      :class="
                        displayedSnippetContent?.language === language.value
                          ? 'opacity-100'
                          : 'opacity-0'
                      "
                    />
                  </Command.CommandItem>
                </div>
              </Command.CommandGroup>
            </Command.CommandList>
          </Command.Command>
        </Popover.PopoverContent>
      </Popover.Popover>
    </div>
    <div class="mr-1">
      Ln {{ cursorPosition.row + 1 }}, Col {{ cursorPosition.column + 1 }}
    </div>
  </div>
</template>
