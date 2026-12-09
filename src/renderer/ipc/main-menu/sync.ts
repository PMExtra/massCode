import {
  useApp,
  useContentSort,
  useEditorStack,
  useHttpApp,
  useHttpExecute,
  useHttpRequests,
  useNotes,
  useNotesApp,
  useSnippets,
  useSnippetUpdate,
} from '@/composables'
import { useHttpPanels } from '@/composables/spaces/http/useHttpPanels'
import { useSpacePanels } from '@/composables/useSpacePanels'
import { ipc } from '@/electron'
import { getActiveSpaceId } from '@/spaceDefinitions'
import { getCodeFormatterParser } from '~/shared/codeFormatter'
import { createMainMenuContext } from './context'

const {
  state,
  codeLayoutMode,
  isCompactListMode,
  isShowCodePreview,
  isShowJsonVisualizer,
} = useApp()
const { selectedNote } = useNotes()
const {
  isNotesInspectorOpen,
  isNotesMindmapShown,
  isNotesPresentationShown,
  notesEditorMode,
  notesLayoutMode,
  hideCompletedTasksInFolders,
} = useNotesApp()
const { bottomOpen, inspectorOpen } = useHttpPanels()
const { httpLayoutMode, httpState } = useHttpApp()
const { isExecuting } = useHttpExecute()
const { currentDraft, currentRequest, isCurrentRequestLoading }
  = useHttpRequests()
const {
  displayedSnippet,
  isAvailableToCodePreview,
  selectedSnippetContent,
  selectedSnippet,
  selectedSnippetIds,
  selectedSnippetRecordStatus,
} = useSnippets()
const { contentSortState } = useContentSort()
const { focusedFragmentId, isStackView } = useEditorStack()
const { getPendingContentUpdate } = useSnippetUpdate()

// Язык фрагмента, который будет отформатирован: в вертикальном режиме —
// фрагмент с фокусом ввода (без фокуса форматировать нечего).
function getFormatTargetLanguage() {
  if (!isStackView.value) {
    return selectedSnippetContent.value?.value !== undefined
      ? selectedSnippetContent.value.language
      : undefined
  }
  const snippetId = displayedSnippet.value?.id
  const content = displayedSnippet.value?.contents.find(
    item => item.id === focusedFragmentId.value,
  )
  if (
    snippetId === undefined
    || !content
    || displayedSnippet.value?.pendingCloudDownload
  ) {
    return
  }
  // Смена языка в заголовке фрагмента может ещё сохраняться.
  return (
    getPendingContentUpdate(snippetId, content.id)?.language ?? content.language
  )
}
const { primaryAvailable, primaryOpen, secondaryOpen, secondaryAvailable }
  = useSpacePanels()

export function registerMainMenuContextSync() {
  watch(
    () =>
      [
        getActiveSpaceId(),
        primaryAvailable.value,
        primaryOpen.value,
        secondaryOpen.value,
        secondaryAvailable.value,
        codeLayoutMode.value,
        isCompactListMode.value,
        isAvailableToCodePreview.value,
        selectedSnippetContent.value?.language,
        selectedSnippetContent.value?.value !== undefined,
        isStackView.value,
        getFormatTargetLanguage(),
        focusedFragmentId.value,
        displayedSnippet.value?.pendingCloudDownload,
        selectedSnippetRecordStatus.value,
        selectedSnippet.value?.id,
        selectedSnippetIds.value.length,
        state.snippetId,
        isShowCodePreview.value,
        isShowJsonVisualizer.value,
        Boolean(selectedNote.value),
        isNotesInspectorOpen.value,
        isNotesMindmapShown.value,
        isNotesPresentationShown.value,
        notesLayoutMode.value,
        notesEditorMode.value,
        hideCompletedTasksInFolders.value,
        httpLayoutMode.value,
        bottomOpen.value,
        inspectorOpen.value,
        contentSortState.code.sort,
        contentSortState.code.order,
        contentSortState.notes.sort,
        contentSortState.notes.order,
        contentSortState.http.sort,
        contentSortState.http.order,
        contentSortState.math.sort,
        contentSortState.math.order,
        contentSortState.drawings.sort,
        contentSortState.drawings.order,
        currentDraft.value?.url,
        isExecuting.value,
        currentRequest.value?.pendingCloudDownload,
        currentRequest.value?.id,
        httpState.requestId,
        httpState.activePanel,
        isCurrentRequestLoading.value,
      ] as const,
    () => {
      ipc.send(
        'main-menu:update-context',
        createMainMenuContext({
          activeSpaceId: getActiveSpaceId(),
          sidebars: getActiveSpaceId()
            ? {
                primaryAvailable: primaryAvailable.value,
                primary: primaryOpen.value,
                secondary: secondaryOpen.value,
                secondaryAvailable: secondaryAvailable.value,
              }
            : undefined,
          compactListMode: isCompactListMode.value,
          hideCompletedTasksInFolders: hideCompletedTasksInFolders.value,
          contentSort: {
            code: { ...contentSortState.code },
            notes: { ...contentSortState.notes },
            http: { ...contentSortState.http },
            math: { ...contentSortState.math },
            drawings: { ...contentSortState.drawings },
          },
          code: {
            canFormat:
              selectedSnippetRecordStatus.value === 'ready'
              && selectedSnippetIds.value.length === 1
              && selectedSnippet.value?.id === state.snippetId
              && !!getCodeFormatterParser(getFormatTargetLanguage()),
            // Вертикальный режим: нормализуется фрагмент с фокусом ввода.
            // Те же условия, что у normalizeFocusedFragment в Editor.vue.
            canNormalizeLineBreaks:
              !isStackView.value
              || (selectedSnippetRecordStatus.value === 'ready'
                && selectedSnippetIds.value.length === 1
                && selectedSnippet.value?.id === state.snippetId
                && !displayedSnippet.value?.pendingCloudDownload
                && displayedSnippet.value?.contents.some(
                  content => content.id === focusedFragmentId.value,
                ) === true),
            canPreviewCode: isAvailableToCodePreview.value,
            canPreviewJson: selectedSnippetContent.value?.language === 'json',
            isCodePreviewShown: isShowCodePreview.value,
            isJsonPreviewShown: isShowJsonVisualizer.value,
            layoutMode: codeLayoutMode.value,
          },
          notes: {
            inspectorOpen: isNotesInspectorOpen.value,
            hasSelectedNote: Boolean(selectedNote.value),
            isMindmapShown: isNotesMindmapShown.value,
            isPresentationShown: isNotesPresentationShown.value,
            layoutMode: notesLayoutMode.value,
            mode: notesEditorMode.value,
          },
          http: {
            layoutMode: httpLayoutMode.value,
            panels: {
              sidebar: httpLayoutMode.value !== 'editor-only',
              bottom: bottomOpen.value,
              inspector: inspectorOpen.value,
              canToggleBottom:
                !httpState.activePanel || httpState.activePanel === 'request',
            },
            canSendRequest:
              (httpState.activePanel === undefined
                || httpState.activePanel === 'request')
              && Boolean(currentDraft.value?.url)
              && !isExecuting.value
              && !currentRequest.value?.pendingCloudDownload
              // Полная запись выбранного запроса ещё грузится: draft пока
              // принадлежит предыдущему, отправился бы не тот запрос.
              && !isCurrentRequestLoading.value
              && httpState.requestId === currentRequest.value?.id,
          },
        }),
      )
    },
    { immediate: true },
  )
}
