import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { FeedKind, ThemeName } from './types'

export const DEFAULT_URL = 'https://textlog.cc'
export type Config = { baseUrl: string; theme: ThemeName; token?: string; lastTab?: FeedKind }

export function normalizeBaseUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  }
  catch {
    throw new Error('Textlog URL must be a valid HTTP(S) URL')
  }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Textlog URL must use HTTP or HTTPS')
  url.pathname = url.pathname.replace(/\/+$/, '')
  if (url.search || url.hash) throw new Error('Textlog URL cannot include a query or fragment')
  return url.toString().replace(/\/$/, '')
}

export function configPath(env: Record<string, string | undefined> = process.env): string {
  if (process.platform === 'win32') {
    return join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'textlog', 'config.json')
  }
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support', 'textlog', 'config.json')
  return join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'textlog', 'config.json')
}

export async function loadConfig(env: Record<string, string | undefined> = process.env): Promise<Config> {
  let stored: Partial<Config> = {}
  try {
    stored = JSON.parse(await readFile(configPath(env), 'utf8')) as Partial<Config>
  }
  catch {}
  const theme = env.NO_COLOR !== undefined ? 'light' : (env.TEXTLOG_THEME || stored.theme || 'auto')
  return {
    baseUrl: normalizeBaseUrl(env.TEXTLOG_URL || stored.baseUrl || DEFAULT_URL),
    theme: ['auto', 'light', 'dark'].includes(theme) ? theme as ThemeName : 'auto',
    token: env.TEXTLOG_TOKEN || stored.token,
    lastTab: ['for-you', 'to-me', 'hot', 'latest'].includes(stored.lastTab || '') ? stored.lastTab : undefined,
  }
}

export async function saveConfig(config: Config, env: Record<string, string | undefined> = process.env) {
  const path = configPath(env)
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
  await chmod(temporary, 0o600)
  await rename(temporary, path)
  await chmod(path, 0o600)
}
