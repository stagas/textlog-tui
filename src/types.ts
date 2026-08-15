export type ThemeName = 'auto' | 'light' | 'dark'

export type Post = {
  id: number
  top_id: number | null
  body: string
  created_at: string
  parent_id: number | null
  reply_count: number
  tags: string[]
  mentions: string[]
  url: string
  api_url: string
  author: { handle: string; url: string; api_url: string }
  parent?: Post | null
}

export type Reply = Post & {
  depth: number
}

export type Profile = {
  handle: string
  bio: string
  created_at: string
  post_count: number
  replies_count: number
  follower_count: number
  following_count: number
  url: string
  api_url: string
}

export type CurrentUser = {
  handle: string
  email: string
  bio: string
  email_verified: boolean
  can_post: boolean
}

export type Collection<T> = { data: T[]; pagination: { next_cursor: string | null } }
export type ReplyCollection = Collection<Reply>
export type Envelope<T> = { data: T }
export type Session = { token: string; expires_at: string; user: CurrentUser }
export type ReportReason = 'harassment' | 'spam' | 'impersonation' | 'other'
export type ApiErrorBody = { error: { code: string; message: string } }

export type FeedKind = 'latest' | 'hot'
export type Screen =
  | { kind: 'feed'; feed: FeedKind }
  | { kind: 'search'; query?: string }
  | { kind: 'post'; id: number }
  | { kind: 'profile'; handle: string }
  | { kind: 'tag'; tag: string }
  | { kind: 'live' }
  | { kind: 'compose'; parent?: Post; edit?: Post }
  | { kind: 'login' }
  | { kind: 'account' }
  | { kind: 'settings' }
  | { kind: 'help' }

export type AppState = { stack: Screen[]; status?: { text: string; error?: boolean } }
export type AppAction =
  | { type: 'push'; screen: Screen }
  | { type: 'replace'; screen: Screen }
  | { type: 'back' }
  | { type: 'status'; text?: string; error?: boolean }
