import type {
  LoginItemState,
  LoginItemStatus,
  LoginItemUnsupportedReason,
} from '../shared/loginItem'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { app } from 'electron'

// Флаг в командной строке автозапуска. Windows и Linux передают его напрямую,
// macOS — через LaunchAgent в бандле (build/macos): SMAppService.mainApp
// аргументы не принимает, а wasOpenedAtLogin для него ненадёжен.
export const LOGIN_LAUNCH_FLAG = '--launched-at-login'
// С этим флагом LaunchAgent запускает бинарник massCode (см. handOffMacLoginAgentLaunch).
const MAC_LOGIN_AGENT_FLAG = '--login-agent'

// Имя значения в HKCU\...\Run. Задано явно (а не AppUserModelId по умолчанию),
// чтобы NSIS-деинсталлятор удалял ту же запись (build/installer.nsh).
const WINDOWS_RUN_VALUE_NAME = 'massCode'
const WINDOWS_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const WINDOWS_STARTUP_APPROVED_KEY
  = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
const LINUX_DESKTOP_FILE = 'masscode.desktop'
// Файл лежит в Contents/Library/LaunchAgents (electron-builder mac.extraFiles).
const MAC_AGENT_OPTIONS = {
  type: 'agentService',
  serviceName: 'io.masscode.app.login.plist',
} as const

// AppImage и portable-сборка запускаются из временной распаковки,
// поэтому в автозапуск пишем путь к исходному файлу.
function getExecutablePath(): string {
  return (
    process.env.APPIMAGE
    || process.env.PORTABLE_EXECUTABLE_FILE
    || process.execPath
  )
}

function getUnsupportedReason(): LoginItemUnsupportedReason | null {
  if (!['darwin', 'win32', 'linux'].includes(process.platform))
    return 'platform'
  // LaunchAgent регистрируется через SMAppService: macOS 13+ (Darwin 22).
  // Проверяется до development, чтобы и в dev не трогать API login item.
  if (
    process.platform === 'darwin'
    && Number.parseInt(os.release(), 10) < 22
  ) {
    return 'macosTooOld'
  }
  // В dev исполняемый файл — голый Electron без пути к приложению.
  if (!app.isPackaged)
    return 'development'
  // Запуск из App Translocation (не перемещён в /Applications) даёт
  // случайный временный путь, который не переживёт перезагрузку.
  if (
    process.platform === 'darwin'
    && process.execPath.includes('/AppTranslocation/')
  ) {
    return 'translocated'
  }
  // Snap/Flatpak не могут писать в ~/.config/autostart хоста.
  if (
    process.platform === 'linux'
    && (process.env.SNAP
      || process.env.FLATPAK_ID
      || fs.existsSync('/.flatpak-info'))
  ) {
    return 'sandbox'
  }
  return null
}

function getLinuxDesktopFilePath(): string {
  const configHome
    = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config')
  return path.join(configHome, 'autostart', LINUX_DESKTOP_FILE)
}

// Desktop Entry Spec: аргумент в кавычках экранирует " ` $ \, затем к значению
// применяется общее экранирование строк (\ → \\, перевод строки → \n и т. п.),
// а % удваивается.
const DESKTOP_STRING_ESCAPES: Record<string, string> = {
  '\\': '\\\\',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
}
const DESKTOP_STRING_UNESCAPES: Record<string, string> = {
  '\\': '\\',
  'n': '\n',
  'r': '\r',
  't': '\t',
}

function quoteDesktopExecArg(value: string): string {
  const quoted = `"${value.replace(/["`$\\]/g, '\\$&')}"`
  return quoted
    .replace(/[\\\n\r\t]/g, char => DESKTOP_STRING_ESCAPES[char])
    .replace(/%/g, '%%')
}

// Обратное к quoteDesktopExecArg для своей строки Exec: путь или null.
function parseLinuxExecPath(exec: string): string | null {
  const suffix = ` ${LOGIN_LAUNCH_FLAG}`
  if (!exec.endsWith(suffix))
    return null
  const quoted = exec
    .slice(0, -suffix.length)
    .replace(/%%/g, '%')
    .replace(/\\([\\nrt])/g, (_, char: string) => DESKTOP_STRING_UNESCAPES[char])
  if (quoted.length < 2 || !quoted.startsWith('"') || !quoted.endsWith('"'))
    return null
  return quoted.slice(1, -1).replace(/\\(["`$\\])/g, '$1')
}

function getLinuxExecLine(): string {
  return `${quoteDesktopExecArg(getExecutablePath())} ${LOGIN_LAUNCH_FLAG}`
}

function readDesktopEntry(content: string): Map<string, string> {
  const entries = new Map<string, string>()
  let inMainGroup = false

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith('[')) {
      inMainGroup = line === '[Desktop Entry]'
      continue
    }
    const separator = line.indexOf('=')
    if (!inMainGroup || separator <= 0 || line.startsWith('#'))
      continue
    entries.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim())
  }

  return entries
}

function readLinuxEntry(): Map<string, string> | null {
  try {
    return readDesktopEntry(fs.readFileSync(getLinuxDesktopFilePath(), 'utf8'))
  }
  catch {
    return null
  }
}

function getLinuxState(entry = readLinuxEntry()): LoginItemState {
  if (!entry)
    return 'disabled'
  // KDE выключает автозапуск через Hidden=true, GNOME Tweaks — через
  // X-GNOME-Autostart-enabled=false.
  if (
    entry.get('Hidden') === 'true'
    || entry.get('X-GNOME-Autostart-enabled') === 'false'
  ) {
    return 'disabled-by-system'
  }
  return entry.get('Exec') === getLinuxExecLine() ? 'enabled' : 'outdated'
}

// Чиним только свою запись (с флагом), и только если прежний файл исчез
// (AppImage обновился под новым именем): иначе автозапуск переехал бы на любую
// случайно запущенную копию. Меняем лишь Exec, остальные ключи сохраняем.
function repairLinuxEntry(): boolean {
  const entry = readLinuxEntry()
  const exec = entry?.get('Exec') ?? ''
  const previousPath = parseLinuxExecPath(exec)
  if (
    getLinuxState(entry) !== 'outdated'
    || !previousPath
    || fs.existsSync(previousPath)
  ) {
    return false
  }

  const filePath = getLinuxDesktopFilePath()
  const content = fs.readFileSync(filePath, 'utf8')
  fs.writeFileSync(
    filePath,
    content.replace(/^Exec=.*$/m, () => `Exec=${getLinuxExecLine()}`),
    'utf8',
  )
  return true
}

function setLinuxEnabled(enabled: boolean): void {
  const filePath = getLinuxDesktopFilePath()
  if (!enabled) {
    fs.rmSync(filePath, { force: true })
    return
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(
    filePath,
    `[Desktop Entry]
Type=Application
Name=massCode
Exec=${getLinuxExecLine()}
Terminal=false
NoDisplay=true
X-GNOME-Autostart-enabled=true
`,
    'utf8',
  )
}

function getWindowsLoginItemOptions() {
  // Путь в кавычках: иначе Run-значение и сравнение путей ломаются на пробелах
  // (например, в имени пользователя).
  return { path: `"${getExecutablePath()}"`, args: [LOGIN_LAUNCH_FLAG] }
}

function getWindowsState(): LoginItemState {
  // launchItems содержит только записи, указывающие на текущий исполняемый файл.
  const settings = app.getLoginItemSettings(getWindowsLoginItemOptions())
  const item = settings.launchItems.find(
    launchItem =>
      launchItem.name === WINDOWS_RUN_VALUE_NAME && launchItem.scope === 'user',
  )

  if (!item)
    return 'disabled'
  // enabled === false: запись выключена в диспетчере задач / параметрах Windows
  // (HKCU\...\Explorer\StartupApproved\Run).
  return item.enabled ? 'enabled' : 'disabled-by-system'
}

// Electron не отдаёт Run-значения с другим путём, поэтому читаем реестр через
// reg.exe. Данные сравниваем только по ASCII-флагу: вывод reg.exe в OEM-кодировке.
function queryWindowsRegistryValue(key: string): Promise<string | null> {
  return new Promise((resolve) => {
    // Полный путь: по одному имени Windows ищет exe и в текущей папке.
    const regPath = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'reg.exe',
    )
    execFile(
      regPath,
      ['query', key, '/v', WINDOWS_RUN_VALUE_NAME],
      { windowsHide: true, timeout: 10_000 },
      (error, stdout) => {
        if (error) {
          resolve(null)
          return
        }
        const line = stdout
          .split(/\r?\n/)
          .find(row => row.trim().startsWith(`${WINDOWS_RUN_VALUE_NAME} `))
        // Формат строки: «<имя>    REG_<тип>    <данные>».
        const typeIndex = line?.indexOf(' REG_') ?? -1
        if (!line || typeIndex < 0) {
          resolve(null)
          return
        }
        const rest = line.slice(typeIndex + 1)
        const dataIndex = rest.search(/\s/)
        resolve(dataIndex < 0 ? '' : rest.slice(dataIndex).trim())
      },
    )
  })
}

// Запись massCode с флагом есть, но указывает на другой exe (portable-файл
// новой версии, другая папка установки) и не выключена в StartupApproved.
// Прежний exe должен отсутствовать, иначе автозапуск переехал бы на любую
// случайно запущенную копию (например, portable из «Загрузок»).
async function isWindowsEntryOutdated(): Promise<boolean> {
  if (getWindowsState() !== 'disabled')
    return false
  const command = await queryWindowsRegistryValue(WINDOWS_RUN_KEY)
  if (!command?.includes(LOGIN_LAUNCH_FLAG))
    return false
  const closingQuote = command.indexOf('"', 1)
  const previousPath = command.startsWith('"')
    ? closingQuote > 0
      ? command.slice(1, closingQuote)
      : ''
    : command.slice(0, command.indexOf(` ${LOGIN_LAUNCH_FLAG}`))
  // Не-ASCII путь reg.exe выводит в OEM-кодировке: проверить его нельзя.
  if (
    !previousPath
    || /[^\x20-\x7E]/.test(previousPath)
    || fs.existsSync(previousPath)
  ) {
    return false
  }
  const approved = await queryWindowsRegistryValue(WINDOWS_STARTUP_APPROVED_KEY)
  // Первый байт 02 или 00 — включено (так же считает Electron), 03 — выключено.
  return approved === null || /^0[02]/.test(approved)
}

// Выключение в «Системных настройках → Объекты входа» переводит запись
// в requires-approval. not-found (plist нет в бандле) считаем выключенным:
// включение тогда завершится ошибкой в setMacEnabled.
function getMacState(): LoginItemState {
  const { status } = app.getLoginItemSettings(MAC_AGENT_OPTIONS)
  if (status === 'enabled' || status === 'requires-approval')
    return status
  return 'disabled'
}

// На части версий macOS 13 статус SMAppService обновляется не сразу.
const MAC_STATUS_RETRY_DELAY_MS = 400

async function setMacEnabled(enabled: boolean): Promise<void> {
  app.setLoginItemSettings({ ...MAC_AGENT_OPTIONS, openAtLogin: enabled })
  // Electron не сообщает об ошибке регистрации (только пишет в лог), поэтому
  // проверяем статус, перечитав его ещё раз после паузы.
  if (!enabled || getMacState() !== 'disabled')
    return
  await new Promise(resolve => setTimeout(resolve, MAC_STATUS_RETRY_DELAY_MS))
  if (getMacState() === 'disabled')
    throw new Error('Could not register the login LaunchAgent')
}

export function getLoginItemStatus(): LoginItemStatus {
  const unsupportedReason = getUnsupportedReason()
  let state: LoginItemState = 'disabled'

  if (unsupportedReason !== 'platform' && unsupportedReason !== 'macosTooOld') {
    if (process.platform === 'darwin')
      state = getMacState()
    else if (process.platform === 'win32')
      state = getWindowsState()
    else
      state = getLinuxState()
  }

  return {
    supported: unsupportedReason === null,
    unsupportedReason,
    state,
  }
}

export async function setLoginItemEnabled(
  enabled: boolean,
): Promise<LoginItemStatus> {
  const unsupportedReason = getUnsupportedReason()
  // Выключить разрешаем всегда, чтобы можно было убрать старую запись.
  if (enabled && unsupportedReason)
    throw new Error(`Login item is not supported: ${unsupportedReason}`)
  // На macOS < 13 записи massCode быть не может: системе нечего передавать.
  if (unsupportedReason === 'macosTooOld')
    return getLoginItemStatus()

  if (process.platform === 'darwin') {
    await setMacEnabled(enabled)
  }
  else if (process.platform === 'win32') {
    app.setLoginItemSettings({
      ...getWindowsLoginItemOptions(),
      openAtLogin: enabled,
      // Явное включение пользователем снимает отключение в StartupApproved.
      enabled,
      name: WINDOWS_RUN_VALUE_NAME,
    })
  }
  else if (process.platform === 'linux') {
    setLinuxEnabled(enabled)
  }

  return getLoginItemStatus()
}

// Обновление могло сменить путь к приложению (новое имя AppImage, другая папка
// или portable-файл). Чиним только включённую запись massCode: выключенную
// пользователем в системе не трогаем. На macOS LaunchAgent указывает на бандл
// относительным путём, чинить нечего.
export async function repairLoginItem(): Promise<boolean> {
  if (getUnsupportedReason())
    return false
  if (process.platform === 'linux')
    return repairLinuxEntry()
  if (process.platform !== 'win32' || !(await isWindowsEntryOutdated()))
    return false
  await setLoginItemEnabled(true)
  return true
}

// macOS: LaunchAgent запускает бинарник внутри задания launchd. Такой
// процесс launchd завершил бы при снятии регистрации агента (выключение опции),
// поэтому передаём запуск LaunchServices и сразу выходим. Вызывать до
// requestSingleInstanceLock. Если massCode уже запущен, open его только найдёт.
export function handOffMacLoginAgentLaunch(): boolean {
  if (
    process.platform !== 'darwin'
    || !process.argv.includes(MAC_LOGIN_AGENT_FLAG)
  ) {
    return false
  }

  // .../massCode.app/Contents/MacOS/massCode → .../massCode.app
  const bundlePath = path.resolve(path.dirname(process.execPath), '../..')
  spawn('/usr/bin/open', ['-g', '-a', bundlePath, '--args', LOGIN_LAUNCH_FLAG], {
    detached: true,
    stdio: 'ignore',
  })
    .on('error', () => {})
    .unref()
  app.exit(0)
  return true
}

export function wasLaunchedAtLogin(): boolean {
  return process.argv.includes(LOGIN_LAUNCH_FLAG)
}
