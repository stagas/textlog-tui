import React, { useEffect, useMemo, useState } from 'react'
import { Box, Text, useStdout } from 'ink'
import { useScreenInput } from './input'
import type { Palette } from './theme'
import type { Post, Profile } from './types'
import { codePointLength, relativeTime } from './utils'

export function Header({ active, handle, p }: { active: string; handle?: string; p: Palette }) {
  return <Box flexShrink={0} borderStyle="single" borderTop={false} borderLeft={false} borderRight={false} borderColor={p.soft} paddingX={1} justifyContent="space-between">
    <Box gap={2}>
      <Text bold color={p.accent}>&gt;_ textlog</Text>
      <Box gap={2}>
        <Text bold color={active === 'latest' ? p.accentDark : p.muted}>1 latest</Text>
        <Text bold color={active === 'hot' ? p.accentDark : p.muted}>2 hot</Text>
        <Text bold color={active === 'live' ? p.accentDark : p.muted}>3 live</Text>
      </Box>
      {!['latest', 'hot', 'live'].includes(active) && <Text color={p.muted}>{active}</Text>}
    </Box>
    <Text bold={!!handle} color={handle && active === `@${handle}` ? p.accentDark : p.muted}>{handle ? `0 @${handle}` : 'guest'}</Text>
  </Box>
}

export function Footer({ p, text = '↑↓/jk move  enter open  / search  w write  ? help  q back' }: { p: Palette; text?: string }) {
  return <Box flexShrink={0} borderStyle="single" borderBottom={false} borderLeft={false} borderRight={false} borderColor={p.soft} paddingX={1}><Text color={p.muted} wrap="truncate">{text}</Text></Box>
}

export type RichToken = { kind: 'text' | 'code' | 'link' | 'reference'; text: string; url?: string }

// Some terminals render emoji skin-tone modifiers as a second wide glyph
// instead of composing them with the preceding emoji. Keep post data intact,
// but omit those modifiers from terminal output so borders remain aligned.
export function terminalSafeText(value: string) {
  const tabWidth = 4
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u{1F3FB}-\u{1F3FF}]/gu, '')
    .split('\n')
    .map(line => {
      let column = 0
      let rendered = ''
      for (const character of line) {
        if (character === '\t') {
          const spaces = tabWidth - (column % tabWidth)
          rendered += ' '.repeat(spaces)
          column += spaces
        } else {
          rendered += character
          column++
        }
      }
      return rendered
    })
    .join('\n')
}

export function isAsciiArtPost(post: Pick<Post, 'body' | 'tags'>) {
  return post.tags.some(tag => tag.replace(/^#/, '').toLowerCase() === 'ascii' || tag.replace(/^#/, '').toLowerCase() === 'ascii_art')
    || /(?:^|\s)#(?:ascii|ascii_art)\b/i.test(post.body)
}

export function tokenizeRichText(body: string): RichToken[] {
  const tokens: RichToken[] = []
  // Keep inline code ahead of link parsing so examples such as `example.com` remain code.
  const pattern = /(`[^`\n]+`|\[[^\]\n]+\]\((?:https?:\/\/)?[^\s)]+\)|https?:\/\/[^\s]+|(?:www\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z]{2,})(?:\/[^\s]*)?|[#@][A-Za-z0-9_]+)/gi
  let offset = 0
  for (const match of body.matchAll(pattern)) {
    const index = match.index
    if (index > offset) tokens.push({ kind: 'text', text: body.slice(offset, index) })
    const value = match[0]
    if (value.startsWith('`')) tokens.push({ kind: 'code', text: value })
    else if (value.startsWith('[')) {
      const parsed = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(value)!
      tokens.push({ kind: 'link', text: parsed[1], url: /^https?:\/\//i.test(parsed[2]) ? parsed[2] : `https://${parsed[2]}` })
    }
    else if (/^[#@]/.test(value)) tokens.push({ kind: 'reference', text: value })
    else tokens.push({ kind: 'link', text: value, url: /^https?:\/\//i.test(value) ? value : `https://${value}` })
    offset = index + value.length
  }
  if (offset < body.length) tokens.push({ kind: 'text', text: body.slice(offset) })
  return tokens
}

export function RichText({ body, p, muted = false, focusedTarget = -1, color, literal = false }: { body: string; p: Palette; muted?: boolean; focusedTarget?: number; color?: string; literal?: boolean }) {
  let targetIndex = -1
  const safeBody = terminalSafeText(body)
  if (literal) return <Text color={color || (muted ? p.muted : p.ink)} wrap="wrap">{safeBody}</Text>
  return <Text color={color || (muted ? p.muted : p.ink)} wrap="wrap">{tokenizeRichText(safeBody).map((token, index) => {
    const interactive = token.kind === 'link' || token.kind === 'reference'
    if (interactive) targetIndex++
    const focused = interactive && targetIndex === focusedTarget
    if (token.kind === 'link') return <Text key={index} color={muted ? p.muted : p.accent} underline inverse={focused}>{token.text}</Text>
    if (token.kind === 'reference') return <Text key={index} color={muted ? p.muted : p.accent} bold inverse={focused}>{token.text}</Text>
    if (token.kind === 'code') return <Text key={index} color={p.muted}>{token.text}</Text>
    return <React.Fragment key={index}>{token.text}</React.Fragment>
  })}</Text>
}

export function ProfileHeader({ profile, p, activeTab = 0, focusedTab }: { profile: Profile; p: Palette; activeTab?: number; focusedTab?: number }) {
  const bio = profile.bio.replace(/\r\n?/g, '\n').replace(/\t/g, '    ')
  return <Box flexDirection="column" paddingX={1} paddingY={1} borderStyle="single" borderTop={false} borderLeft={false} borderRight={false} borderColor={p.soft}>
    <Box>
      <Text bold color={p.accent}>@</Text><Text bold>{profile.handle}</Text>
    </Box>
    <Box marginTop={bio ? 1 : 0}>
      {bio ? <RichText body={bio} p={p} muted /> : <Text color={p.muted} italic>No bio yet.</Text>}
    </Box>
    <Box marginTop={1} gap={2}>
      <Text bold color={activeTab === 0 ? p.accentDark : p.muted} inverse={focusedTab === 0}>{profile.post_count} {profile.post_count === 1 ? 'note' : 'notes'}</Text>
      <Text bold color={activeTab === 1 ? p.accentDark : p.muted} inverse={focusedTab === 1}>{profile.replies_count} {profile.replies_count === 1 ? 'reply' : 'replies'}</Text>
      <Text color={p.muted}>{profile.follower_count} {profile.follower_count === 1 ? 'follower' : 'followers'}</Text>
      <Text color={p.muted}>{profile.following_count} following</Text>
    </Box>
  </Box>
}

export function Note({ post, parent, selected, p, context, focusedTarget = -1, height, attachBottom = false, bordered = true, muted = false, bodyColor }: { post: Post; parent?: Post | null; selected?: boolean; p: Palette; context?: string; focusedTarget?: number; height?: number; attachBottom?: boolean; bordered?: boolean; muted?: boolean; bodyColor?: string }) {
  const replies = `${post.reply_count} ${post.reply_count === 1 ? 'reply' : 'replies'}`
  return <Box height={height} overflowY="hidden" flexDirection="column" flexShrink={0} paddingX={bordered ? 1 : 0} borderStyle={bordered ? 'single' : undefined} borderBottom={bordered && !attachBottom} borderColor={selected ? p.accent : p.bg}>
    <Box>
      <Text color={p.accentDark} inverse={focusedTarget === 0} wrap="truncate-end">@{post.author.handle}</Text>
      <Text>  </Text>
      <Text color={p.accentDark} inverse={focusedTarget === 1} wrap="truncate-end">{relativeTime(post.created_at)} · {replies}</Text>
      <Text color={p.accentDark}>  </Text>
      <Text color={p.accentDark} inverse={focusedTarget === 2}>reply</Text>
    </Box>
    <RichText body={post.body} p={p} muted={muted} color={bodyColor} focusedTarget={focusedTarget >= 3 ? focusedTarget - 3 : -1} literal={isAsciiArtPost(post)} />
    {parent && <Text color={p.muted} wrap="truncate">↳ @{parent.author.handle}: {terminalSafeText(parent.body).replace(/\s+/g, ' ')}</Text>}
    {context && <Text color={p.muted} wrap="truncate">{context}</Text>}
  </Box>
}

export function PartialNote({ post, p, height, bodyLines, edge }: { post: Post; p: Palette; height: number; bodyLines: string[]; edge: 'top' | 'bottom' }) {
  if (height <= 1) return <Box height={1} flexShrink={0} paddingX={1}>{edge === 'top'
    ? <Text color={p.muted} wrap="truncate">↑ … @{post.author.handle}</Text>
    : <Text wrap="truncate"><Text bold color={p.accentDark}>@{post.author.handle}</Text><Text color={p.muted}> … ↓</Text></Text>
  }</Box>
  if (edge === 'bottom') {
    if (height === 2) return <Box height={2} flexShrink={0} paddingX={1} flexDirection="column"><PartialNoteMeta post={post} p={p} /><Text color={p.muted}>… ↓</Text></Box>
    const bodyCapacity = Math.max(0, height - 3)
    return <Box height={height} flexShrink={0} overflowY="hidden" flexDirection="column" paddingX={1}
      borderStyle="round" borderBottom={false} borderColor={p.bg}>
      <PartialNoteMeta post={post} p={p} />
      {bodyLines.slice(0, bodyCapacity).map((line, index) => <Text key={index} wrap="truncate">{line}</Text>)}
      <Text color={p.muted} wrap="truncate">… ↓</Text>
    </Box>
  }
  const contentRows = height - 1 // borderBottom is the only vertical border
  const showReply = contentRows >= 3
  const bodyCapacity = Math.max(0, contentRows - 1 - (showReply ? 1 : 0))
  const tail = bodyLines.slice(-bodyCapacity)
  return <Box height={height} flexShrink={0} overflowY="hidden" flexDirection="column" paddingX={1}
    borderStyle="round" borderTop={false} borderColor={p.bg}>
    <Text color={p.muted} wrap="truncate">↑ … @{post.author.handle}</Text>
    {tail.map((line, index) => <Text key={index} wrap="truncate">{line}</Text>)}
    {showReply && <Text color={p.muted}>{post.reply_count ? `${post.reply_count} ${post.reply_count === 1 ? 'reply' : 'replies'}` : 'reply'}</Text>}
  </Box>
}

function PartialNoteMeta({ post, p }: { post: Post; p: Palette }) {
  const replies = `${post.reply_count} ${post.reply_count === 1 ? 'reply' : 'replies'}`
  return <Text wrap="truncate"><Text color={p.accentDark}>@{post.author.handle}</Text><Text color={p.accentDark}>  {relativeTime(post.created_at)} · {replies}  reply</Text></Text>
}

export function Spinner({ label = 'loading', p }: { label?: string; p: Palette }) {
  const frames = ['·  ', '·· ', '···']
  const [frame, setFrame] = useState(0)
  useEffect(() => { const timer = setInterval(() => setFrame(x => (x + 1) % frames.length), 250); return () => clearInterval(timer) }, [])
  return <Box padding={1}><Text color={p.muted}>{label}{frames[frame]}</Text></Box>
}

export function Message({ text, error, p }: { text: string; error?: boolean; p: Palette }) {
  return <Box paddingX={1}><Text color={error ? p.danger : p.success}>{text}</Text></Box>
}

export function Editor({ value, onChange, onSubmit, onCancel, p, multiline = false, secret = false, label, maxLength }: {
  value: string; onChange(value: string): void; onSubmit(): void; onCancel(): void; p: Palette; multiline?: boolean; secret?: boolean; label: string; maxLength?: number
}) {
  useScreenInput((input, key) => {
    if (key.escape) return onCancel()
    if (multiline && key.ctrl && input === 's') return onSubmit()
    if (key.return) {
      if (multiline && !key.ctrl) onChange(value + '\n')
      else onSubmit()
      return
    }
    if (key.backspace || key.delete) return onChange(Array.from(value).slice(0, -1).join(''))
    if (input && !key.ctrl && !key.meta && (!maxLength || codePointLength(value + input) <= maxLength)) onChange(value + input)
  })
  const rendered = secret ? '•'.repeat(codePointLength(value)) : value
  return <Box flexDirection="column" padding={1}>
    <Text bold color={p.accentDark}>{label}</Text>
    <Box borderStyle="round" borderColor={p.accent} paddingX={1} minHeight={multiline ? 5 : 1}><Text>{rendered}<Text inverse> </Text></Text></Box>
    <Text color={p.muted}>{multiline ? 'Enter newline · Ctrl+Enter/Ctrl+S submit · Esc cancel' : 'Enter continue · Esc cancel'}{maxLength ? ` · ${codePointLength(value)}/${maxLength}` : ''}</Text>
  </Box>
}

export function Menu({ title, items, selected, onChange, onSelect, onCancel, p }: {
  title: string; items: string[]; selected: number; onChange(index: number): void; onSelect(index: number): void; onCancel(): void; p: Palette
}) {
  useScreenInput((input, key) => {
    if (key.upArrow || input === 'k') onChange((selected - 1 + items.length) % items.length)
    if (key.downArrow || input === 'j') onChange((selected + 1) % items.length)
    if (key.return) onSelect(selected)
    if (key.escape || input === 'q') onCancel()
  })
  return <Box flexDirection="column" padding={1} borderStyle="round" borderColor={p.soft}>
    <Text bold>{title}</Text>
    {items.map((item, index) => <Text key={item} color={index === selected ? p.accentDark : p.ink}>{index === selected ? '› ' : '  '}{item}</Text>)}
  </Box>
}

export function usePageSize(reserved = 7) {
  const { stdout } = useStdout()
  return Math.max(1, Math.floor(((stdout?.rows || 24) - reserved) / 6))
}

export function clampSelection(current: number, length: number) { return Math.max(0, Math.min(current, Math.max(0, length - 1))) }
