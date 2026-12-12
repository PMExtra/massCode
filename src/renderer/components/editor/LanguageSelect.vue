<script setup lang="ts">
import { Button } from '@/components/ui/shadcn/button'
import * as Command from '@/components/ui/shadcn/command'
import * as Popover from '@/components/ui/shadcn/popover'
import { i18n } from '@/electron'
import { Check } from 'lucide-vue-next'
import { languages } from './grammars/languages'

interface Props {
  language?: string
  disabled?: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  select: [value: string]
}>()

const isOpen = ref(false)
const languageListRef = ref<HTMLElement>()

function onSelect(value: string) {
  isOpen.value = false
  emit('select', value)
}

const selectedLanguageName = computed(() => {
  return languages.find(language => language.value === props.language)?.name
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
  const selectedLanguage = props.language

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
  <Popover.Popover v-model:open="isOpen">
    <Popover.PopoverTrigger as-child>
      <Button
        variant="ghost"
        class="-ml-1"
        :disabled="disabled"
        :class="!selectedLanguageName && 'text-muted-foreground'"
      >
        {{ selectedLanguageName || i18n.t("placeholder.selectLanguage") }}
      </Button>
    </Popover.PopoverTrigger>
    <Popover.PopoverContent class="w-auto px-1 py-0">
      <Command.Command
        :filter-function="fuzzySearch as any"
        :model-value="language"
      >
        <Command.CommandInput
          class="h-9"
          :placeholder="i18n.t('placeholder.searchLanguage')"
        />
        <Command.CommandEmpty>
          {{ i18n.t("placeholder.noLanguageFound") }}
        </Command.CommandEmpty>
        <Command.CommandList>
          <Command.CommandGroup>
            <div
              ref="languageListRef"
              class="scrollbar max-h-[150px] overflow-y-auto"
            >
              <Command.CommandItem
                v-for="item in languages"
                :key="item.value"
                :data-language-item="item.value"
                class="hover:bg-accent-hover transition-colors"
                :value="item.value"
                @select="onSelect(item.value)"
              >
                {{ item.name }}
                <Check
                  class="ml-auto h-4 w-4"
                  :class="language === item.value ? 'opacity-100' : 'opacity-0'"
                />
              </Command.CommandItem>
            </div>
          </Command.CommandGroup>
        </Command.CommandList>
      </Command.Command>
    </Popover.PopoverContent>
  </Popover.Popover>
</template>
