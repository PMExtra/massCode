import type { BrowserWindow, WebContents } from 'electron'
import process from 'node:process'
import { app } from 'electron'

let getWindow: () => BrowserWindow | undefined = () => undefined
let showWindow: () => void = () => {}
let readyContents: WebContents | null = null
const pendingUrls: string[] = []

// show показывает главное окно и при необходимости создаёт его (скрытый
// запуск, окно закрыто в трей).
export function configureDeepLinks(
  window: () => BrowserWindow | undefined,
  show: () => void,
) {
  getWindow = window
  showWindow = show
}

function showMainWindow(): void {
  showWindow()

  const window = getWindow()
  // Запрос из другого приложения (launcher, HTTP API) не выводит massCode
  // на передний план macOS без явной активации приложения.
  if (process.platform === 'darwin' && window && !window.isDestroyed())
    app.focus({ steal: true })
}

function flushPendingDeepLinks(): void {
  const window = getWindow()
  if (
    !window
    || window.isDestroyed()
    || readyContents !== window.webContents
  ) {
    return
  }

  for (const url of pendingUrls.splice(0))
    window.webContents.send('system:deep-link', url)
}

// Ссылка ставится в очередь до готовности renderer: сразу после старта или
// перезагрузки окна listener `system:deep-link` ещё не зарегистрирован.
export function dispatchDeepLink(url: string): void {
  pendingUrls.push(url)
  showMainWindow()
  flushPendingDeepLinks()
}

export function markDeepLinkRendererReady(contents: WebContents): void {
  const window = getWindow()
  if (!window || window.isDestroyed() || contents !== window.webContents)
    return

  if (readyContents !== contents) {
    readyContents = contents
    contents.once('did-start-loading', () => {
      if (readyContents === contents)
        readyContents = null
    })
  }

  flushPendingDeepLinks()
}
