// Состояние автозапуска massCode при входе в систему. Источник истины — ОС,
// а не настройки: пользователь может выключить автозапуск в системе.
export type LoginItemUnsupportedReason =
  | 'development'
  // macOS 12 и ниже: нет SMAppService для LaunchAgent.
  | 'macosTooOld'
  | 'platform'
  | 'sandbox'
  | 'translocated'

export type LoginItemState =
  // Приложение действительно запустится при входе.
  | 'enabled'
  // Автозапуск не настроен.
  | 'disabled'
  // macOS: запись есть, но выключена или ждёт подтверждения в «Объектах входа».
  | 'requires-approval'
  // Windows (StartupApproved) / Linux (Hidden, X-GNOME-Autostart-enabled=false):
  // запись есть, но выключена в системе.
  | 'disabled-by-system'
  // Linux: запись massCode указывает на другой исполняемый файл (AppImage
  // перемещён). На Windows такие записи чинятся при старте (repairLoginItem).
  | 'outdated'

export interface LoginItemStatus {
  supported: boolean
  unsupportedReason: LoginItemUnsupportedReason | null
  state: LoginItemState
}
