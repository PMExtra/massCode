<script setup lang="ts">
import { useApp, useEditorStack, useSnippets } from '@/composables'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import Draggable from 'vuedraggable'

const { state } = useApp()
const {
  displayedSnippet,
  selectedSnippet,
  selectedSnippetRecordStatus,
  pendingContentReorders,
  reorderSnippetContents,
} = useSnippets()
const {
  activateFragment,
  clearRequestedTopFragment,
  consumeNoScroll,
  focusedFragmentId,
  getRequestedTopFragmentId,
  resetStackState,
  scrollToFragment,
  stackRevision,
  topFragmentId,
} = useEditorStack()

const rootRef = useTemplateRef<HTMLElement>('rootRef')

const isEditable = computed(
  () =>
    selectedSnippetRecordStatus.value === 'ready'
    && displayedSnippet.value?.id === state.snippetId
    && selectedSnippet.value?.id === state.snippetId
    && !displayedSnippet.value?.pendingCloudDownload,
)

function onFragmentFocus(id: number) {
  activateFragment(id, { scroll: false })
}

type StackContents = NonNullable<typeof displayedSnippet.value>['contents']

// Порядок карточек: во время перетаскивания его меняет vuedraggable, а
// сохраняется он тем же reorderSnippetContents, что и во вкладках.
const orderedContents = ref<StackContents>([])
// Перетаскивание: карточки свёрнуты до заголовков, редакторы скрыты, но
// не уничтожаются — несохранённые правки остаются в них и в очереди.
const isReordering = ref(false)
let isSavingOrder = false
let dragScrollTop = 0

const canReorder = computed(
  () =>
    isEditable.value
    && (displayedSnippet.value?.contents.length ?? 0) > 1
    && !pendingContentReorders.has(displayedSnippet.value!.id),
)

function syncOrderedContents() {
  orderedContents.value = [...(displayedSnippet.value?.contents ?? [])]
}

watch(
  () => displayedSnippet.value?.contents,
  () => {
    if (!isReordering.value && !isSavingOrder)
      syncOrderedContents()
  },
  { immediate: true },
)

async function onDragStart(event: { item: HTMLElement }) {
  const root = rootRef.value
  if (!root)
    return
  dragScrollTop = root.scrollTop
  const before = event.item.getBoundingClientRect().top
  isReordering.value = true
  await nextTick()
  // Очень короткое перетаскивание могло уже закончиться.
  if (!isReordering.value)
    return
  // Карточка под курсором остаётся на месте после сворачивания остальных.
  root.scrollTop += event.item.getBoundingClientRect().top - before
}

async function onDragEnd(event: {
  item: HTMLElement
  oldIndex?: number
  newIndex?: number
}) {
  const movedId = Number(event.item.dataset.editorStackFragment)
  const isMoved = event.oldIndex !== event.newIndex
  const snippetId = displayedSnippet.value?.id
  const ids = orderedContents.value.map(content => content.id)
  isSavingOrder = isMoved
  isReordering.value = false
  await nextTick()
  const restoreScroll = () => {
    if (rootRef.value)
      rootRef.value.scrollTop = dragScrollTop
  }
  if (!isMoved || snippetId === undefined) {
    isSavingOrder = false
    syncOrderedContents()
    restoreScroll()
    return
  }
  // Карточка уже стоит на новом месте: сразу показываем её.
  scrollToFragment(movedId)
  try {
    await reorderSnippetContents(snippetId, ids)
  }
  finally {
    isSavingOrder = false
    syncOrderedContents()
  }
  await nextTick()
  const saved = displayedSnippet.value?.id === snippetId
    && displayedSnippet.value.contents.every(
      (content, index) => content.id === ids[index],
    )
  if (saved) {
    activateFragment(movedId, { scroll: true })
  }
  else {
    // Порядок не сохранился и вернулся к прежнему: возвращаем и прокрутку.
    restoreScroll()
  }
}

// Фокус уходит из редактора фрагмента только при переходе фокуса на другой
// элемент документа: потеря фокуса окном (например, открытое меню
// приложения) не сбрасывает цель форматирования.
useEventListener(document, 'focusin', (event) => {
  const target = event.target as HTMLElement | null
  const fragment = target
    ?.closest('[data-editor-stack-mount]')
    ?.closest<HTMLElement>('[data-editor-stack-fragment]')
  focusedFragmentId.value = fragment
    ? Number(fragment.dataset.editorStackFragment)
    : undefined
})

// Текущий пункт dropdown — верхний видимый фрагмент.
function updateTopFragment() {
  const root = rootRef.value
  if (!root)
    return
  const rootRect = root.getBoundingClientRect()
  const sections = Array.from(
    root.querySelectorAll<HTMLElement>('[data-editor-stack-fragment]'),
  )
  const top = sections.find(
    section => section.getBoundingClientRect().bottom > rootRect.top + 1,
  )
  if (!top)
    return
  const topId = Number(top.dataset.editorStackFragment)
  const requestedId = getRequestedTopFragmentId()
  const requested = sections.find(
    section => Number(section.dataset.editorStackFragment) === requestedId,
  )
  // Стопка упёрлась в низ: явно выбранный видимый фрагмент остаётся текущим,
  // даже если к верху его поднять нельзя.
  const isAtBottom
    = root.scrollTop + root.clientHeight >= root.scrollHeight - 1
  if (
    requested
    && isAtBottom
    && requested.getBoundingClientRect().top < rootRect.bottom
  ) {
    topFragmentId.value = requestedId
    return
  }
  if (topId !== requestedId)
    clearRequestedTopFragment()
  topFragmentId.value = topId
}

let topFrame: number | undefined
function scheduleTopFragmentUpdate() {
  if (topFrame !== undefined)
    return
  topFrame = requestAnimationFrame(() => {
    topFrame = undefined
    updateTopFragment()
  })
}

useEventListener(rootRef, 'scroll', scheduleTopFragmentUpdate, {
  passive: true,
})
useResizeObserver(rootRef, scheduleTopFragmentUpdate)
// Высота фрагментов меняется при правке без прокрутки.
watch(stackRevision, scheduleTopFragmentUpdate)
watch(
  () => displayedSnippet.value?.contents.map(content => content.id).join(),
  scheduleTopFragmentUpdate,
  { flush: 'post' },
)

// Смена активного фрагмента извне (новый фрагмент, навигация) прокручивает
// стек к нему.
watch(
  () => state.snippetContentIndex,
  (index) => {
    if (consumeNoScroll(index || 0))
      return
    const id = displayedSnippet.value?.contents[index || 0]?.id
    if (id !== undefined)
      scrollToFragment(id)
  },
  { flush: 'post' },
)

onMounted(() => {
  const id = displayedSnippet.value?.contents[state.snippetContentIndex || 0]?.id
  if (state.snippetContentIndex && id !== undefined)
    scrollToFragment(id)
  scheduleTopFragmentUpdate()
})

onBeforeUnmount(() => {
  if (topFrame !== undefined)
    cancelAnimationFrame(topFrame)
  resetStackState()
})
</script>

<template>
  <div
    v-if="displayedSnippet"
    ref="rootRef"
    data-editor-stack
    class="scrollbar min-h-0 flex-1 overflow-y-auto"
  >
    <Draggable
      v-model="orderedContents"
      item-key="id"
      class="flex flex-col gap-2 p-2"
      handle="[data-stack-drag-handle]"
      :disabled="!canReorder"
      :force-fallback="true"
      :fallback-on-body="true"
      :fallback-tolerance="4"
      ghost-class="stack-fragment-placeholder"
      fallback-class="stack-fragment-drag-preview"
      @start="onDragStart"
      @end="onDragEnd"
    >
      <template #item="{ element: content, index }">
        <EditorStackFragment
          :id="content.id"
          :snippet-id="displayedSnippet.id"
          :index="index"
          :count="orderedContents.length"
          :label="content.label"
          :language="content.language"
          :value="content.value"
          :editable="isEditable"
          :collapsed="isReordering"
          :reorderable="canReorder"
          @focus="onFragmentFocus(content.id)"
        />
      </template>
    </Draggable>
  </div>
</template>

<style scoped>
.stack-fragment-placeholder {
  opacity: 0.4;
}

/* Клон под курсором — только заголовок карточки, даже если он создан
   до сворачивания. */
.stack-fragment-drag-preview {
  height: auto !important;
  max-height: 2.5rem;
  overflow: hidden;
  box-shadow: 0 3px 12px rgb(0 0 0 / 0.2);
  opacity: 1 !important;
}

:global(body:has(.stack-fragment-drag-preview)),
:global(body:has(.stack-fragment-drag-preview) *) {
  cursor: grabbing !important;
}
</style>
