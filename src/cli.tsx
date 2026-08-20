#!/usr/bin/env bun
import { render } from 'ink'
import React from 'react'
import { App } from './app'
import { loadConfig, normalizeBaseUrl } from './config'
import type { ThemeName } from './types'

export const VERSION = '1.0.0'
const HELP =
  `textlog ${VERSION}\n\nUsage: textlog [options]\n\n  --url <origin>              Textlog-compatible instance\n  --theme <auto|light|dark>   Color theme\n  --help                      Show help\n  --version                   Show version\n\nEnvironment: TEXTLOG_URL, TEXTLOG_TOKEN, TEXTLOG_THEME, NO_COLOR`

export function parseArgs(args: string[]) {
  const result: { url?: string; theme?: ThemeName; help?: boolean; version?: boolean } = {}
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--help' || arg === '-h') result.help = true
    else if (arg === '--version' || arg === '-v') result.version = true
    else if (arg === '--url') {
      if (!args[++index]) throw new Error('--url requires a value')
      result.url = normalizeBaseUrl(args[index])
    }
    else if (arg === '--theme') {
      const theme = args[++index]
      if (!['auto', 'light', 'dark'].includes(theme)) throw new Error('--theme must be auto, light, or dark')
      result.theme = theme as ThemeName
    }
    else throw new Error(`Unknown option: ${arg}`)
  }
  return result
}

async function main() {
  let args
  try {
    args = parseArgs(process.argv.slice(2))
  }
  catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 2
    return
  }
  if (args.help) return console.log(HELP)
  if (args.version) return console.log(VERSION)
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('textlog requires an interactive terminal')
    process.exitCode = 1
    return
  }
  const config = await loadConfig()
  if (args.url) config.baseUrl = args.url
  if (args.theme) config.theme = args.theme
  const instance = render(<App initialConfig={config} />, {
    exitOnCtrlC: true,
    kittyKeyboard: { mode: 'enabled' },
  })
  await instance.waitUntilExit()
}

if (import.meta.main) await main()
