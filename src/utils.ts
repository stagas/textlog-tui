export function codePointLength(value: string) {
  return Array.from(value).length
}
export function validatePost(value: string): string | null {
  if (!value.trim()) return 'Write something first'
  if (codePointLength(value) > 500) return 'Notes can be at most 500 characters'
  if (value.split('\n').length > 10) return 'Notes can be at most 10 lines'
  return null
}
export function relativeTime(value: string, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - new Date(value).getTime()) / 1000))
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)}d`
  return new Date(value).toISOString().slice(0, 10)
}
export function redact(value: string, token?: string) {
  return token ? value.split(token).join('[redacted]') : value
}
export async function openBrowser(url: string) {
  const command = process.platform === 'darwin'
    ? ['open', url]
    : process.platform === 'win32'
    ? ['cmd', '/c', 'start', '', url]
    : ['xdg-open', url]
  Bun.spawn(command, { stdout: 'ignore', stderr: 'ignore' }).unref()
}
import type { Post, Reply } from './types'

export function buildReplyThread(root: Post, replies: Reply[]): { post: Post; depth: number; moreCount: number }[] {
  const children = new Map<number, Reply[]>()
  for (const reply of replies) {
    const siblings = children.get(reply.parent_id!) || []
    siblings.push(reply)
    children.set(reply.parent_id!, siblings)
  }
  const thread: { post: Post; depth: number; moreCount: number }[] = [{ post: root, depth: 0, moreCount: 0 }]
  const visited = new Set<number>([root.id])
  const appendChildren = (parentId: number, depth: number) => {
    for (const reply of children.get(parentId) || []) {
      if (visited.has(reply.id)) continue
      visited.add(reply.id)
      const loadedChildren = children.get(reply.id)?.length || 0
      thread.push({ post: reply, depth, moreCount: loadedChildren === 0 ? reply.reply_count : 0 })
      appendChildren(reply.id, depth + 1)
    }
  }
  appendChildren(root.id, 1)
  // Keep malformed or independently paginated branches visible without
  // allowing cycles to duplicate notes or recurse forever.
  for (const reply of replies) {
    if (visited.has(reply.id)) continue
    visited.add(reply.id)
    const loadedChildren = children.get(reply.id)?.length || 0
    thread.push({ post: reply, depth: Math.max(1, reply.depth),
      moreCount: loadedChildren === 0 ? reply.reply_count : 0 })
    appendChildren(reply.id, Math.max(1, reply.depth) + 1)
  }
  return thread
}
