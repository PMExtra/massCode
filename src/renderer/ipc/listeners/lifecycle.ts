import { httpRuntimeNavigation } from '@/composables/spaces/http/runtimeNavigation'
import { ipc } from '@/electron'

// Меньше 60s-таймаута main: зависший save не должен навсегда блокировать выход.
export const EDITOR_FLUSH_TIMEOUT_MS = 10_000

// Best effort: ошибка или таймаут сохранения не запрещают выход, иначе
// постоянная ошибка записи не дала бы закрыть приложение вовсе.
async function flushEditorUpdatesBeforeLeave(
  flushEditorUpdates: () => Promise<unknown>,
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
  }
  finally {
    clearTimeout(timer)
  }
}

export function registerLifecycleListener(
  flushMathWrites: () => Promise<void>,
  flushEditorUpdates: () => Promise<unknown>,
) {
  ipc.on('system:confirm-leave', async (_, payload: { id: number }) => {
    let allowed = false
    try {
      if (await httpRuntimeNavigation.confirmLeave()) {
        await Promise.all([
          flushMathWrites(),
          flushEditorUpdatesBeforeLeave(flushEditorUpdates),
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
