import { describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ApiError, TextlogApi } from '../src/api'
import { parseArgs } from '../src/cli'
import { isAsciiArtPost, terminalSafeText, tokenizeRichText } from '../src/components'
import { configPath, loadConfig, normalizeBaseUrl, saveConfig } from '../src/config'
import { initialState, reducer } from '../src/state'
import type { Post, Reply } from '../src/types'
import { buildReplyThread, codePointLength, redact, relativeTime, validatePost } from '../src/utils'

describe('configuration', () => {
  test('normalizes and validates instance URLs', () => {
    expect(normalizeBaseUrl('https://textlog.cc/')).toBe('https://textlog.cc')
    expect(() => normalizeBaseUrl('file:///tmp/no')).toThrow('HTTP')
    expect(() => normalizeBaseUrl('wat')).toThrow('valid')
  })
  test('environment overrides stored values without changing them', async () => {
    const root = await mkdtemp(join(tmpdir(), 'textlog-test-'))
    const env = { XDG_CONFIG_HOME: root }
    await saveConfig({ baseUrl: 'https://stored.example', theme: 'dark', token: 'stored', lastTab: 'to-me' }, env)
    const loaded = await loadConfig({ ...env, TEXTLOG_URL: 'https://override.example', TEXTLOG_TOKEN: 'env' })
    expect(loaded.baseUrl).toBe('https://override.example')
    expect(loaded.token).toBe('env')
    expect(loaded.lastTab).toBe('to-me')
    expect(JSON.parse(await readFile(configPath(env), 'utf8')).token).toBe('stored')
    if (process.platform !== 'win32') expect((await stat(configPath(env))).mode & 0o777).toBe(0o600)
  })
})

describe('API client', () => {
  test('constructs encoded URLs and bearer requests', async () => {
    let seen: [string, RequestInit] | undefined
    const api = new TextlogApi('https://example.test', 'secret', (async (url: any, init: any) => {
      seen = [String(url), init]
      return Response.json({ data: [], pagination: { next_cursor: null } })
    }) as typeof fetch)
    await api.search('quiet thoughts', 20, 'abc')
    expect(seen?.[0]).toBe('https://example.test/api/v1/search?q=quiet+thoughts&limit=20&cursor=abc')
    expect(new Headers(seen?.[1].headers).get('authorization')).toBe('Bearer secret')
  })
  test('requests authenticated activity tabs with pagination', async () => {
    const seen: string[] = []
    const api = new TextlogApi('https://example.test', 'secret', (async (url: any) => {
      seen.push(String(url))
      return Response.json({ data: [], has_unread: false, pagination: { next_cursor: null } })
    }) as typeof fetch)
    await api.forYou(10, 'first')
    await api.toMe()
    expect(seen).toEqual([
      'https://example.test/api/v1/activities/for-you?limit=10&cursor=first',
      'https://example.test/api/v1/activities/to-me?limit=20',
    ])
  })
  test('requests user relationships and tag followers', async () => {
    const seen: string[] = []
    const api = new TextlogApi('https://example.test', 'secret', (async (url: any) => {
      seen.push(String(url))
      return Response.json({ data: [], pagination: { next_cursor: null } })
    }) as typeof fetch)
    await api.userFollowing('a/b', 10, 'next')
    await api.userFollowingTags('david')
    await api.userFollowers('david')
    await api.userBlocks('david')
    await api.tag('small web')
    await api.tagFollowers('small web')
    expect(seen).toEqual([
      'https://example.test/api/v1/users/a%2Fb/following/users?limit=10&cursor=next',
      'https://example.test/api/v1/users/david/following/tags?limit=20',
      'https://example.test/api/v1/users/david/followers?limit=20',
      'https://example.test/api/v1/users/david/blocks?limit=20',
      'https://example.test/api/v1/tags/small%20web',
      'https://example.test/api/v1/tags/small%20web/followers?limit=20',
    ])
  })
  test('parses structured errors and retry-after', async () => {
    const api = new TextlogApi('https://example.test', undefined,
      (async () =>
        Response.json({ error: { code: 'rate_limited', message: 'Slow down' } }, { status: 429,
          headers: { 'retry-after': '12' } })) as unknown as typeof fetch)
    let error!: ApiError
    try {
      await api.latest()
    }
    catch (caught) {
      error = caught as ApiError
    }
    expect(error.code).toBe('rate_limited')
    expect(error.retryAfter).toBe(12)
  })
  test('parses firehose events split across chunks', async () => {
    const encoder = new TextEncoder()
    const stream = new ReadableStream({ start(controller) {
      controller.enqueue(
        encoder.encode('event: ready\r\ndata: {"status":"connected"}\r\n\r\nevent: post\ndata: {"id":1,'),
      )
      controller.enqueue(
        encoder.encode('"body":"hi","created_at":"2026-01-01T00:00:00Z","author":{"handle":"david"}}\n\n'),
      )
      controller.enqueue(encoder.encode('event: post\ndata: {bad json}\n\n'))
      controller.close()
    } })
    const api = new TextlogApi('https://example.test', undefined,
      (async () => new Response(stream)) as unknown as typeof fetch)
    const items = []
    for await (const item of api.firehose()) items.push(item)
    expect(items).toHaveLength(1)
    expect(items[0].author.handle).toBe('david')
  })
})

describe('domain helpers', () => {
  test('validates Unicode note limits', () => {
    expect(codePointLength('🌱')).toBe(1)
    expect(validatePost('')).toBeTruthy()
    expect(validatePost('x'.repeat(281))).toContain('280')
    expect(validatePost(Array(11).fill('x').join('\n'))).toContain('10 lines')
    expect(validatePost('hello')).toBeNull()
  })
  test('formats dates, redacts tokens, and navigates', () => {
    expect(relativeTime('2026-01-01T00:00:00Z', Date.parse('2026-01-01T00:02:00Z'))).toBe('2m')
    expect(redact('Bearer secret', 'secret')).toBe('Bearer [redacted]')
    const pushed = reducer(initialState, { type: 'push', screen: { kind: 'help' } })
    expect(initialState.stack[0]).toEqual({ kind: 'feed', feed: 'hot' })
    expect(reducer(pushed, { type: 'back' }).stack).toHaveLength(1)
  })
  test('parses CLI flags', () => {
    expect(parseArgs(['--url', 'https://x.test/', '--theme', 'light'])).toEqual({ url: 'https://x.test',
      theme: 'light' })
    expect(() => parseArgs(['--wat'])).toThrow('Unknown')
  })
  test('linkifies markdown, URLs, and domains without touching inline code', () => {
    const tokens = tokenizeRichText(
      'See [small PRs](getsmall.xyz/post/one), [Anthropic Risk August 2026 \\[pdf\\]](www-cdn.anthropic.com/report.pdf), https://textlog.cc and `example.com` with @david.',
    )
    expect(tokens.filter(token => token.kind === 'link')).toEqual([
      { kind: 'link', text: 'small PRs', url: 'https://getsmall.xyz/post/one' },
      { kind: 'link', text: 'Anthropic Risk August 2026 [pdf]', url: 'https://www-cdn.anthropic.com/report.pdf' },
      { kind: 'link', text: 'https://textlog.cc', url: 'https://textlog.cc' },
    ])
    expect(tokens.some(token => token.kind === 'code' && token.text === '`example.com`')).toBeTrue()
    expect(tokens.some(token => token.kind === 'reference' && token.text === '@david')).toBeTrue()
  })
  test('renders emoji modifiers safely without changing adjacent text', () => {
    expect(terminalSafeText('yes 🙌🏻!')).toBe('yes 🙌!')
    expect(terminalSafeText('👍🏽 link.example')).toBe('👍 link.example')
  })
  test('normalizes terminal whitespace without disturbing ASCII art', () => {
    expect(terminalSafeText('A\tB\r\n  /\\\r |  |')).toBe('A   B\n  /\\\n |  |')
    expect(terminalSafeText('123\tX\n1234\tX')).toBe('123 X\n1234    X')
  })
  test('recognizes ASCII-art mode from either supported hashtag', () => {
    const tagged = (body: string, tags: string[]) => ({ body, tags })
    expect(isAsciiArtPost(tagged('`literal` example.com', ['ascii']))).toBeTrue()
    expect(isAsciiArtPost(tagged('art\n#ascii_art', []))).toBeTrue()
    expect(isAsciiArtPost(tagged('art #ASCII', []))).toBeTrue()
    expect(isAsciiArtPost(tagged('ordinary text', ['design']))).toBeFalse()
  })
  test('builds recursive replies into depth-first tree order', () => {
    const post = (id: number, parent_id: number | null): Post => ({ id, top_id: parent_id ? 1 : null, parent_id,
      body: String(id), created_at: '', reply_count: 0, tags: [], mentions: [], url: '', api_url: '',
      author: { handle: 'a', url: '', api_url: '' } })
    const replies = [
      { ...post(2, 1), reply_count: 3, depth: 1 },
      { ...post(3, 1), depth: 1 },
      { ...post(4, 2), reply_count: 2, depth: 2 },
    ] satisfies Reply[]
    expect(buildReplyThread(post(1, null), replies).map(item => [item.post.id, item.depth])).toEqual([[1, 0], [2, 1], [
      4,
      2,
    ], [3, 1]])
    expect(buildReplyThread(post(1, null), replies).map(item => item.moreCount)).toEqual([0, 0, 2, 0])
  })
})
