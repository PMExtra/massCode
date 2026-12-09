import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getLoginItemStatus,
  handOffMacLoginAgentLaunch,
  repairLoginItem,
  setLoginItemEnabled,
} from '../loginItem'

const context = vi.hoisted(() => ({
  appExit: vi.fn(),
  spawn: vi.fn(),
  getLoginItemSettings: vi.fn(),
  setLoginItemSettings: vi.fn(),
  // Значения реестра по ключу reg query; отсутствующий ключ — ошибка reg.exe.
  registry: new Map<string, string>(),
}))

vi.mock('node:child_process', () => ({
  spawn: context.spawn,
  execFile: vi.fn(
    (
      _command: string,
      args: string[],
      _options: unknown,
      callback: (error: Error | null, stdout: string) => void,
    ) => {
      const value = context.registry.get(args[1])
      if (value === undefined) {
        callback(new Error('not found'), '')
        return
      }
      callback(null, `\r\n${args[1]}\r\n    massCode    ${value}\r\n\r\n`)
    },
  ),
}))

const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const STARTUP_APPROVED_KEY
  = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'

vi.mock('electron', () => ({
  app: {
    exit: context.appExit,
    isPackaged: true,
    getLoginItemSettings: context.getLoginItemSettings,
    setLoginItemSettings: context.setLoginItemSettings,
  },
}))

let configHome: string

beforeEach(() => {
  vi.clearAllMocks()
  context.registry.clear()
  configHome = fs.mkdtempSync(path.join(os.tmpdir(), 'masscode-login-'))
  vi.stubEnv('XDG_CONFIG_HOME', configHome)
  vi.stubEnv('APPIMAGE', '/home/user/Apps/mass Code.AppImage')
  vi.stubEnv('SNAP', '')
  vi.stubEnv('FLATPAK_ID', '')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  fs.rmSync(configHome, { recursive: true, force: true })
})

function mockPlatform(platform: NodeJS.Platform) {
  vi.spyOn(process, 'platform', 'get').mockReturnValue(platform)
}

describe('linux autostart', () => {
  const desktopFile = () =>
    path.join(configHome, 'autostart', 'masscode.desktop')

  beforeEach(() => mockPlatform('linux'))

  it('writes the AppImage path and reports enabled', async () => {
    expect((await setLoginItemEnabled(true)).state).toBe('enabled')
    expect(fs.readFileSync(desktopFile(), 'utf8')).toContain(
      'Exec="/home/user/Apps/mass Code.AppImage" --launched-at-login',
    )
  })

  it('treats Hidden and X-GNOME-Autostart-enabled=false as disabled', async () => {
    await setLoginItemEnabled(true)
    const content = fs.readFileSync(desktopFile(), 'utf8')
    fs.writeFileSync(desktopFile(), `${content}Hidden=true\n`)
    expect(getLoginItemStatus().state).toBe('disabled-by-system')

    fs.writeFileSync(
      desktopFile(),
      content.replace(
        'X-GNOME-Autostart-enabled=true',
        'X-GNOME-Autostart-enabled=false',
      ),
    )
    expect(getLoginItemStatus().state).toBe('disabled-by-system')
  })

  it('reports an entry for another executable as outdated', async () => {
    await setLoginItemEnabled(true)
    vi.stubEnv('APPIMAGE', '/opt/massCode.AppImage')
    expect(getLoginItemStatus().state).toBe('outdated')
  })

  it('removes the entry when disabled', async () => {
    await setLoginItemEnabled(true)
    expect((await setLoginItemEnabled(false)).state).toBe('disabled')
    expect(fs.existsSync(desktopFile())).toBe(false)
  })

  it('repairs an own outdated entry on startup', async () => {
    await setLoginItemEnabled(true)
    vi.stubEnv('APPIMAGE', '/opt/massCode-2.AppImage')
    await expect(repairLoginItem()).resolves.toBe(true)
    expect(fs.readFileSync(desktopFile(), 'utf8')).toContain(
      'Exec="/opt/massCode-2.AppImage" --launched-at-login',
    )
    expect(getLoginItemStatus().state).toBe('enabled')
  })

  it('keeps other keys when repairing', async () => {
    await setLoginItemEnabled(true)
    const content = fs.readFileSync(desktopFile(), 'utf8')
    fs.writeFileSync(desktopFile(), `${content}X-GNOME-Autostart-Delay=10\n`)
    vi.stubEnv('APPIMAGE', '/opt/massCode-2.AppImage')
    await expect(repairLoginItem()).resolves.toBe(true)
    expect(fs.readFileSync(desktopFile(), 'utf8')).toContain(
      'X-GNOME-Autostart-Delay=10',
    )
  })

  it('does not move the entry while the previous AppImage exists', async () => {
    const previous = path.join(configHome, 'mass $Code`"%\\\n.AppImage')
    fs.writeFileSync(previous, '')
    vi.stubEnv('APPIMAGE', previous)
    expect((await setLoginItemEnabled(true)).state).toBe('enabled')
    expect(fs.readFileSync(desktopFile(), 'utf8')).toContain('%\\\\\\\\\\n.AppImage')
    vi.stubEnv('APPIMAGE', '/opt/massCode-2.AppImage')
    await expect(repairLoginItem()).resolves.toBe(false)
    expect(getLoginItemStatus().state).toBe('outdated')

    fs.rmSync(previous)
    await expect(repairLoginItem()).resolves.toBe(true)
  })

  it('does not repair an entry disabled by the desktop environment', async () => {
    await setLoginItemEnabled(true)
    const content = fs.readFileSync(desktopFile(), 'utf8')
    fs.writeFileSync(desktopFile(), `${content}Hidden=true\n`)
    vi.stubEnv('APPIMAGE', '/opt/massCode-2.AppImage')
    await expect(repairLoginItem()).resolves.toBe(false)
    expect(fs.readFileSync(desktopFile(), 'utf8')).toContain('Hidden=true')
  })

  it('does not touch a foreign entry or create a missing one', async () => {
    await expect(repairLoginItem()).resolves.toBe(false)
    expect(fs.existsSync(desktopFile())).toBe(false)

    fs.mkdirSync(path.dirname(desktopFile()), { recursive: true })
    const foreign = '[Desktop Entry]\nType=Application\nExec=/usr/bin/masscode\n'
    fs.writeFileSync(desktopFile(), foreign)
    await expect(repairLoginItem()).resolves.toBe(false)
    expect(fs.readFileSync(desktopFile(), 'utf8')).toBe(foreign)
  })

  it('is unsupported in Snap', async () => {
    vi.stubEnv('SNAP', '/snap/masscode/1')
    expect(getLoginItemStatus()).toMatchObject({
      supported: false,
      unsupportedReason: 'sandbox',
    })
    await expect(setLoginItemEnabled(true)).rejects.toThrow()
  })
})

describe('windows login item', () => {
  beforeEach(() => mockPlatform('win32'))

  it('maps StartupApproved state from launch items', () => {
    context.getLoginItemSettings.mockReturnValue({
      launchItems: [
        { name: 'massCode', scope: 'user', enabled: false, path: '', args: [] },
      ],
    })
    expect(getLoginItemStatus().state).toBe('disabled-by-system')

    context.getLoginItemSettings.mockReturnValue({
      launchItems: [
        { name: 'massCode', scope: 'user', enabled: true, path: '', args: [] },
      ],
    })
    expect(getLoginItemStatus().state).toBe('enabled')

    context.getLoginItemSettings.mockReturnValue({ launchItems: [] })
    expect(getLoginItemStatus().state).toBe('disabled')
  })

  it('registers a named Run value with the quoted path and login flag', async () => {
    vi.stubEnv('APPIMAGE', '')
    vi.stubEnv('PORTABLE_EXECUTABLE_FILE', 'C:\\Users\\John Doe\\massCode.exe')
    context.getLoginItemSettings.mockReturnValue({ launchItems: [] })
    await setLoginItemEnabled(true)
    expect(context.setLoginItemSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        openAtLogin: true,
        enabled: true,
        name: 'massCode',
        path: '"C:\\Users\\John Doe\\massCode.exe"',
        args: ['--launched-at-login'],
      }),
    )
  })

  describe('startup repair', () => {
    beforeEach(() => {
      context.getLoginItemSettings.mockReturnValue({ launchItems: [] })
      context.registry.set(
        RUN_KEY,
        'REG_SZ    "C:\\Old\\massCode.exe" --launched-at-login',
      )
    })

    it('rewrites an own entry that points to another executable', async () => {
      await expect(repairLoginItem()).resolves.toBe(true)
      expect(context.setLoginItemSettings).toHaveBeenCalledWith(
        expect.objectContaining({ openAtLogin: true, name: 'massCode' }),
      )
    })

    it('keeps an entry approved in StartupApproved', async () => {
      context.registry.set(
        STARTUP_APPROVED_KEY,
        'REG_BINARY    020000000000000000000000',
      )
      await expect(repairLoginItem()).resolves.toBe(true)
    })

    it('does not re-enable an entry disabled in StartupApproved', async () => {
      context.registry.set(
        STARTUP_APPROVED_KEY,
        'REG_BINARY    030000000000000000000000',
      )
      await expect(repairLoginItem()).resolves.toBe(false)
      expect(context.setLoginItemSettings).not.toHaveBeenCalled()
    })

    it('does not move the entry while the previous executable exists', async () => {
      const previous = path.join(configHome, 'massCode.exe')
      fs.writeFileSync(previous, '')
      context.registry.set(RUN_KEY, `REG_SZ    "${previous}" --launched-at-login`)
      await expect(repairLoginItem()).resolves.toBe(false)
      expect(context.setLoginItemSettings).not.toHaveBeenCalled()
    })

    it('skips a non-ASCII path it cannot check', async () => {
      context.registry.set(
        RUN_KEY,
        'REG_SZ    "C:\\Users\\Иван\\massCode.exe" --launched-at-login',
      )
      await expect(repairLoginItem()).resolves.toBe(false)
    })

    it('ignores a Run value without the login flag or no value', async () => {
      context.registry.set(RUN_KEY, 'REG_SZ    "C:\\Other\\massCode.exe"')
      await expect(repairLoginItem()).resolves.toBe(false)
      context.registry.clear()
      await expect(repairLoginItem()).resolves.toBe(false)
      expect(context.setLoginItemSettings).not.toHaveBeenCalled()
    })

    it('does nothing when the entry already points to this executable', async () => {
      context.getLoginItemSettings.mockReturnValue({
        launchItems: [
          { name: 'massCode', scope: 'user', enabled: true, path: '', args: [] },
        ],
      })
      await expect(repairLoginItem()).resolves.toBe(false)
      expect(context.setLoginItemSettings).not.toHaveBeenCalled()
    })
  })
})

describe('macOS login item', () => {
  const agent = { type: 'agentService', serviceName: 'io.masscode.app.login.plist' }
  let agentStatus: string

  beforeEach(() => {
    mockPlatform('darwin')
    context.setLoginItemSettings.mockReset()
    vi.spyOn(os, 'release').mockReturnValue('23.0.0')
    agentStatus = 'not-registered'
    context.getLoginItemSettings.mockImplementation(() => ({
      status: agentStatus,
      openAtLogin: agentStatus === 'enabled',
    }))
  })

  it('maps the LaunchAgent SMAppService status', () => {
    agentStatus = 'requires-approval'
    expect(getLoginItemStatus().state).toBe('requires-approval')
    agentStatus = 'enabled'
    expect(getLoginItemStatus().state).toBe('enabled')
    agentStatus = 'not-registered'
    expect(getLoginItemStatus().state).toBe('disabled')
    agentStatus = 'not-found'
    expect(getLoginItemStatus().state).toBe('disabled')
    expect(context.getLoginItemSettings).toHaveBeenCalledWith(agent)
  })

  it('registers the LaunchAgent', async () => {
    context.setLoginItemSettings.mockImplementation(() => {
      agentStatus = 'enabled'
    })
    expect((await setLoginItemEnabled(true)).state).toBe('enabled')
    expect(context.setLoginItemSettings).toHaveBeenCalledWith({
      ...agent,
      openAtLogin: true,
    })
  })

  it('reports a failed registration as an error after one re-read', async () => {
    vi.useFakeTimers()
    try {
      agentStatus = 'not-found'
      const result = expect(setLoginItemEnabled(true)).rejects.toThrow()
      await vi.advanceTimersByTimeAsync(400)
      await result
      // Первое чтение сразу после регистрации и одно повторное.
      expect(context.getLoginItemSettings).toHaveBeenCalledTimes(2)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('accepts a status that updates shortly after registration', async () => {
    vi.useFakeTimers()
    try {
      const pending = setLoginItemEnabled(true)
      agentStatus = 'enabled'
      await vi.advanceTimersByTimeAsync(400)
      expect((await pending).state).toBe('enabled')
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('does not repair anything on macOS', async () => {
    await expect(repairLoginItem()).resolves.toBe(false)
    expect(context.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('is unsupported before macOS 13', async () => {
    vi.mocked(os.release).mockReturnValue('21.6.0')
    expect(getLoginItemStatus()).toEqual({
      supported: false,
      unsupportedReason: 'macosTooOld',
      state: 'disabled',
    })
    await expect(setLoginItemEnabled(true)).rejects.toThrow()
    expect((await setLoginItemEnabled(false)).state).toBe('disabled')
    expect(context.getLoginItemSettings).not.toHaveBeenCalled()
    expect(context.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('hands a LaunchAgent launch off to LaunchServices', () => {
    const unref = vi.fn()
    context.spawn.mockReturnValue({ on: () => ({ unref }) })
    vi.spyOn(process, 'execPath', 'get').mockReturnValue(
      '/Applications/massCode.app/Contents/MacOS/massCode',
    )
    const argv = process.argv
    process.argv = [...argv, '--login-agent']
    try {
      expect(handOffMacLoginAgentLaunch()).toBe(true)
    }
    finally {
      process.argv = argv
    }
    expect(context.spawn).toHaveBeenCalledWith(
      '/usr/bin/open',
      [
        '-g',
        '-a',
        '/Applications/massCode.app',
        '--args',
        '--launched-at-login',
      ],
      expect.objectContaining({ detached: true }),
    )
    expect(unref).toHaveBeenCalledOnce()
    expect(context.appExit).toHaveBeenCalledWith(0)

    expect(handOffMacLoginAgentLaunch()).toBe(false)
  })
})
