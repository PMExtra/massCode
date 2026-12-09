import type { LoginItemStatus } from '~/shared/loginItem'
import { useSonner } from '@/composables/useSonner'
import { i18n, ipc } from '@/electron'
import { useEventListener } from '@vueuse/core'

export function useLoginItem() {
  const { sonner } = useSonner()
  const status = ref<LoginItemStatus>()
  const busy = ref(false)

  const enabled = computed(() => status.value?.state === 'enabled')

  async function load() {
    try {
      status.value = (await ipc.invoke(
        'system:login-item-status',
        null,
      )) as LoginItemStatus
    }
    catch {
      sonner({
        type: 'error',
        message: i18n.t('preferences:general.loginItem.errors.status'),
      })
    }
  }

  async function setEnabled(value: boolean) {
    if (busy.value)
      return

    busy.value = true
    try {
      status.value = (await ipc.invoke(
        'system:login-item-set',
        value,
      )) as LoginItemStatus
    }
    catch {
      sonner({
        type: 'error',
        message: i18n.t('preferences:general.loginItem.errors.update'),
      })
      await load()
    }
    finally {
      busy.value = false
    }
  }

  onMounted(load)
  // Пользователь мог изменить автозапуск в системных настройках, пока окно
  // было неактивно: перечитываем состояние при возврате фокуса.
  useEventListener(window, 'focus', load)

  return {
    status,
    busy,
    enabled,
    setEnabled,
  }
}
