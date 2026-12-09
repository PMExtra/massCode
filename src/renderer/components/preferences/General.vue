<script setup lang="ts">
import { Button } from '@/components/ui/shadcn/button'
import { Switch } from '@/components/ui/shadcn/switch'
import { useSonner } from '@/composables/useSonner'
import { i18n, ipc, store } from '@/electron'
import { isMac, isWindows } from '@/utils'
import { useLoginItem } from './useLoginItem'

const MAC_LOGIN_ITEMS_URL
  = 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension'

const { status, busy, enabled, setEnabled } = useLoginItem()
const { sonner } = useSonner()

const startHidden = ref(
  store.preferences.get('general.startHiddenAtLogin') === true,
)
const closeToTray = ref(store.preferences.get('general.closeToTray') === true)
const isLinux = !isMac && !isWindows
const closeToTrayKeys = isMac
  ? { label: 'labelMac', description: 'descriptionMac' }
  : { label: 'label', description: 'description' }

// Включённым переключатель показывается только для рабочей записи (enabled),
// остальные состояния — выключенными. Где включение не поддерживается,
// переключатель активен лишь для того, чтобы выключить рабочую запись;
// неисправную запись там убирают в системных настройках.
const loginItemSwitchDisabled = computed(
  () =>
    !status.value || busy.value || (!status.value.supported && !enabled.value),
)

const loginItemHint = computed(() => {
  const value = status.value
  if (!value)
    return ''
  if (value.unsupportedReason) {
    return i18n.t(
      `preferences:general.loginItem.unsupported.${value.unsupportedReason}`,
    )
  }
  if (value.state === 'requires-approval')
    return i18n.t('preferences:general.loginItem.requiresApproval')
  if (value.state === 'disabled-by-system') {
    return i18n.t(
      `preferences:general.loginItem.${isWindows ? 'disabledBySystemWindows' : 'disabledBySystemLinux'}`,
    )
  }
  if (value.state === 'outdated')
    return i18n.t('preferences:general.loginItem.outdated')
  return ''
})

watch(startHidden, (value) => {
  store.preferences.set('general.startHiddenAtLogin', value)
})

// Трей создаёт main process, поэтому настройка меняется через IPC.
async function setCloseToTray(value: boolean) {
  closeToTray.value = value
  try {
    await ipc.invoke('system:close-to-tray-set', value)
  }
  catch {
    closeToTray.value = !value
    sonner({
      type: 'error',
      message: i18n.t('preferences:general.closeToTray.error'),
    })
  }
}
</script>

<template>
  <div class="space-y-4">
    <UiMenuFormSection :label="i18n.t('preferences:general.startup')">
      <UiMenuFormItem
        :label="i18n.t('preferences:general.launchAtLogin.label')"
      >
        <div class="flex min-h-9 flex-wrap items-center gap-2">
          <Switch
            :checked="enabled"
            :disabled="loginItemSwitchDisabled"
            @update:checked="setEnabled"
          />
          <Button
            v-if="status?.state === 'requires-approval'"
            variant="outline"
            @click="ipc.invoke('system:open-external', MAC_LOGIN_ITEMS_URL)"
          >
            {{ i18n.t("preferences:general.loginItem.openSettings") }}
          </Button>
        </div>
        <template #description>
          <UiStatus
            v-if="loginItemHint"
            state="error"
          >
            {{ loginItemHint }}
          </UiStatus>
          <template v-else>
            {{ i18n.t("preferences:general.launchAtLogin.description") }}
          </template>
        </template>
      </UiMenuFormItem>
      <UiMenuFormItem :label="i18n.t('preferences:general.startHidden.label')">
        <Switch
          :checked="startHidden"
          :disabled="!status?.supported"
          @update:checked="startHidden = $event"
        />
        <template #description>
          {{ i18n.t("preferences:general.startHidden.description") }}
        </template>
      </UiMenuFormItem>
    </UiMenuFormSection>

    <UiMenuFormSection :label="i18n.t('preferences:general.window')">
      <UiMenuFormItem
        :label="i18n.t(`preferences:general.closeToTray.${closeToTrayKeys.label}`)"
      >
        <Switch
          :checked="closeToTray"
          @update:checked="setCloseToTray"
        />
        <template #description>
          {{
            i18n.t(`preferences:general.closeToTray.${closeToTrayKeys.description}`)
          }}
          <template v-if="isLinux">
            {{ i18n.t("preferences:general.closeToTray.linuxHint") }}
          </template>
        </template>
      </UiMenuFormItem>
    </UiMenuFormSection>
  </div>
</template>
