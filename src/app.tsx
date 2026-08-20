import { Box, measureElement, Text, useApp, useInput, useStdout } from 'ink'
import type { DOMElement } from 'ink'
import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import wrapAnsi from 'wrap-ansi'
import { ApiError, errorMessage, isPost, TextlogApi } from './api'
import { clampSelection, Editor, Footer, Header, isAsciiArtPost, Menu, Message, Note, PartialNote, ProfileHeader,
  RichText, Spinner, terminalSafeText, tokenizeRichText } from './components'
import type { Config } from './config'
import { saveConfig } from './config'
import { useRemote } from './hooks'
import { ScreenInputBoundary, useScreenActive, useScreenInput } from './input'
import { initialState, reducer } from './state'
import { palette } from './theme'
import type { Collection, CurrentUser, Envelope, FeedKind, Post, ReportReason, Screen, TagReference,
  UserReference } from './types'
import { buildReplyThread, openBrowser, relativeTime, validatePost } from './utils'

type Shared = {
  api: TextlogApi
  config: Config
  setConfig(config: Config): Promise<void>
  me?: CurrentUser
  refreshMe(): void
  push(screen: Screen): void
  back(): void
  status(text?: string, error?: boolean): void
  p: ReturnType<typeof palette>
}

export function App({ initialConfig }: { initialConfig: Config }) {
  const [config, setConfigState] = useState(initialConfig)
  const api = useMemo(() => new TextlogApi(config.baseUrl, config.token), [config.baseUrl, config.token])
  const startingTab = initialConfig.token ? initialConfig.lastTab || 'hot' : 'hot'
  const [state, dispatch] = useReducer(reducer, { ...initialState, stack: [{ kind: 'feed', feed: startingTab }] })
  const { exit } = useApp()
  const { stdout } = useStdout()
  const meRemote = useRemote<Envelope<CurrentUser | undefined>>(
    signal => config.token ? api.me(signal) : Promise.resolve({ data: undefined }),
    [api, config.token],
  )
  const me = meRemote.data?.data
  const screen = state.stack.at(-1)!
  const openFeed = (feed: FeedKind) => {
    dispatch({ type: 'replace', screen: { kind: 'feed', feed } })
    if (config.token && config.lastTab !== feed) void updateConfig({ ...config, lastTab: feed })
  }
  const editing = screen.kind === 'compose' || screen.kind === 'login' || screen.kind === 'settings'
    || screen.kind === 'account' || (screen.kind === 'search' && screen.query === undefined)
  useInput((input, key) => {
    if (editing) return
    if (input === 'q' || key.escape || key.leftArrow || input === 'h') {
      state.stack.length > 1
        ? dispatch({ type: 'back' })
        : exit()
    }
    else if (input === '?') dispatch({ type: 'push', screen: { kind: 'help' } })
    else if (input === '/') dispatch({ type: 'push', screen: { kind: 'search' } })
    else if (input === 'w') dispatch({ type: 'push', screen: me ? { kind: 'compose' } : { kind: 'login' } })
    else if (input === '0' && me) dispatch({ type: 'push', screen: { kind: 'profile', handle: me.handle } })
    else if (input === '1') openFeed(config.token ? 'for-you' : 'hot')
    else if (input === '2') openFeed(config.token ? 'to-me' : 'latest')
    else if (input === '3') config.token ? openFeed('hot') : dispatch({ type: 'push', screen: { kind: 'live' } })
    else if (input === '4' && config.token) openFeed('latest')
    else if (input === '5' && config.token) dispatch({ type: 'push', screen: { kind: 'live' } })
    else if (input === 'a') dispatch({ type: 'push', screen: me ? { kind: 'account' } : { kind: 'login' } })
  })
  const updateConfig = async (next: Config) => {
    await saveConfig(next)
    setConfigState(next)
  }
  const shared: Shared = { api, config, setConfig: updateConfig, me, refreshMe: meRemote.reload,
    push: next => dispatch({ type: 'push', screen: next }), back: () => dispatch({ type: 'back' }),
    status: (text, error) => dispatch({ type: 'status', text, error }), p: palette(config.theme) }
  return (
    <Box flexDirection="column" height={stdout?.rows || 24} overflowY="hidden">
      <Header active={screenTitle(screen)} handle={me?.handle} authenticated={!!config.token} p={shared.p} />
      {state.status && <Message {...state.status} p={shared.p} />}
      <Box flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} flexDirection="column" overflowY="hidden">
        {state.stack.map((stackScreen, index) => {
          const active = index === state.stack.length - 1
          return (
            <Box key={index} display={active ? 'flex' : 'none'} flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0}
              flexDirection="column" overflowY="hidden"
            >
              <ScreenInputBoundary active={active}>
                <ScreenView screen={stackScreen} shared={shared} />
              </ScreenInputBoundary>
            </Box>
          )
        })}
      </Box>
      <Footer p={shared.p} text={editing ? 'Enter continue · Esc cancel' : undefined} />
    </Box>
  )
}

function screenTitle(screen: Screen) {
  if (screen.kind === 'feed') return screen.feed
  if (screen.kind === 'post') return `note #${screen.id}`
  if (screen.kind === 'profile') return `@${screen.handle}`
  if (screen.kind === 'tag') return `#${screen.tag}`
  return screen.kind
}

function ScreenView({ screen, shared }: { screen: Screen; shared: Shared }) {
  switch (screen.kind) {
    case 'feed':
      return <FeedScreen key={screen.feed} kind={screen.feed} s={shared} />
    case 'search':
      return <SearchScreen query={screen.query} s={shared} />
    case 'post':
      return <PostScreen id={screen.id} s={shared} />
    case 'profile':
      return <ProfileScreen handle={screen.handle} s={shared} />
    case 'tag':
      return <TagScreen tag={screen.tag} s={shared} />
    case 'live':
      return <LiveScreen s={shared} />
    case 'compose':
      return <ComposeScreen parent={screen.parent} edit={screen.edit} s={shared} />
    case 'login':
      return <LoginScreen s={shared} />
    case 'account':
      return <AccountScreen s={shared} />
    case 'settings':
      return <SettingsScreen s={shared} />
    case 'help':
      return <HelpScreen s={shared} />
  }
}

function QuoteLine(
  { post, p, focusedTarget = -1, arrow = false }: { post: Post; p: Shared['p']; focusedTarget?: number;
    arrow?: boolean },
) {
  return (
    <>
      {arrow && <Text color={p.muted}>↳</Text>}
      <Text color={p.muted} inverse={focusedTarget === 0}>@{post.author.handle}</Text>
      <Text color={p.muted}>:</Text>
      <RichText body={post.body.replace(/\s+/g, ' ')} p={p} muted
        focusedTarget={focusedTarget >= 3 ? focusedTarget - 3 : -1} literal={isAsciiArtPost(post)} />
    </>
  )
}

function PartialMetaLine({ post, s }: { post: Post; s: Shared }) {
  const replies = `${post.reply_count} ${post.reply_count === 1 ? 'reply' : 'replies'}`
  return (
    <Text color={s.p.accentDark} wrap="truncate">
      @{post.author.handle}  {relativeTime(post.created_at)} · {replies}
    </Text>
  )
}

function PartialQuotedCard({ owner, quote, height, ownerBodyLines, quoteBodyLines, s }: {
  owner: Post
  quote: Post
  height: number
  ownerBodyLines: string[]
  quoteBodyLines: string[]
  s: Shared
}) {
  if (height <= 1) return <Box height={1} flexShrink={0} borderStyle="round" borderTop={false} borderColor={s.p.bg} />
  const contentRows = height - 1 // the outer card's bottom border occupies one row
  const quoteRows = 1 + quoteBodyLines.length
  const visibleQuoteRows = Math.min(contentRows, quoteRows)
  const visibleOwnerRows = contentRows - visibleQuoteRows
  const showOwnerMeta = visibleOwnerRows > ownerBodyLines.length
  const ownerBodyCapacity = visibleOwnerRows - (showOwnerMeta ? 1 : 0)
  const visibleOwnerBody = ownerBodyCapacity > 0 ? ownerBodyLines.slice(-ownerBodyCapacity) : []
  const showQuoteMeta = visibleQuoteRows > quoteBodyLines.length
  const quoteBodyCapacity = visibleQuoteRows - (showQuoteMeta ? 1 : 0)
  const visibleQuoteBody = quoteBodyCapacity > 0 ? quoteBodyLines.slice(-quoteBodyCapacity) : []
  return (
    <Box height={height} flexShrink={0} flexDirection="column" paddingX={1} borderStyle="round" borderTop={false}
      borderColor={s.p.bg}
    >
      {showOwnerMeta && <PartialMetaLine post={owner} s={s} />}
      {visibleOwnerBody.map((line, index) => (
        <RichText key={`owner-${index}`} body={line || ' '} p={s.p} literal={isAsciiArtPost(owner)} />
      ))}
      <Box height={visibleQuoteRows} paddingLeft={2} flexShrink={0}>
        <Box height={visibleQuoteRows} flexGrow={1} flexDirection="column" backgroundColor={s.p.quoteBg}>
          {showQuoteMeta && <PartialMetaLine post={quote} s={s} />}
          {visibleQuoteBody.map((line, index) => (
            <RichText key={`quote-${index}`} body={line || ' '} p={s.p} muted color={s.p.quoteText}
              literal={isAsciiArtPost(quote)} />
          ))}
        </Box>
      </Box>
    </Box>
  )
}

function PostList({
  posts,
  selected,
  s,
  empty = 'No notes here.',
  focusedTarget = -1,
  depths,
  moreCounts,
  quotes,
  tops,
  parents,
  metaContexts,
  compact,
}: { posts: Post[]; selected: number; s: Shared; empty?: string; focusedTarget?: number; depths?: number[];
  moreCounts?: number[]; quotes?: boolean[]; tops?: boolean[]; parents?: (Post | null | undefined)[];
  metaContexts?: (string | undefined)[]; compact?: (boolean | undefined)[] })
{
  const screenActive = useScreenActive()
  const viewportRef = useRef<DOMElement | null>(null)
  const pageRef = useRef<{ edge: 'top' | 'bottom'; index: number }>({ edge: 'top', index: 0 })
  const previousSelectedRef = useRef(selected)
  const [viewport, setViewport] = useState({ width: 80, height: 12, hasMeasured: false })
  useEffect(() => {
    if (!screenActive || !viewportRef.current) return
    const { width, height } = measureElement(viewportRef.current)
    setViewport(current =>
      current.hasMeasured && current.width === width && current.height === height
        ? current
        : { width, height, hasMeasured: true }
    )
  })
  const availableRows = Math.max(1, viewport.hasMeasured ? viewport.height : 12)
  const replyIndent = 2
  const postDepth = (index: number) => Math.max(0, depths?.[index] || 0)
  const contentWidth = (index: number) =>
    Math.max(1, (viewport.hasMeasured ? viewport.width : 80) - 4 - postDepth(index) * replyIndent)
  const wrappedBodyLines = (post: Post, width: number) => {
    const literal = isAsciiArtPost(post)
    const safeBody = terminalSafeText(post.body)
    const body = literal ? safeBody : tokenizeRichText(safeBody).map(token => token.text).join('')
    // Ordinary text follows HTML-like wrapping: the separator at a soft wrap
    // belongs to neither line. Literal ASCII art keeps all of its whitespace.
    return wrapAnsi(body || ' ', Math.max(1, width), { trim: !literal, hard: true }).split('\n')
  }
  const quoteRows = (index: number) => {
    const quote = quotes?.[index + 1] ? posts[index + 1] : undefined
    if (!quote) return 0
    // One metadata row plus the wrapped quote body.
    return 1 + wrappedBodyLines(quote, contentWidth(index) - 2).length
  }
  const noteHeight = (index: number) => {
    if (quotes?.[index] && index > 0) return 0
    if (moreCounts?.[index] || quotes?.[index] || tops?.[index]) return 1
    const post = posts[index]
    if (!post) return 0
    if (compact?.[index]) return 3
    // Border (2), one compact username/meta row (1), and wrapped body rows.
    return wrappedBodyLines(post, contentWidth(index)).length + 3
      + quoteRows(index) + (parents?.[index] ? 1 : 0)
  }
  const endFrom = (from: number) => {
    let used = 0
    let end = from
    while (end < posts.length) {
      const height = noteHeight(end)
      if (end > from && used + height > availableRows) break
      used += height
      end++
    }
    return end
  }
  if (!posts.length) {
    return (
      <Box padding={1}>
        <Text color={s.p.muted}>{empty}</Text>
      </Box>
    )
  }
  const boundsFor = (edge: 'top' | 'bottom', index: number) => {
    // A quoted parent is a selectable entry, but visually belongs to the post
    // immediately before it. Anchor the whole pair so pagination never renders
    // the quote (or its post) as a detached partial row.
    const anchor = quotes?.[index] && index > 0 ? index - 1 : index
    if (edge === 'top') return { renderStart: anchor, end: endFrom(anchor) }
    const end = index + 1
    let renderStart = anchor
    let used = Math.min(noteHeight(anchor), availableRows)
    while (renderStart > 0) {
      const previous = renderStart - 1
      const previousAnchor = quotes?.[previous] && previous > 0 ? previous - 1 : previous
      const previousHeight = Math.min(noteHeight(previousAnchor), availableRows)
      if (used + previousHeight > availableRows) break
      used += previousHeight
      renderStart = previousAnchor
    }
    return { renderStart, end }
  }

  // Keep the current viewport until navigation reaches one of its edges. This
  // prevents upward movement from immediately rebuilding a bottom-aligned page.
  let page = pageRef.current
  let { renderStart, end } = boundsFor(page.edge, Math.min(page.index, posts.length - 1))
  const movingDown = selected > previousSelectedRef.current
  const movingUp = selected < previousSelectedRef.current
  if (movingDown && selected >= end) {
    page = { edge: 'bottom', index: selected }
    ;({ renderStart, end } = boundsFor(page.edge, page.index))
  }
  else if (movingUp && selected < renderStart) {
    page = { edge: 'top', index: selected }
    ;({ renderStart, end } = boundsFor(page.edge, page.index))
  }
  pageRef.current = page
  previousSelectedRef.current = selected
  const bottomAnchored = page.edge === 'bottom'
  const visiblePosts = posts.slice(renderStart, end)
  const wholeRows = bottomAnchored
    ? Array.from({ length: end - renderStart },
      (_, offset) => Math.min(noteHeight(renderStart + offset), availableRows)).reduce((a, b) => a + b, 0)
    : 0
  const partialHeight = bottomAnchored ? Math.max(0, availableRows - wholeRows) : 0
  const partialPost = bottomAnchored ? posts[renderStart - 1] : undefined
  const partialLines = partialPost
    ? wrappedBodyLines(partialPost, contentWidth(renderStart - 1))
    : []
  const partialOwnerIndex = quotes?.[renderStart - 1] ? renderStart - 2 : -1
  const partialOwner = partialOwnerIndex >= 0 ? posts[partialOwnerIndex] : undefined
  const partialOwnerLines = partialOwner
    ? wrappedBodyLines(partialOwner, contentWidth(partialOwnerIndex))
    : []
  const visibleRows = Array.from({ length: end - renderStart },
    (_, offset) => Math.min(noteHeight(renderStart + offset), availableRows))
    .reduce((a, b) => a + b, 0)
  const bottomPartialHeight = bottomAnchored ? 0 : Math.max(0, availableRows - visibleRows)
  const bottomPartialPost = bottomPartialHeight > 0 ? posts[end] : undefined
  const bottomPartialLines = bottomPartialPost
    ? wrappedBodyLines(bottomPartialPost, contentWidth(end))
    : []
  const withReplyGuide = (content: React.ReactNode, index: number, height: number) =>
    postDepth(index) > 0
      ? (
        <Box height={height} flexShrink={0} flexDirection="row">
          {Array.from({ length: postDepth(index) },
            (_, level) => (
              <Box key={level} width={replyIndent} height={height} flexShrink={0} borderStyle="single" borderTop={false}
                borderRight={false} borderBottom={false} borderColor={s.p.soft} />
            ))}
          <Box flexGrow={1} flexDirection="column">{content}</Box>
        </Box>
      )
      : content
  return (
    <Box ref={viewportRef} flexGrow={1} flexShrink={1} flexBasis={0} minHeight={0} overflowY="hidden"
      flexDirection="column" justifyContent={bottomAnchored ? 'flex-end' : 'flex-start'}
    >
      {partialPost && partialHeight > 0 && (quotes?.[renderStart - 1] && partialOwner
        ? withReplyGuide(
          <PartialQuotedCard owner={partialOwner} quote={partialPost} height={partialHeight}
            ownerBodyLines={partialOwnerLines} quoteBodyLines={partialLines} s={s} />,
          renderStart - 2,
          partialHeight,
        )
        : withReplyGuide(
          <PartialNote edge="top" post={partialPost} height={partialHeight} bodyLines={partialLines} p={s.p} />,
          renderStart - 1,
          partialHeight,
        ))}
      {visiblePosts.map((post, offset) => {
        const index = renderStart + offset
        if (quotes?.[index] && index > 0) return null
        const height = Math.min(noteHeight(index), availableRows)
        if (quotes?.[index + 1]) {
          const quote = posts[index + 1]
          const quoteSelected = index + 1 === selected
          const quoteHeight = quoteRows(index)
          return (
            <Box key={`post-quote-${post.id}-${quote.id}`} height={height} flexShrink={0} flexDirection="column"
              paddingX={1} borderStyle="single" borderColor={index === selected || quoteSelected ? s.p.accent : s.p.bg}
            >
              <Note height={Math.max(1, height - quoteHeight - 2)} post={post} selected={false}
                focusedTarget={index === selected ? focusedTarget : -1} p={s.p} bordered={false}
                bodyLines={wrappedBodyLines(post, contentWidth(index))} metaContext={metaContexts?.[index]} />
              <Box width="100%" paddingLeft={2} height={quoteHeight}>
                <Box flexGrow={1} height={quoteHeight} backgroundColor={quoteSelected ? s.p.soft : s.p.quoteBg}>
                  <Note height={quoteHeight} post={quote} selected={quoteSelected}
                    focusedTarget={quoteSelected ? focusedTarget : -1} p={s.p} bordered={false} muted
                    bodyColor={s.p.quoteText} bodyLines={wrappedBodyLines(quote, contentWidth(index) - 2)} />
                </Box>
              </Box>
            </Box>
          )
        }
        const content = tops?.[index]
          ? (
            <Box height={1} paddingX={1}>
              <Text color={index === selected ? s.p.accentDark : s.p.muted} inverse={index === selected}>↑ top</Text>
            </Box>
          )
          : quotes?.[index]
          ? (
            <Box height={1} paddingX={1} overflowX="hidden">
              <QuoteLine post={post} p={s.p} focusedTarget={index === selected ? focusedTarget : -1} arrow />
            </Box>
          )
          : moreCounts?.[index]
          ? (
            <Box height={1} paddingX={1}>
              <Text color={index === selected ? s.p.accentDark : s.p.muted} inverse={index === selected}>
                more ({moreCounts[index]} {moreCounts[index] === 1 ? 'reply' : 'replies'})
              </Text>
            </Box>
          )
          : (
            <Note height={height} post={post} parent={parents?.[index]} selected={index === selected}
              focusedTarget={index === selected ? focusedTarget : -1} p={s.p} attachBottom={quotes?.[index + 1]}
              bodyLines={wrappedBodyLines(post, contentWidth(index))} metaContext={metaContexts?.[index]}
              hideBody={compact?.[index]} />
          )
        return (
          <React.Fragment key={tops?.[index]
            ? `top-${post.top_id}`
            : quotes?.[index]
            ? `quote-${post.id}-${index}`
            : moreCounts?.[index]
            ? `more-${post.id}`
            : post.id}
          >
            {withReplyGuide(content, index, height)}
          </React.Fragment>
        )
      })}
      {bottomPartialPost && (tops?.[end]
        ? withReplyGuide(<Box height={1} paddingX={1}>
          <Text color={s.p.muted}>↑ top</Text>
        </Box>, end, 1)
        : quotes?.[end]
        ? withReplyGuide(<Box height={1} paddingX={1} overflowX="hidden">
          <QuoteLine post={bottomPartialPost} p={s.p} arrow />
        </Box>, end, 1)
        : moreCounts?.[end]
        ? withReplyGuide(<Box height={1} paddingX={1}>
          <Text color={s.p.muted}>more ({moreCounts[end]} {moreCounts[end] === 1 ? 'reply' : 'replies'})</Text>
        </Box>, end, 1)
        : withReplyGuide(
          <PartialNote edge="bottom" post={bottomPartialPost} height={bottomPartialHeight}
            bodyLines={bottomPartialLines} p={s.p} metaContext={metaContexts?.[end]} />,
          end,
          bottomPartialHeight,
        ))}
    </Box>
  )
}

function useListKeys(posts: Post[], selected: number, setSelected: React.Dispatch<React.SetStateAction<number>>,
  s: Shared, nextPage?: () => void, reload?: () => void, onOpen?: (post: Post) => void, previousPage?: () => void,
  inert?: (index: number) => boolean, enabled = true, onUpFromFirst?: () => void)
{
  useScreenInput((input, key) => {
    if (!enabled) return
    if (key.downArrow || input === 'j') setSelected(current => clampSelection(current + 1, posts.length))
    if (key.upArrow || input === 'k') {
      selected === 0 && onUpFromFirst
        ? onUpFromFirst()
        : setSelected(current => clampSelection(current - 1, posts.length))
    }
    if (input === 'g') setSelected(0)
    if (input === 'G') setSelected(Math.max(0, posts.length - 1))
    if (key.return || key.rightArrow || input === 'l') {
      posts[selected] && (onOpen ? onOpen(posts[selected]) : s.push({ kind: 'post', id: posts[selected].id }))
    }
    if (input === 'u' && !inert?.(selected)) {
      posts[selected] && s.push({ kind: 'profile', handle: posts[selected].author.handle })
    }
    if (input === 'r' && !inert?.(selected)) {
      posts[selected] && s.push(s.me ? { kind: 'compose', parent: posts[selected] } : { kind: 'login' })
    }
    if (input === 'o' && !inert?.(selected)) posts[selected] && void openBrowser(posts[selected].url)
    if (input === 't' && !inert?.(selected) && posts[selected]?.tags[0]) {
      s.push({ kind: 'tag', tag: posts[selected].tags[0] })
    }
    if (input === 'n') nextPage?.()
    if (input === 'p') previousPage?.()
    if (input === 'R') reload?.()
  })
}

function targetsForPost(post?: Post) {
  if (!post) return []
  return [
    { kind: 'handle' as const, text: `@${post.author.handle}` },
    { kind: 'thread' as const, text: 'thread' },
    { kind: 'reply' as const, text: 'reply' },
    ...(isAsciiArtPost(post)
      ? []
      : tokenizeRichText(post.body).filter(token => token.kind === 'link' || token.kind === 'reference')),
  ]
}

function usePostNavigation(posts: Post[], selected: number, setSelected: React.Dispatch<React.SetStateAction<number>>,
  s: Shared, nextPage?: () => void, reload?: () => void, previousPage?: () => void,
  moreParents?: (number | undefined)[], enabled = true, onUpFromFirst?: () => void)
{
  const [target, setTarget] = useState(-1)
  const focused = posts[selected]
  const profileOnly = !!focused && focused.id < 0
  const targets = moreParents?.[selected] ? [] : profileOnly ? targetsForPost(focused).slice(0, 1) : targetsForPost(focused)
  const activate = () => {
    if (moreParents?.[selected]) return s.push({ kind: 'post', id: moreParents[selected]! })
    if (profileOnly && focused) return s.push({ kind: 'profile', handle: focused.author.handle })
    const item = targets[target]
    if (!focused || !item) return focused && s.push({ kind: 'post', id: focused.id })
    if (item.kind === 'handle') s.push({ kind: 'profile', handle: focused.author.handle })
    else if (item.kind === 'thread') s.push({ kind: 'post', id: focused.id })
    else if (item.kind === 'reply') s.push(s.me ? { kind: 'compose', parent: focused } : { kind: 'login' })
    else if (item.kind === 'link' && item.url) void openBrowser(item.url)
    else if (item.text.startsWith('#')) s.push({ kind: 'tag', tag: item.text.slice(1) })
    else if (item.text.startsWith('@')) s.push({ kind: 'profile', handle: item.text.slice(1) })
  }
  useListKeys(posts, selected, value => {
    setSelected(current => typeof value === 'function' ? value(current) : value)
    setTarget(-1)
  }, s, nextPage, reload, activate, previousPage,
  index => Boolean(moreParents?.[index]) || (posts[index]?.id || 0) < 0, enabled, onUpFromFirst)
  useScreenInput((_input, key) => {
    if (!enabled || !key.tab || !targets.length) return
    setTarget(current =>
      key.shift
        ? (current <= 0 ? targets.length - 1 : current - 1)
        : (current + 1) % targets.length
    )
  })
  return target
}

function Pagination(
  { page, previous, next, loading, s }: { page: number; previous: boolean; next: boolean; loading: boolean; s: Shared },
) {
  return (
    <Box paddingX={1}>
      <Text color={s.p.muted}>
        {previous ? 'p previous · ' : ''}page {page + 1}
        {loading ? ' · loading…' : next ? ' · n next' : ''}
      </Text>
    </Box>
  )
}

function FeedScreen({ kind, s }: { kind: FeedKind; s: Shared }) {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState(0)
  const cursor = cursors[page]
  const remote = useRemote<Collection<{ post: Post; metaContext?: string; compact?: boolean }>>(async signal => {
    if (kind === 'latest' || kind === 'hot') {
      const feed = kind === 'latest'
        ? await s.api.latest(20, cursor, signal)
        : await s.api.hot(20, cursor, signal)
      return { ...feed, data: feed.data.map(post => ({ post })) }
    }
    const activities = kind === 'for-you'
      ? await s.api.forYou(20, cursor, signal)
      : await s.api.toMe(20, cursor, signal)
    const data = activities.data.flatMap((activity, index) => {
      if (isPost(activity.payload)) {
        const metaContext = activity.type === 'reply'
          ? 'replied to you'
          : activity.type === 'mention'
          ? 'mentioned you'
          : undefined
        return [{ post: activity.payload, metaContext }]
      }
      const payload = activity.payload as { actor?: { handle?: string; url?: string; api_url?: string };
        target?: { handle?: string; tag?: string } }
      const actor = payload.actor
      if (!actor?.handle) return []
      const addressedToViewer = activity.type === 'user_follow'
        && payload.target?.handle?.toLowerCase() === s.me?.handle.toLowerCase()
      const metaContext = addressedToViewer
        ? 'followed you'
        : activity.type === 'user_follow' && payload.target?.handle
        ? `followed @${payload.target.handle}`
        : activity.type === 'tag_follow' && payload.target?.tag
        ? `followed #${payload.target.tag}`
        : activity.type === 'signup'
        ? 'signed up'
        : undefined
      if (!metaContext) return []
      const post: Post = { id: -(page * 1000 + index + 1), top_id: null, parent_id: null, body: '',
        created_at: activity.created_at, reply_count: 0, tags: [], mentions: [], url: actor.url || '',
        api_url: actor.api_url || '', author: { handle: actor.handle, url: actor.url || '', api_url: actor.api_url || '' } }
      return [{ post, metaContext, compact: true }]
    })
    return { data, pagination: activities.pagination }
  }, [s.api, kind, cursor])
  const entries = (remote.data?.data || []).flatMap(item => [
    { post: item.post, depth: 0, quote: false, parentId: undefined as number | undefined,
      metaContext: item.metaContext, compact: item.compact },
    ...(item.post.parent ? [{ post: item.post.parent, depth: 1, quote: true, parentId: undefined,
      metaContext: undefined, compact: false }] : []),
  ])
  const posts = entries.map(entry => entry.post)
  const next = () => {
    const nextCursor = remote.data?.pagination.next_cursor
    if (!nextCursor || remote.loading) return
    setCursors(current => [...current.slice(0, page + 1), nextCursor])
    setPage(current => current + 1)
    setSelected(0)
  }
  const previous = () => {
    if (page > 0 && !remote.loading) {
      setPage(current => current - 1)
      setSelected(0)
    }
  }
  const target = usePostNavigation(posts, selected, setSelected, s, next, remote.reload, previous,
    entries.map(entry => entry.parentId))
  return (
    <>
      {remote.loading && !posts.length
        ? <Spinner p={s.p} />
        : remote.error
        ? <Message text={remote.error} error p={s.p} />
        : (
          <PostList posts={posts} depths={entries.map(entry => entry.depth)} quotes={entries.map(entry => entry.quote)}
            selected={selected} focusedTarget={target} s={s} metaContexts={entries.map(entry => entry.metaContext)}
            compact={entries.map(entry => entry.compact)} />
        )}
      <Pagination page={page} previous={page > 0} next={!!remote.data?.pagination.next_cursor} loading={remote.loading}
        s={s} />
    </>
  )
}

function SearchScreen({ query: initial, s }: { query?: string; s: Shared }) {
  const [query, setQuery] = useState(initial || '')
  const [submitted, setSubmitted] = useState(initial)
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined])
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState(0)
  const cursor = cursors[page]
  const remote = useRemote(
    signal => submitted ? s.api.search(submitted, 20, cursor, signal) : Promise.resolve(undefined),
    [s.api, submitted, cursor],
  )
  const posts = remote.data?.data || []
  const next = () => {
    const nextCursor = remote.data?.pagination.next_cursor
    if (!nextCursor || remote.loading) return
    setCursors(current => [...current.slice(0, page + 1), nextCursor])
    setPage(current => current + 1)
    setSelected(0)
  }
  const previous = () => {
    if (page > 0 && !remote.loading) {
      setPage(current => current - 1)
      setSelected(0)
    }
  }
  const target = usePostNavigation(posts, selected, setSelected, s, next, remote.reload, previous)
  useScreenInput((input, key) => {
    if (submitted && (input === 'q' || input === 'h' || key.escape || key.leftArrow)) s.back()
  })
  if (!submitted) {
    return (
      <Editor label="search public notes" value={query} onChange={setQuery} onCancel={s.back} onSubmit={() =>
        query.trim() ? setSubmitted(query.trim()) : undefined} p={s.p} />
    )
  }
  return (
    <>
      <Box paddingX={1}>
        <Text color={s.p.muted}>results for “{submitted}”</Text>
      </Box>
      {remote.loading && !posts.length
        ? <Spinner p={s.p} />
        : remote.error
        ? <Message text={remote.error} error p={s.p} />
        : <PostList posts={posts} selected={selected} focusedTarget={target} s={s} empty="No matching notes." />}
      <Pagination page={page} previous={page > 0} next={!!remote.data?.pagination.next_cursor} loading={remote.loading}
        s={s} />
    </>
  )
}

function PostScreen({ id, s }: { id: number; s: Shared }) {
  const remote = useRemote(async signal => {
    const post = (await s.api.post(id, signal)).data
    const [replies, parent] = await Promise.all([
      s.api.replies(id, 5, 100, undefined, signal),
      post.parent_id
        ? s.api.post(post.parent_id, signal).then(result => result.data).catch(() => undefined)
        : undefined,
    ])
    return { post, replies: replies.data, parent }
  }, [s.api, id])
  const [selected, setSelected] = useState(0)
  const initializedSelection = useRef(false)
  const [menu, setMenu] = useState(false)
  const [menuSelected, setMenuSelected] = useState(0)
  const thread = remote.data ? buildReplyThread(remote.data.post, remote.data.replies) : []
  const entries = thread.flatMap(item => [
    { post: item.post, depth: item.depth, moreCount: 0, quote: false, top: false,
      moreParent: undefined as number | undefined },
    ...(item.moreCount
      ? [{ post: item.post, depth: item.depth + 1, moreCount: item.moreCount, quote: false, top: false,
        moreParent: item.post.id }]
      : []),
  ])
  if (remote.data?.parent) {
    entries.splice(1, 0, { post: remote.data.parent, depth: 1, moreCount: 0, quote: true, top: false,
      moreParent: undefined })
  }
  if (remote.data?.post.top_id) {
    entries.unshift({ post: remote.data.post, depth: 0, moreCount: 0, quote: false, top: true,
      moreParent: remote.data.post.top_id })
  }
  useEffect(() => {
    if (!remote.data || initializedSelection.current) return
    initializedSelection.current = true
    setSelected(remote.data.post.top_id ? 1 : 0)
  }, [remote.data])
  const posts = entries.map(item => item.post)
  const focused = entries[selected]?.moreParent ? undefined : posts[selected]
  const target = usePostNavigation(posts, selected, setSelected, s, undefined, remote.reload, undefined,
    entries.map(item => item.moreParent))
  useScreenInput(input => {
    if (input === 'T' && remote.data?.post.top_id) s.push({ kind: 'post', id: remote.data.post.top_id })
    if (input === 'P' && remote.data?.post.parent_id) s.push({ kind: 'post', id: remote.data.post.parent_id })
    if (!focused || menu) return
    if (input === 'e' && s.me?.handle.toLowerCase() === focused.author.handle) {
      s.push({ kind: 'compose', edit: focused })
    }
    if (input === 'd' && s.me?.handle.toLowerCase() === focused.author.handle) setMenu(true)
    if (input === 'f' && s.me) {
      void act(() => s.api.follow(focused.author.handle, true), s, `Following @${focused.author.handle}`)
    }
    if (input === 'F' && s.me) {
      void act(() => s.api.follow(focused.author.handle, false), s, `Unfollowed @${focused.author.handle}`)
    }
    if (input === 'b' && s.me) {
      void act(() => s.api.block(focused.author.handle, true), s, `Blocked @${focused.author.handle}`)
    }
    if (input === 'B' && s.me) {
      void act(() => s.api.block(focused.author.handle, false), s, `Unblocked @${focused.author.handle}`)
    }
    if (input === '!') setMenu(true)
  })
  if (remote.loading) return <Spinner p={s.p} />
  if (remote.error) return <Message text={remote.error} error p={s.p} />
  if (menu && focused) {
    const own = s.me?.handle.toLowerCase() === focused.author.handle
    const items = own
      ? ['delete note', 'cancel']
      : ['report harassment', 'report spam', 'report impersonation', 'report other', 'cancel']
    return (
      <Menu title={`Actions for note #${focused.id}`} items={items} selected={menuSelected} onChange={setMenuSelected}
        onCancel={() => setMenu(false)} p={s.p} onSelect={index => {
        if (own && index === 0) {
          void act(() => s.api.deletePost(focused.id), s, 'Note deleted').then(ok => {
            if (ok) s.back()
          })
        }
        else if (!own && index < 4) {
          void act(
            () => s.api.report(focused.id, ['harassment', 'spam', 'impersonation', 'other'][index] as ReportReason),
            s,
            'Report submitted',
          ).then(() => setMenu(false))
        }
        else setMenu(false)
      }} />
    )
  }
  return (
    <>
      <PostList posts={posts} depths={entries.map(item => item.depth)} moreCounts={entries.map(item => item.moreCount)}
        quotes={entries.map(item => item.quote)} tops={entries.map(item => item.top)} selected={selected}
        focusedTarget={target} s={s} />
      <Box paddingX={1}>
        <Text color={s.p.muted}>
          T top · P parent · Tab target · Enter open · r reply · u profile · f/F follow · b/B block · ! report · e edit
          · d delete
        </Text>
      </Box>
    </>
  )
}

function ProfileScreen({ handle, s }: { handle: string; s: Shared }) {
  const ownProfile = s.me?.handle.toLowerCase() === handle.toLowerCase()
  const remote = useRemote(async signal => {
    const [profile, notes, replies, following, tags, followers, blocks] = await Promise.all([
      s.api.profile(handle, signal),
      s.api.userNotes(handle, 100, undefined, signal),
      s.api.userReplies(handle, 100, undefined, signal),
      s.api.userFollowing(handle, 100, undefined, signal),
      s.api.userFollowingTags(handle, 100, undefined, signal),
      s.api.userFollowers(handle, 100, undefined, signal),
      ownProfile ? s.api.userBlocks(handle, 100, undefined, signal) : Promise.resolve(undefined),
    ])
    return { profile: profile.data, notes: notes.data, replies: replies.data, following: following.data,
      tags: tags.data, followers: followers.data, blocks: blocks?.data || [] }
  }, [s.api, handle, ownProfile])
  const [activeTab, setActiveTab] = useState(0)
  const [focusedTab, setFocusedTab] = useState<number>()
  const [selected, setSelected] = useState(0)
  const tabs = remote.data
    ? [
      `${remote.data.profile.post_count} ${remote.data.profile.post_count === 1 ? 'note' : 'notes'}`,
      `${remote.data.profile.replies_count} ${remote.data.profile.replies_count === 1 ? 'reply' : 'replies'}`,
      `${remote.data.profile.following_user_count} following ${
        remote.data.profile.following_user_count === 1 ? 'user' : 'users'
      }`,
      `${remote.data.profile.following_tag_count} following ${
        remote.data.profile.following_tag_count === 1 ? 'tag' : 'tags'
      }`,
      `${remote.data.profile.follower_count} ${remote.data.profile.follower_count === 1 ? 'follower' : 'followers'}`,
      ...(ownProfile ? [`${remote.data.profile.blocked_user_count || 0} blocked`] : []),
    ]
    : []
  const entries = activeTab === 0
    ? (remote.data?.notes || []).map(post => ({ post, depth: 0, quote: false,
      parentId: undefined as number | undefined })
    )
    : activeTab === 1
    ? withParentQuotes(remote.data?.replies || [])
    : []
  const posts = entries.map(entry => entry.post)
  const postTab = activeTab < 2
  const target = usePostNavigation(posts, selected, setSelected, s, undefined, remote.reload, undefined,
    entries.map(entry => entry.parentId), focusedTab === undefined && postTab, () => setFocusedTab(activeTab))
  useScreenInput((input, key) => {
    if (!remote.data) return
    if (focusedTab !== undefined) {
      if (key.upArrow || input === 'k') setFocusedTab(current => Math.max(0, (current ?? 0) - 1))
      if (key.downArrow || input === 'j') {
        setFocusedTab(current => current === tabs.length - 1 ? undefined : (current ?? 0) + 1)
      }
      if (key.return) {
        setActiveTab(focusedTab)
        setSelected(0)
        setFocusedTab(undefined)
      }
      return
    }
    if (input === 'f' && s.me) void act(() => s.api.follow(handle, true), s, `Following @${handle}`)
    if (input === 'F' && s.me) void act(() => s.api.follow(handle, false), s, `Unfollowed @${handle}`)
    if (input === 'b' && s.me) void act(() => s.api.block(handle, true), s, `Blocked @${handle}`)
    if (input === 'B' && s.me) void act(() => s.api.block(handle, false), s, `Unblocked @${handle}`)
    if (input === 'o') void openBrowser(remote.data.profile.url)
  })
  if (remote.loading) return <Spinner p={s.p} />
  if (remote.error || !remote.data) return <Message text={remote.error || 'Profile not found'} error p={s.p} />
  const profile = remote.data.profile
  const references: (UserReference | TagReference)[] = activeTab === 2
    ? remote.data.following
    : activeTab === 3
    ? remote.data.tags
    : activeTab === 4
    ? remote.data.followers
    : activeTab === 5
    ? remote.data.blocks
    : []
  return (
    <>
      <ProfileHeader profile={profile} tabs={tabs} p={s.p} activeTab={activeTab} focusedTab={focusedTab} />
      {postTab
        ? (
          <PostList posts={posts} depths={entries.map(entry => entry.depth)} quotes={entries.map(entry => entry.quote)}
            selected={selected} focusedTarget={target} s={s} />
        )
        : (
          <ReferenceList items={references} selected={selected} setSelected={setSelected} s={s}
            enabled={focusedTab === undefined} onUpFromFirst={() => setFocusedTab(activeTab)} />
        )}
    </>
  )
}

function TagScreen({ tag, s }: { tag: string; s: Shared }) {
  const remote = useRemote(async signal => {
    const [details, notes, followers] = await Promise.all([s.api.tag(tag, signal),
      s.api.tagPosts(tag, 100, undefined, signal), s.api.tagFollowers(tag, 100, undefined, signal)])
    return { details: details.data, notes: notes.data, followers: followers.data }
  }, [s.api, tag])
  const [activeTab, setActiveTab] = useState(0)
  const [focusedTab, setFocusedTab] = useState<number>()
  const [selected, setSelected] = useState(0)
  const notes = remote.data?.notes || []
  const target = usePostNavigation(notes, selected, setSelected, s, undefined, remote.reload, undefined, undefined,
    focusedTab === undefined && activeTab === 0, () => setFocusedTab(activeTab))
  useScreenInput((input, key) => {
    if (focusedTab === undefined) return
    if (key.upArrow || input === 'k') setFocusedTab(0)
    if (key.downArrow || input === 'j') setFocusedTab(current => current === 1 ? undefined : 1)
    if (key.return) {
      setActiveTab(focusedTab)
      setSelected(0)
      setFocusedTab(undefined)
    }
  })
  if (remote.loading) return <Spinner p={s.p} />
  if (remote.error || !remote.data) return <Message text={remote.error || 'Tag not found'} error p={s.p} />
  const details = remote.data.details
  return (
    <>
      <TabHeader title={`#${details.tag}`} tabs={[
        `${details.post_count} ${details.post_count === 1 ? 'note' : 'notes'}`,
        `${details.follower_count} ${details.follower_count === 1 ? 'follower' : 'followers'}`,
      ]} activeTab={activeTab} focusedTab={focusedTab} s={s} />
      {activeTab === 0
        ? <PostList posts={notes} selected={selected} focusedTarget={target} s={s} />
        : (
          <ReferenceList items={remote.data.followers} selected={selected} setSelected={setSelected} s={s}
            enabled={focusedTab === undefined} onUpFromFirst={() => setFocusedTab(activeTab)} />
        )}
    </>
  )
}

function TabHeader(
  { title, tabs, activeTab, focusedTab, s }: { title: string; tabs: string[]; activeTab: number; focusedTab?: number;
    s: Shared },
) {
  return (
    <Box flexDirection="column" paddingX={1} paddingY={1} borderStyle="single" borderTop={false} borderLeft={false}
      borderRight={false} borderColor={s.p.soft}
    >
      <Text bold color={s.p.accent}>{title}</Text>
      <Box marginTop={1} gap={2}>
        {tabs.map((tab, index) => (
          <Text key={tab} bold color={activeTab === index ? s.p.accentDark : s.p.muted} inverse={focusedTab === index}>
            {tab}
          </Text>
        ))}
      </Box>
    </Box>
  )
}

function ReferenceList(
  { items, selected, setSelected, s, enabled, onUpFromFirst }: { items: (UserReference | TagReference)[];
    selected: number; setSelected: React.Dispatch<React.SetStateAction<number>>; s: Shared; enabled: boolean;
    onUpFromFirst(): void },
) {
  useScreenInput((input, key) => {
    if (!enabled) return
    if (key.downArrow || input === 'j') setSelected(current => clampSelection(current + 1, items.length))
    if (key.upArrow || input === 'k') {
      selected === 0
        ? onUpFromFirst()
        : setSelected(current => clampSelection(current - 1, items.length))
    }
    if (input === 'g') setSelected(0)
    if (input === 'G') setSelected(Math.max(0, items.length - 1))
    const item = items[selected]
    if ((key.return || key.rightArrow || input === 'l') && item) {
      'handle' in item
        ? s.push({ kind: 'profile', handle: item.handle })
        : s.push({ kind: 'tag', tag: item.tag })
    }
    if (input === 'o' && item) void openBrowser(item.url)
  })
  if (!items.length) {
    return (
      <Box padding={1}>
        <Text color={s.p.muted}>Nothing here yet.</Text>
      </Box>
    )
  }
  const start = Math.max(0, Math.min(selected - 5, items.length - 12))
  return (
    <Box flexDirection="column" paddingX={1} overflowY="hidden">
      {items.slice(start, start + 12).map((item, offset) => {
        const index = start + offset
        const label = 'handle' in item ? `@${item.handle}` : `#${item.tag}`
        const context = 'tag' in item
          ? ` · ${item.post_count} ${item.post_count === 1 ? 'note' : 'notes'} · ${item.follower_count} ${
            item.follower_count === 1 ? 'follower' : 'followers'
          }`
          : ''
        return (
          <Text key={item.api_url} color={index === selected ? s.p.accentDark : s.p.ink} inverse={index === selected}>
            {label}
            {context}
          </Text>
        )
      })}
    </Box>
  )
}

function LiveScreen({ s }: { s: Shared }) {
  const [posts, setPosts] = useState<Post[]>([])
  const [state, setState] = useState('connecting')
  const [paused, setPaused] = useState(false)
  const [selected, setSelected] = useState(0)
  useEffect(() => {
    if (paused) return
    const controller = new AbortController()
    let retry = 1000
    let retryTimer: ReturnType<typeof setTimeout>
    let flushTimer: ReturnType<typeof setTimeout> | undefined
    let pending: Post[] = []
    const queuePost = (post: Post) => {
      pending.push(post)
      if (flushTimer) return
      flushTimer = setTimeout(() => {
        const received = pending
        pending = []
        flushTimer = undefined
        setPosts(old => unique([...received.reverse(), ...old]).slice(0, 100))
      }, 50)
    }
    const connect = async () => {
      try {
        setState('live')
        for await (const post of s.api.firehose(controller.signal)) queuePost(post)
      }
      catch (error) {
        if (!controller.signal.aborted) {
          setState(`disconnected · retrying in ${retry / 1000}s`)
          retryTimer = setTimeout(connect, retry)
          retry = Math.min(retry * 2, 30000)
        }
      }
    }
    void connect()
    return () => {
      controller.abort()
      clearTimeout(retryTimer)
      clearTimeout(flushTimer)
    }
  }, [s.api, paused])
  const target = usePostNavigation(posts, selected, setSelected, s)
  useScreenInput(input => {
    if (input === ' ') {
      setPaused(x => !x)
      setState(paused ? 'connecting' : 'paused')
    }
  })
  return (
    <>
      <Box paddingX={1}>
        <Text color={state === 'live' ? s.p.success : s.p.muted}>● {state} · Space pause/resume</Text>
      </Box>
      <PostList posts={posts} selected={selected} focusedTarget={target} s={s}
        empty="Waiting for the next public note…" />
    </>
  )
}

function ComposeScreen({ parent, edit, s }: { parent?: Post; edit?: Post; s: Shared }) {
  const [body, setBody] = useState(edit?.body || '')
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  const [choice, setChoice] = useState(0)
  const submit = async () => {
    const problem = validatePost(body)
    if (problem) return s.status(problem, true)
    if (preview) {
      setBusy(true)
      try {
        const result = edit ? await s.api.editPost(edit.id, body) : await s.api.createPost(body, parent?.id)
        s.status(edit ? 'Note updated' : 'Note posted')
        s.back()
        if (!edit) s.push({ kind: 'post', id: result.data.id })
      }
      catch (error) {
        s.status(errorMessage(error), true)
      }
      finally {
        setBusy(false)
      }
    }
    else setPreview(true)
  }
  if (busy) return <Spinner label="publishing" p={s.p} />
  if (preview) {
    return (
      <Box flexDirection="column">
        <Box padding={1}>
          <Text bold>
            {edit
              ? 'edit preview'
              : parent
              ? `replying to @${parent.author.handle}`
              : `What's on your mind, @${s.me?.handle}?`}
          </Text>
        </Box>
        <Note post={{
          ...(edit || parent)!,
          id: edit?.id || 0,
          top_id: edit?.top_id || parent?.top_id || parent?.id || null,
          body,
          parent_id: parent?.id || edit?.parent_id || null,
          reply_count: edit?.reply_count || 0,
          created_at: new Date().toISOString(),
          tags: [],
          mentions: [],
          url: '',
          api_url: '',
          author: { handle: s.me?.handle || '', url: '', api_url: '' },
        }} p={s.p} selected />
        <Menu title="Publish this note?" items={['publish', 'keep editing', 'cancel']} selected={choice}
          onChange={setChoice} onCancel={() => setPreview(false)} p={s.p} onSelect={index =>
          index === 0 ? void submit() : index === 1 ? setPreview(false) : s.back()} />
      </Box>
    )
  }
  return (
    <Editor
      label={edit
        ? 'edit note'
        : parent
        ? `reply to @${parent.author.handle}`
        : `What's on your mind, @${s.me?.handle}?`}
      value={body}
      onChange={setBody}
      onCancel={s.back}
      onSubmit={submit}
      p={s.p}
      multiline
      maxLength={280}
    />
  )
}

function LoginScreen({ s }: { s: Shared }) {
  const [phase, setPhase] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const request = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email)) return s.status('Enter a valid email address', true)
    setBusy(true)
    try {
      await s.api.requestCode(email)
      setPhase('code')
      s.status('Check your email for the six-digit code')
    }
    catch (e) {
      s.status(errorMessage(e), true)
    }
    finally {
      setBusy(false)
    }
  }
  const verify = async () => {
    if (!/^\d{6}$/.test(code)) return s.status('Enter the six-digit code', true)
    setBusy(true)
    try {
      const result = await s.api.verifyCode(email, code)
      s.api.token = result.data.token
      await s.setConfig({ ...s.config, token: result.data.token })
      s.refreshMe()
      s.status(`Signed in as @${result.data.user.handle}`)
      s.back()
    }
    catch (e) {
      s.status(errorMessage(e), true)
    }
    finally {
      setBusy(false)
    }
  }
  if (busy) return <Spinner label={phase === 'email' ? 'requesting code' : 'signing in'} p={s.p} />
  return phase === 'email'
    ? <Editor label="email address" value={email} onChange={setEmail} onSubmit={request} onCancel={s.back} p={s.p} />
    : (
      <Editor label={`code sent to ${email}`} value={code} onChange={setCode} onSubmit={verify}
        onCancel={() => setPhase('email')} p={s.p} />
    )
}

function AccountScreen({ s }: { s: Shared }) {
  const [editing, setEditing] = useState(false)
  const [bio, setBio] = useState(s.me?.bio || '')
  useScreenInput((input, key) => {
    if (!editing && input === 'e') setEditing(true)
    if (!editing && input === 's') void signOut(s)
    if (!editing && input === 'u' && s.me) s.push({ kind: 'profile', handle: s.me.handle })
    if (!editing && input === ',') s.push({ kind: 'settings' })
    if (!editing && (input === 'q' || key.escape)) s.back()
  })
  if (!s.me) {
    return (
      <Box padding={1} flexDirection="column">
        <Text color={s.p.muted}>You are not signed in.</Text>
        <Text color={s.p.accent}>Press q, then a to sign in.</Text>
      </Box>
    )
  }
  if (editing) {
    return (
      <Editor label="edit bio" value={bio} onChange={setBio} onCancel={() => setEditing(false)} onSubmit={async () => {
        try {
          await s.api.updateBio(bio)
          s.refreshMe()
          setEditing(false)
          s.status('Bio updated')
        }
        catch (e) {
          s.status(errorMessage(e), true)
        }
      }} p={s.p} multiline />
    )
  }
  return (
    <Box flexDirection="column" padding={1} gap={1}>
      <Text bold color={s.p.accentDark}>@{s.me.handle}</Text>
      <Text>{s.me.email}</Text>
      <Text>{s.me.bio || 'No bio yet.'}</Text>
      <Text color={s.p.muted}>
        {s.me.email_verified ? 'email verified' : 'email not verified'} ·{' '}
        {s.me.can_post ? 'can post' : 'posting unavailable'}
      </Text>
      <Text color={s.p.accent}>e edit bio · u profile · , settings · s sign out</Text>
    </Box>
  )
}

async function signOut(s: Shared) {
  try {
    await s.api.revoke()
  }
  catch {}
  await s.setConfig({ ...s.config, token: undefined })
  s.api.token = undefined
  s.refreshMe()
  s.status('Signed out')
  s.back()
}

function SettingsScreen({ s }: { s: Shared }) {
  const [url, setUrl] = useState(s.config.baseUrl)
  const [phase, setPhase] = useState<'menu' | 'url'>('menu')
  const [selected, setSelected] = useState(0)
  if (phase === 'url') {
    return (
      <Editor label="Textlog instance URL" value={url} onChange={setUrl} onCancel={() => setPhase('menu')}
        onSubmit={async () => {
          try {
            const next = new URL(url)
            if (!['http:', 'https:'].includes(next.protocol)) throw new Error()
            await s.setConfig({ ...s.config, baseUrl: url.replace(/\/+$/, '') })
            s.status('Instance updated')
            s.back()
          }
          catch {
            s.status('Enter a valid HTTP(S) URL', true)
          }
        }} p={s.p} />
    )
  }
  return (
    <Menu title={`settings · ${s.config.baseUrl}`}
      items={[`theme: ${s.config.theme}`, 'change instance URL', 'open web app', 'back']} selected={selected}
      onChange={setSelected} onCancel={s.back} p={s.p} onSelect={async index => {
      if (index === 0) {
        const themes = ['auto', 'light', 'dark'] as const
        await s.setConfig({ ...s.config, theme: themes[(themes.indexOf(s.config.theme) + 1) % themes.length] })
      }
      if (index === 1) setPhase('url')
      if (index === 2) void openBrowser(s.config.baseUrl)
      if (index === 3) s.back()
    }} />
  )
}

function HelpScreen({ s }: { s: Shared }) {
  return (
    <Box flexDirection="column" padding={1} gap={1}>
      <Text bold color={s.p.accentDark}>textlog · a quieter place for your thoughts</Text>
      <Text>
        {s.config.token ? '0 profile   1 for you   2 to me   3 hot   4 latest   5 live' : '1 hot   2 latest   3 live'}
        {' '}
        / search w write a account
      </Text>
      <Text>↑↓ j/k move Enter/l open h/q back g/G first/last p/n page R refresh</Text>
      <Text>In a thread: Tab/Shift+Tab cycles URLs, #hashtags, and @mentions; Enter opens the focused target.</Text>
      <Text>r reply u author profile o browser f follow b block e edit d delete ! report</Text>
      <Text color={s.p.muted}>
        The activity tabs require sign-in. Open the web app for advanced account management and to create an account.
      </Text>
      <Text color={s.p.accent}>API: {s.config.baseUrl}/api · , settings (from account)</Text>
    </Box>
  )
}

async function act(action: () => Promise<unknown>, s: Shared, success: string) {
  try {
    await action()
    s.status(success)
    return true
  }
  catch (error) {
    s.status(errorMessage(error), true)
    return false
  }
}
function withParentQuotes(posts: Post[]) {
  return posts.flatMap(post => [
    { post, depth: 0, quote: false, parentId: undefined as number | undefined },
    ...(post.parent ? [{ post: post.parent, depth: 1, quote: true, parentId: undefined }] : []),
  ])
}
function unique(posts: Post[]) {
  return [...new Map(posts.map(post => [post.id, post])).values()]
}
