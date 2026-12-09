<script setup lang="ts">
import type { Extension } from '@codemirror/state'
import { createCodeHighlight } from '@/components/cm-extensions/codeHighlight'
import { createContentSearch } from '@/components/cm-extensions/contentSearch'
import { Card } from '@/components/ui/shadcn/card'
import {
  useEditor,
  useEditorStack,
  useSnippetUpdate,
  useTheme,
} from '@/composables'
import { i18n } from '@/electron'
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands'
import { bracketMatching, indentUnit } from '@codemirror/language'
import { Compartment, EditorState, Transaction } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { GripVertical, Pencil, Trash2 } from 'lucide-vue-next'
import { loadLanguageSupport } from '../grammars'

interface Props {
  snippetId: number
  id: number
  index: number
  label: string
  language: string
  value?: string | null
  editable: boolean
  // Перетаскивание: виден только заголовок, редактор скрыт, но не уничтожен.
  collapsed: boolean
  reorderable: boolean
  count: number
}

const props = defineProps<Props>()

const emit = defineEmits<{
  focus: []
}>()

const { settings } = useEditor()
const { editorThemeName, isDark } = useTheme()
const {
  addToUpdateContentQueue,
  flushSnippetContent,
  getPendingContentUpdate,
  isContentUpdateBusy,
} = useSnippetUpdate()
const { notifyFragmentChanged, registerFragmentView, unregisterFragmentView }
  = useEditorStack()

const mountRef = useTemplateRef<HTMLElement>('mountRef')
const tabRef = useTemplateRef('tabRef')
const languageCompartment = new Compartment()
const settingsCompartment = new Compartment()
const themeCompartment = new Compartment()
let view: EditorView | null = null
let isProgrammaticChange = false
let languageRevision = 0

function editorSettings() {
  return [
    settings.wrap ? EditorView.lineWrapping : [],
    settings.matchBrackets ? bracketMatching() : [],
    settings.highlightLine ? highlightActiveLine() : [],
    EditorState.tabSize.of(Math.max(1, Number(settings.tabSize) || 1)),
    indentUnit.of('\t'),
  ]
}

function editorTheme() {
  return [
    createCodeHighlight(isDark.value),
    EditorView.editorAttributes.of({
      class: editorThemeName.value
        .split(/\s+/)
        .map(name => `cm-s-${name}`)
        .join(' '),
    }),
  ]
}

// Несохранённая правка из очереди свежее тела в записи сниппета.
function getPendingUpdate() {
  return getPendingContentUpdate(props.snippetId, props.id)
}

function save() {
  if (!view || !props.editable)
    return
  const pending = getPendingUpdate()
  addToUpdateContentQueue(props.snippetId, props.id, {
    label: pending?.label ?? props.label,
    language: pending?.language ?? props.language,
    value: view.state.doc.toString(),
  })
}

function setDocument(value: string) {
  if (!view || view.state.doc.toString() === value)
    return
  isProgrammaticChange = true
  try {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: value },
      annotations: Transaction.addToHistory.of(false),
    })
  }
  finally {
    isProgrammaticChange = false
  }
}

async function applyLanguage() {
  const revision = ++languageRevision
  let support: Extension = []
  try {
    support = (await loadLanguageSupport(props.language || 'plain_text')) ?? []
  }
  catch (error) {
    console.error(error)
  }
  if (!view || revision !== languageRevision)
    return
  view.dispatch({ effects: languageCompartment.reconfigure(support) })
}

function onLanguageSelect(language: string) {
  if (!view || !props.editable || language === props.language)
    return
  const pending = getPendingUpdate()
  addToUpdateContentQueue(props.snippetId, props.id, {
    label: pending?.label ?? props.label,
    language,
    value: view.state.doc.toString(),
  })
  // Смена языка сохраняется сразу, без debounce очереди.
  flushSnippetContent(props.snippetId, props.id).catch(error =>
    console.error(error),
  )
}

onMounted(() => {
  if (!mountRef.value)
    return
  view = new EditorView({
    parent: mountRef.value,
    state: EditorState.create({
      doc: getPendingUpdate()?.value ?? props.value ?? '',
      extensions: [
        history(),
        EditorState.allowMultipleSelections.of(true),
        lineNumbers(),
        drawSelection(),
        closeBrackets(),
        keymap.of([
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        languageCompartment.of([]),
        EditorState.changeFilter.of(
          () => isProgrammaticChange || props.editable,
        ),
        settingsCompartment.of(editorSettings()),
        themeCompartment.of(editorTheme()),
        createContentSearch(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !isProgrammaticChange)
            save()
          if (update.docChanged)
            notifyFragmentChanged()
          if (update.focusChanged && update.view.hasFocus)
            emit('focus')
        }),
      ],
    }),
  })
  registerFragmentView(props.id, view)
  void applyLanguage()
})

// Внешние изменения (синхронизация vault) применяются, только пока у
// фрагмента нет собственных несохранённых правок.
watch(
  () => props.value,
  (value) => {
    if (!isContentUpdateBusy(props.snippetId, props.id))
      setDocument(value ?? '')
  },
)

watch(
  () => props.language,
  () => {
    void applyLanguage()
  },
)

watch([editorThemeName, isDark], () => {
  view?.dispatch({ effects: themeCompartment.reconfigure(editorTheme()) })
})

watch(
  () => [
    settings.tabSize,
    settings.wrap,
    settings.matchBrackets,
    settings.highlightLine,
  ],
  () => {
    view?.dispatch({
      effects: settingsCompartment.reconfigure(editorSettings()),
    })
  },
)

watch(
  () => [settings.fontSize, settings.fontFamily],
  () => view?.requestMeasure(),
)

watch(
  () => props.collapsed,
  (collapsed) => {
    if (!collapsed)
      nextTick(() => view?.requestMeasure())
  },
)

// Стрелки на ручке перетаскивания перемещают фрагмент с клавиатуры.
async function onHandleKeydown(event: KeyboardEvent) {
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')
    return
  event.preventDefault()
  const handle = event.currentTarget as HTMLElement | null
  if (!props.reorderable)
    return
  await tabRef.value?.onMove(event.key === 'ArrowUp' ? -1 : 1)
  // Перестановка узла в DOM снимает с него фокус.
  await nextTick()
  handle?.focus()
}

onBeforeUnmount(() => {
  languageRevision++
  if (view)
    unregisterFragmentView(props.id, view)
  view?.destroy()
  view = null
})
</script>

<template>
  <Card
    :data-editor-stack-fragment="id"
    class="bg-background gap-0 overflow-clip rounded-lg"
  >
    <div
      class="border-border bg-background sticky top-0 z-10 flex items-center gap-1 px-1 py-0.5"
      :class="!collapsed && 'border-b'"
    >
      <UiActionButton
        data-stack-drag-handle
        class="size-6 shrink-0 cursor-grab active:cursor-grabbing"
        :disabled="!editable || count <= 1"
        :tooltip="i18n.t('snippet.fragments.reorder')"
        :aria-label="i18n.t('snippet.fragments.reorder')"
        aria-keyshortcuts="ArrowUp ArrowDown"
        @keydown="onHandleKeydown"
      >
        <GripVertical class="size-3.5" />
      </UiActionButton>
      <!-- Тот же компонент, что и вкладка: переименование и удаление
           через двойной клик и контекстное меню. -->
      <div class="min-w-0 flex-1">
        <EditorTab
          :id="id"
          ref="tabRef"
          :index="index"
          :name="getPendingUpdate()?.label ?? label"
          class="w-fit max-w-full"
        />
      </div>
      <UiActionButton
        class="size-6 shrink-0"
        :disabled="!editable"
        :tooltip="i18n.t('action.rename')"
        :aria-label="i18n.t('action.rename')"
        @click="tabRef?.startEdit()"
      >
        <Pencil class="size-3.5" />
      </UiActionButton>
      <UiActionButton
        class="size-6 shrink-0"
        :disabled="!editable || count <= 1"
        :tooltip="i18n.t('action.delete.common')"
        :aria-label="i18n.t('action.delete.common')"
        @click="tabRef?.onDelete()"
      >
        <Trash2 class="size-3.5" />
      </UiActionButton>
      <EditorLanguageSelect
        :language="language"
        :disabled="!editable"
        @select="onLanguageSelect"
      />
    </div>
    <!-- isolate: z-index gutter'а CodeMirror не должен перекрывать sticky-заголовок. -->
    <div
      v-show="!collapsed"
      ref="mountRef"
      data-editor-stack-mount
      class="isolate"
    />
  </Card>
</template>
