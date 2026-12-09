import path from 'node:path'
import process from 'node:process'
import { app, Menu, nativeImage, Tray } from 'electron'
import i18n from './i18n'
import { store } from './store'

interface TrayActions {
  show: () => void
  quit: () => void
}

let tray: Tray | null = null
let trayActions: TrayActions | null = null
let alwaysShowTray = false

// Иконки лежат в build/icons и попадают в пакет через `files` в
// electron-builder.json. На macOS суффикс Template включает template image:
// система сама перекрашивает её под светлую и тёмную строку меню.
function getTrayIconPath(): string {
  const fileName
    = process.platform === 'darwin'
      ? 'trayTemplate.png'
      : process.platform === 'win32'
        ? 'tray.ico'
        : 'tray.png'
  return path.join(__dirname, '../../build/icons', fileName)
}

export function hasTray(): boolean {
  return tray !== null
}

function createTray(actions: TrayActions): void {
  if (tray)
    return

  tray = new Tray(nativeImage.createFromPath(getTrayIconPath()))
  tray.setToolTip('massCode')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: i18n.t('menu:tray.show'), click: actions.show },
      { type: 'separator' },
      { label: i18n.t('menu:app.quit'), click: actions.quit },
    ]),
  )
  // Windows и Linux: клик по иконке открывает окно, меню — по правому клику.
  // На macOS клик открывает меню.
  if (process.platform !== 'darwin')
    tray.on('click', actions.show)
}

export function destroyTray(): void {
  if (!tray)
    return
  tray.destroy()
  tray = null
}

// Трей показывается при включённой опции «Сворачивать в трей» и всегда
// при скрытом запуске (alwaysShow), иначе окно будет не открыть.
export function syncTray(): void {
  if (!trayActions)
    return
  if (alwaysShowTray || store.preferences.get('general.closeToTray') === true) {
    createTray(trayActions)
  }
  else if (tray) {
    destroyTray()
    // Окно могло быть спрятано вместе с иконкой Dock: без трея её нужно вернуть.
    if (process.platform === 'darwin')
      void app.dock?.show()
  }
}

// После первого показа окна приложение ведёт себя как при обычном запуске:
// трей остаётся, только если включена опция «Сворачивать в трей».
export function releaseForcedTray(): void {
  if (!alwaysShowTray)
    return
  alwaysShowTray = false
  syncTray()
}

export function configureTray(actions: TrayActions, alwaysShow: boolean): void {
  trayActions = actions
  alwaysShowTray = alwaysShow
  syncTray()
}
