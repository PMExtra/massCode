import { httpRuntimeNavigation } from '@/composables/spaces/http/runtimeNavigation'
import { ipc } from '@/electron'

// Меньше 60s-таймаута main: зависший save не должен навсегда блокировать выход.
export const EDITOR_FLUSH_TIMEOUT_MS = 10_000

// Best effort: ошибка или таймаут сохранения не запрещают выход, иначе
// постоянная ошибка записи не дала бы закрыть приложение вовсе. Всё, что так и
// не записалось, откладывается в recovery-область до разрешения выхода.
async function flushEditorUpdatesBeforeLeave(
  flushEditorUpdates: () => Promise<unknown>,
  stageUnsavedEdits: () => Promise<unknown>,
) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      flushEditorUpdates(),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Timed out flushing pending edits')),
          EDITOR_FLUSH_TIMEOUT_MS,
        )
      }),
    ])
  }
  catch (error) {
    console.error('Failed to flush pending edits before leaving:', error)
    await stageUnsavedEdits().catch(console.error)
  }
  finally {
    clearTimeout(timer)
  }
}

export function registerLifecycleListener(
  flushMathWrites: () => Promise<void>,
  flushEditorUpdates: () => Promise<unknown>,
  stageUnsavedEdits: () => Promise<unknown>,
) {
  ipc.on('system:confirm-leave', async (_, payload: { id: number }) => {
    let allowed = false
    try {
      if (await httpRuntimeNavigation.confirmLeave()) {
        await Promise.all([
          flushMathWrites(),
          flushEditorUpdatesBeforeLeave(flushEditorUpdates, stageUnsavedEdits),
        ])
        allowed = true
      }
    }
    catch {
      allowed = false
    }
    finally {
      ipc.send('system:confirm-leave-result', { id: payload.id, allowed })
    }
  })
}
