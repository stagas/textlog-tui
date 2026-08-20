import type { ActivityCollection, Collection, CurrentUser, Envelope, Post, Profile, ReplyCollection, ReportReason,
  Session, TagReference, UserReference } from './types'

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number, public retryAfter?: number) {
    super(message)
  }
}

export class TextlogApi {
  constructor(public baseUrl: string, public token?: string, private fetcher: typeof fetch = fetch) {}

  url(path: string, query?: Record<string, string | number | undefined>) {
    const url = new URL(`/api/v1${path}`, this.baseUrl)
    for (const [key, value] of Object.entries(query || {})) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }
    return url.toString()
  }

  private async request<T>(path: string, init: RequestInit = {},
    query?: Record<string, string | number | undefined>): Promise<T>
  {
    const headers = new Headers(init.headers)
    headers.set('accept', 'application/json')
    if (init.body) headers.set('content-type', 'application/json')
    if (this.token) headers.set('authorization', `Bearer ${this.token}`)
    let response: Response
    try {
      response = await this.fetcher(this.url(path, query), { ...init, headers, redirect: 'follow' })
    }
    catch (error) {
      throw new ApiError('network_error', error instanceof Error ? error.message : 'Network request failed', 0)
    }
    const data = await response.json().catch(() => null) as any
    if (!response.ok) {
      throw new ApiError(data?.error?.code || 'http_error', data?.error?.message || `HTTP ${response.status}`,
        response.status, Number(response.headers.get('retry-after')) || undefined)
    }
    return data as T
  }

  latest(limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<Post>>('/feeds/latest', { signal }, { limit, cursor })
  }
  hot(limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<Post>>('/feeds/hot', { signal }, { limit, cursor })
  }
  forYou(limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<ActivityCollection>('/activities/for-you', { signal }, { limit, cursor })
  }
  toMe(limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<ActivityCollection>('/activities/to-me', { signal }, { limit, cursor })
  }
  search(q: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<Post>>('/search', { signal }, { q, limit, cursor })
  }
  post(id: number, signal?: AbortSignal) {
    return this.request<Envelope<Post>>(`/posts/${id}`, { signal })
  }
  replies(id: number, depth = 1, limit = 100, cursor?: string, signal?: AbortSignal) {
    return this.request<ReplyCollection>(`/posts/${id}/replies`, { signal }, { depth, limit, cursor })
  }
  profile(handle: string, signal?: AbortSignal) {
    return this.request<Envelope<Profile>>(`/users/${encodeURIComponent(handle)}`, { signal })
  }
  userNotes(handle: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<Post>>(`/users/${encodeURIComponent(handle)}/notes`, { signal }, { limit, cursor })
  }
  userPosts(handle: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<Post>>(`/users/${encodeURIComponent(handle)}/posts`, { signal }, { limit, cursor })
  }
  userReplies(handle: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<Post>>(`/users/${encodeURIComponent(handle)}/replies`, { signal }, { limit, cursor })
  }
  userFollowing(handle: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<UserReference>>(`/users/${encodeURIComponent(handle)}/following/users`, { signal }, {
      limit,
      cursor,
    })
  }
  userFollowingTags(handle: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<TagReference>>(`/users/${encodeURIComponent(handle)}/following/tags`, { signal }, {
      limit,
      cursor,
    })
  }
  userFollowers(handle: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<UserReference>>(`/users/${encodeURIComponent(handle)}/followers`, { signal }, {
      limit,
      cursor,
    })
  }
  userBlocks(handle: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<UserReference>>(`/users/${encodeURIComponent(handle)}/blocks`, { signal }, { limit,
      cursor })
  }
  tag(tag: string, signal?: AbortSignal) {
    return this.request<Envelope<TagReference>>(`/tags/${encodeURIComponent(tag)}`, { signal })
  }
  tagPosts(tag: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<Post>>(`/tags/${encodeURIComponent(tag)}/posts`, { signal }, { limit, cursor })
  }
  tagFollowers(tag: string, limit = 20, cursor?: string, signal?: AbortSignal) {
    return this.request<Collection<UserReference>>(`/tags/${encodeURIComponent(tag)}/followers`, { signal }, { limit,
      cursor })
  }
  requestCode(email: string) {
    return this.request<Envelope<{ sent: boolean }>>('/auth/request', { method: 'POST',
      body: JSON.stringify({ email }) })
  }
  verifyCode(email: string, code: string) {
    return this.request<Envelope<Session>>('/auth/verify', { method: 'POST', body: JSON.stringify({ email, code }) })
  }
  revoke() {
    return this.request<Envelope<{ revoked: boolean }>>('/auth/session', { method: 'DELETE' })
  }
  me(signal?: AbortSignal) {
    return this.request<Envelope<CurrentUser>>('/me', { signal })
  }
  updateBio(bio: string) {
    return this.request<Envelope<CurrentUser>>('/me', { method: 'PATCH', body: JSON.stringify({ bio }) })
  }
  createPost(body: string, parent_id?: number) {
    return this.request<Envelope<Post>>('/posts', { method: 'POST', body: JSON.stringify({ body, parent_id }) })
  }
  editPost(id: number, body: string) {
    return this.request<Envelope<Post>>(`/posts/${id}`, { method: 'PATCH', body: JSON.stringify({ body }) })
  }
  deletePost(id: number) {
    return this.request<Envelope<{ deleted: boolean }>>(`/posts/${id}`, { method: 'DELETE' })
  }
  follow(handle: string, enabled: boolean) {
    return this.request<Envelope<{ following: boolean }>>(`/users/${encodeURIComponent(handle)}/follow`, {
      method: enabled ? 'POST' : 'DELETE',
    })
  }
  block(handle: string, enabled: boolean) {
    return this.request<Envelope<{ blocked: boolean }>>(`/users/${encodeURIComponent(handle)}/block`, {
      method: enabled ? 'POST' : 'DELETE',
    })
  }
  report(id: number, reason: ReportReason) {
    return this.request<Envelope<{ reported: boolean }>>(`/posts/${id}/report`, { method: 'POST',
      body: JSON.stringify({ reason }) })
  }

  async *firehose(signal?: AbortSignal): AsyncGenerator<Post> {
    const headers: Record<string, string> = { accept: 'text/event-stream' }
    if (this.token) headers.authorization = `Bearer ${this.token}`
    const response = await this.fetcher(this.url('/firehose'), { headers, signal })
    if (!response.ok || !response.body) {
      throw new ApiError('stream_error', `Live stream returned HTTP ${response.status}`, response.status)
    }
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value.replace(/\r\n/g, '\n')
      let boundary: number
      while ((boundary = buffer.indexOf('\n\n')) >= 0) {
        const event = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)
        const lines = event.split('\n')
        const eventType = lines.find(line => line.startsWith('event:'))?.slice(6).trim() || 'message'
        const raw = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
        if (eventType !== 'post' || !raw) continue
        try {
          const parsed: unknown = JSON.parse(raw)
          const candidate = isPost(parsed) ? parsed : isPost((parsed as any)?.data) ? (parsed as any).data : null
          if (candidate) yield candidate
        }
        catch {
          // A malformed event must not tear down an otherwise healthy stream.
        }
      }
    }
  }
}

export function isPost(value: unknown): value is Post {
  if (!value || typeof value !== 'object') return false
  const post = value as Partial<Post>
  return Number.isInteger(post.id) && typeof post.body === 'string' && typeof post.created_at === 'string'
    && !!post.author && typeof post.author.handle === 'string'
}

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) return `${error.message}${error.retryAfter ? ` (retry in ${error.retryAfter}s)` : ''}`
  return error instanceof Error ? error.message : 'Something went wrong'
}
