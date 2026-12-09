import type { EditorView } from '@codemirror/view'
import { useApp } from './useApp'
import { useSnippets } from './useSnippets'

// Общее состояние вертикального режима фрагментов: заголовок (dropdown),
// стопка редакторов и Editor.vue (поиск, форматирование) работают с ним.

const { isVerticalFragmentsView, state } = useApp()
const { displayedSnippet } = useSnippets()

const isStackView = computed(
  () =>
    isVerticalFragmentsView.value
    && (displayedSnippet.value?.contents.length ?? 0) > 1,
)
// Фрагмент, в редакторе которого сейчас фокус ввода.
const focusedFragmentId = ref<number>()
// Верхний видимый фрагмент стопки — текущий пункт dropdown.
const topFragmentId = ref<number>()
// Растёт при монтировании, удалении и правке редакторов стопки.
const stackRevision = ref(0)
const activeFragmentId = computed(
  () => displayedSnippet.value?.contents[state.snippetContentIndex || 0]?.id,
)

const fragmentViews = new Map<number, EditorView>()
let noScrollIndex: number | undefined
// Фрагмент, к которому прокрутили явно (dropdown, перемещение): короткий
// последний фрагмент нельзя поднять к верху стопки, но выбран именно он.
let requestedTopFragmentId: number | undefined

function registerFragmentView(id: number, view: EditorView) {
  fragmentViews.set(id, view)
  stackRevision.value++
}

function unregisterFragmentView(id: number, view: EditorView) {
  if (fragmentViews.get(id) !== view)
    return
  fragmentViews.delete(id)
  if (focusedFragmentId.value === id)
    focusedFragmentId.value = undefined
  stackRevision.value++
}

function notifyFragmentChanged() {
  stackRevision.value++
}

function getFragmentView(id: number | undefined) {
  return id === undefined ? undefined : fragmentViews.get(id)
}

// Редакторы в порядке фрагментов сниппета.
function getFragmentViews() {
  const contents = displayedSnippet.value?.contents ?? []
  return contents.flatMap((content) => {
    const view = fragmentViews.get(content.id)
    return view ? [{ id: content.id, view }] : []
  })
}

function scrollToFragment(id: number) {
  requestedTopFragmentId = id
  topFragmentId.value = id
  document
    .querySelector(`[data-editor-stack-fragment="${id}"]`)
    ?.scrollIntoView({ block: 'start' })
}

// Делает фрагмент активным. scroll: false — вызывающий сам управляет
// прокруткой (фокус в редакторе, переход к совпадению поиска).
function activateFragment(id: number, options: { scroll: boolean }) {
  const index = displayedSnippet.value?.contents.findIndex(
    content => content.id === id,
  )
  if (index === undefined || index < 0)
    return
  // Прокрутку по смене индекса (Stack.vue) здесь пропускаем: иначе она
  // перебила бы прокрутку, которую выбрал вызывающий.
  if (index !== (state.snippetContentIndex || 0)) {
    noScrollIndex = index
    state.snippetContentIndex = index
  }
  if (options.scroll)
    scrollToFragment(id)
}

function consumeNoScroll(index: number) {
  const skip = noScrollIndex === index
  noScrollIndex = undefined
  return skip
}

function getRequestedTopFragmentId() {
  return requestedTopFragmentId
}

function clearRequestedTopFragment() {
  requestedTopFragmentId = undefined
}

// Стопка размонтирована: состояние прежнего сниппета не переносится.
function resetStackState() {
  focusedFragmentId.value = undefined
  topFragmentId.value = undefined
  noScrollIndex = undefined
  requestedTopFragmentId = undefined
}

export function useEditorStack() {
  return {
    activateFragment,
    activeFragmentId,
    clearRequestedTopFragment,
    consumeNoScroll,
    focusedFragmentId,
    getFragmentView,
    getFragmentViews,
    getRequestedTopFragmentId,
    isStackView,
    notifyFragmentChanged,
    registerFragmentView,
    resetStackState,
    scrollToFragment,
    stackRevision,
    topFragmentId,
    unregisterFragmentView,
  }
}
