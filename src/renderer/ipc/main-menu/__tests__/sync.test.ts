import { expect, it, vi } from 'vitest'
import { reactive, ref, watch } from 'vue'

const mock = vi.hoisted(() => ({
  send: vi.fn(),
  snippets: {} as any,
  app: {} as any,
  stack: {} as any,
}))
Object.assign(globalThis, { watch })
vi.mock('@/electron', () => ({ ipc: { send: mock.send } }))
vi.mock('@/spaceDefinitions', () => ({ getActiveSpaceId: () => 'code' }))
vi.mock('@/composables', () => ({
  useApp: () => mock.app,
  useSnippets: () => mock.snippets,
  useEditorStack: () => mock.stack,
  useSnippetUpdate: () => ({ getPendingContentUpdate: () => undefined }),
  useNotes: () => ({ selectedNote: ref(undefined) }),
  useNotesApp: () => ({
    isNotesInspectorOpen: ref(false),
    isNotesMindmapShown: ref(false),
    isNotesPresentationShown: ref(false),
    notesEditorMode: ref('raw'),
    notesLayoutMode: ref('all-panels'),
    hideCompletedTasksInFolders: ref(false),
  }),
  useHttpApp: () => ({ httpLayoutMode: ref('all-panels'), httpState: {} }),
  useHttpExecute: () => ({ isExecuting: ref(false) }),
  useHttpRequests: () => ({
    currentDraft: ref(undefined),
    currentRequest: ref(undefined),
    isCurrentRequestLoading: ref(false),
  }),
  useContentSort: () => ({
    contentSortState: Object.fromEntries(
      ['code', 'notes', 'http', 'math', 'drawings'].map(space => [
        space,
        { sort: 'name', order: 'ASC' },
      ]),
    ),
  }),
}))
vi.mock('@/composables/spaces/http/useHttpPanels', () => ({
  useHttpPanels: () => ({ bottomOpen: ref(false), inspectorOpen: ref(false) }),
}))
vi.mock('@/composables/useSpacePanels', () => ({
  useSpacePanels: () => ({
    primaryAvailable: ref(true),
    primaryOpen: ref(true),
    secondaryAvailable: ref(true),
    secondaryOpen: ref(false),
  }),
}))
it('synchronizes format availability for supported, loaded single-selection fragments only', async () => {
  mock.app = {
    state: reactive({ snippetId: 1 }),
    codeLayoutMode: ref('all-panels'),
    isCompactListMode: ref(false),
    isShowCodePreview: ref(false),
    isShowJsonVisualizer: ref(false),
  }
  mock.stack = {
    focusedFragmentId: ref<number>(),
    isStackView: ref(false),
  }
  mock.snippets = {
    displayedSnippet: ref({
      id: 1,
      contents: [
        { id: 2, language: 'javascript' },
        { id: 4, language: 'dockerfile' },
      ],
    }),
    isAvailableToCodePreview: ref(false),
    selectedSnippet: ref({ id: 1 }),
    selectedSnippetContent: ref({
      id: 2,
      language: 'javascript',
      value: '' as string | undefined,
    }),
    selectedSnippetIds: ref([1]),
    selectedSnippetRecordStatus: ref('ready'),
  }
  const { registerMainMenuContextSync } = await import('../sync')
  registerMainMenuContextSync()
  const enabled = () => mock.send.mock.calls.at(-1)![1].editor.canFormat
  expect(enabled()).toBe(true)
  mock.snippets.selectedSnippetContent.value.language = 'dockerfile'
  await vi.waitFor(() => expect(enabled()).toBe(false))
  mock.snippets.selectedSnippetContent.value.language = 'typescript'
  await vi.waitFor(() => expect(enabled()).toBe(true))
  mock.snippets.selectedSnippetRecordStatus.value = 'loading'
  await vi.waitFor(() => expect(enabled()).toBe(false))
  mock.snippets.selectedSnippetRecordStatus.value = 'ready'
  mock.snippets.selectedSnippetContent.value.value = undefined
  await vi.waitFor(() => expect(enabled()).toBe(false))
  mock.snippets.selectedSnippetContent.value.value = ''
  await vi.waitFor(() => expect(enabled()).toBe(true))
  mock.snippets.selectedSnippetIds.value = [1, 3]
  await vi.waitFor(() => expect(enabled()).toBe(false))
  mock.snippets.selectedSnippetIds.value = [1]
  mock.app.state.snippetId = 3
  await vi.waitFor(() => expect(enabled()).toBe(false))
  mock.app.state.snippetId = 1
  await vi.waitFor(() => expect(enabled()).toBe(true))

  const canNormalize = () =>
    mock.send.mock.calls.at(-1)![1].editor.canNormalizeLineBreaks
  expect(canNormalize()).toBe(true)

  // Вертикальный режим: доступность зависит от фрагмента с фокусом.
  mock.stack.isStackView.value = true
  await vi.waitFor(() => expect(enabled()).toBe(false))
  expect(canNormalize()).toBe(false)
  mock.stack.focusedFragmentId.value = 4
  await vi.waitFor(() => expect(canNormalize()).toBe(true))
  expect(enabled()).toBe(false)
  mock.stack.focusedFragmentId.value = 2
  await vi.waitFor(() => expect(enabled()).toBe(true))
  expect(canNormalize()).toBe(true)
  mock.stack.focusedFragmentId.value = undefined
  await vi.waitFor(() => expect(enabled()).toBe(false))
  expect(canNormalize()).toBe(false)
})
