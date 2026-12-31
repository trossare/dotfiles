import { execFile } from "node:child_process"

type Session = {
  id: string
  parentID?: string | null
  time?: {
    updated?: number | string
    idle?: number | string | null
    viewed?: number | string | null
    archived?: number | string | null
  }
}

type SessionPage = {
  data: Session[]
  cursor?: { next?: string | null }
}

type ActiveResponse = {
  data?: Record<string, unknown>
}

const PAGE_SIZE = 50
const DAY_MS = 24 * 60 * 60 * 1000

function apiGet<T>(path: string): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile("opencode", ["api", "get", path], { encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(`opencode api get ${path} failed: ${stderr || error.message}`))
        return
      }

      try {
        resolve(JSON.parse(stdout) as T)
      } catch (parseError) {
        reject(parseError)
      }
    })
  })
}

function timestampMs(value: number | string | null | undefined): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string") {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function isUnread(session: Session): boolean {
  if (session.time?.archived != null) return false

  const idle = timestampMs(session.time?.idle)
  if (idle === undefined) return false

  const viewed = timestampMs(session.time?.viewed)
  return viewed === undefined || idle > viewed
}

/**
 * Count top-level sessions that are active or finished unread within the
 * recent-activity window. Older active sessions are retained. Subagent child
 * sessions are excluded; the result matches the top-level session overview.
 */
export async function getSessionCounts(
  lookbackDays = 3,
): Promise<{ active: number; unread: number }> {
  if (!Number.isFinite(lookbackDays) || lookbackDays < 0) {
    throw new RangeError("lookbackDays must be a non-negative number")
  }

  const activeResponse = await apiGet<ActiveResponse>("/api/session/active")
  const activeIds = new Set(Object.keys(activeResponse.data ?? {}))
  const cutoff = Date.now() - lookbackDays * DAY_MS
  const sessions: Session[] = []
  const seenCursors = new Set<string>()
  let cursor: string | undefined

  // The API is ordered newest-updated first, so stop paging at the date cutoff.
  while (true) {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), order: "desc" })
    if (cursor) params.set("cursor", cursor)

    const page = await apiGet<SessionPage>(`/api/session?${params.toString()}`)
    const pageSessions = page.data ?? []
    sessions.push(
      ...pageSessions.filter((session) => {
        const updated = timestampMs(session.time?.updated)
        return activeIds.has(session.id) || (updated !== undefined && updated >= cutoff)
      }),
    )

    const oldestOnPage = timestampMs(pageSessions.at(-1)?.time?.updated)
    if (oldestOnPage !== undefined && oldestOnPage < cutoff) break

    const next = page.cursor?.next
    if (!next || seenCursors.has(next)) break
    seenCursors.add(next)
    cursor = next
  }

  // A long-running session may have no recent update. Fetch active sessions
  // directly if pagination didn't return them.
  const foundIds = new Set(sessions.map((session) => session.id))
  for (const id of activeIds) {
    if (foundIds.has(id)) continue
    const response = await apiGet<{ data: Session }>(`/api/session/${encodeURIComponent(id)}`)
    sessions.push(response.data)
  }

  const topLevelSessions = sessions.filter((session) => session.parentID == null)
  const active = topLevelSessions.filter((session) => activeIds.has(session.id)).length
  const unread = topLevelSessions.filter(
    (session) => !activeIds.has(session.id) && isUnread(session),
  ).length

  return { active, unread }
}
