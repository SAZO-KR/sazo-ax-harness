import type { Bar, Catalog, CatalogWidget, Item, LinearParams, Tile, ViewSpec, WidgetSpec } from '../types'

// 위젯 목록과 Linear 판정 (순수 함수).
//
// - 회사 위젯 목록(hooks/catalog.ts) + view.json(개인) → 그릴 위젯 순서
// - view.json 편집: 순서 · 접기 · 띠 표시 · 빼기 · 추가 (패널 버튼이 쓴다)
// - Linear 이슈 · 사이클 결과 → 숫자 칸 · 짧은 목록

const DAY = 86_400_000
const KST = 9 * 3_600_000

// 1. 회사 위젯 목록 검사: 읽기 도구만, 스크립트 없음
const READ_TOOL = /^(list|get|search)_|^(List|Get|Search|Query|Retrieve|Describe)[A-Z]/ // 새 Linear MCP 는 ListIssues 처럼 쓴다
const KINDS = new Set(['memory', 'servers', 'mcp', 'linear-now', 'linear-team', 'linear-cycle', 'linear-inbox'])
export function catalogProblems(catalog: Catalog, connectorIds: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const w of catalog.widgets) {
    if (seen.has(w.id)) out.push(`${w.id}: id 중복`)
    seen.add(w.id)
    if (!KINDS.has(w.kind)) out.push(`${w.id}: 회사 목록에 둘 수 없는 kind ${w.kind}`)
    if (w.command) out.push(`${w.id}: 회사 목록엔 command 를 둘 수 없다`)
    if (w.tool && !READ_TOOL.test(w.tool)) out.push(`${w.id}: 읽기 도구가 아니다 (${w.tool})`)
    if (w.kind === 'mcp' && !w.connector) out.push(`${w.id}: mcp 위젯은 connector 로 가리킨다`)
    if (w.server) out.push(`${w.id}: 서버 이름 대신 connector 를 쓴다`)
    if (w.connector && !connectorIds.includes(w.connector)) out.push(`${w.id}: 연결 목록에 없는 connector ${w.connector}`)
    if (!w.summary) out.push(`${w.id}: summary 없음`)
  }
  return out
}

// 2. view.json + 회사 목록 → 그릴 위젯 (순서대로). 목록에 없는 use 는 missing 으로 돌려준다
export type Resolved = { spec: WidgetSpec; missing?: string }
export function resolveWidgets(view: ViewSpec | null, catalog: Catalog): Resolved[] {
  const picked = view?.widgets ?? defaults(catalog)
  const out = picked.map((w, i): Resolved & { n: number } => {
    const n = w.order ?? i + 1
    // 버전 1 의 직접 만든 위젯은 예전처럼 접힌 채로 시작
    if (!w.use) return { spec: legacy(w, view), n }
    const def = catalog.widgets.find(c => c.id === w.use)
    if (!def) return { spec: { id: w.use, title: w.title ?? w.use, kind: 'text' }, missing: `회사 위젯 목록에 없는 위젯 (${w.use})`, n }
    const { summary: _s, audience: _a, default: _d, ...base } = def
    return {
      spec: {
        ...base,
        title: w.title ?? def.title,
        place: w.place ?? def.place,
        collapsed: w.collapsed ?? def.collapsed,
        params: { ...def.params, ...w.params },
        use: def.id,
      },
      n,
    }
  })
  return out.sort((a, b) => a.n - b.n).map(({ n: _n, ...r }) => r)
}

function legacy(w: WidgetSpec, view: ViewSpec | null): WidgetSpec {
  return view?.version !== 2 && w.collapsed === undefined ? { ...w, collapsed: true } : w
}

function defaults(catalog: Catalog): WidgetSpec[] {
  return catalog.widgets.filter(w => w.default).map((w, i) => ({ id: w.id, use: w.id, kind: w.kind, order: i + 1 }))
}

/** 위젯을 가리키는 키: 회사 위젯은 use, 직접 만든 위젯은 id */
export function keyOf(w: WidgetSpec): string {
  return w.use ?? w.id
}

// 3. view.json 편집 (버전 2 로 다시 쓴다)
/** 지금 view.json 을 버전 2 위젯 목록으로. 파일이 없으면 회사 기본 배치 */
export function toV2(view: ViewSpec | null, catalog: Catalog): ViewSpec {
  const widgets = (view?.widgets ?? defaults(catalog)).map((w, i) => {
    const slim: WidgetSpec = w.use ? { id: w.use, use: w.use, kind: w.kind } : legacy(w, view)
    if (w.place) slim.place = w.place
    if (w.collapsed !== undefined) slim.collapsed = w.collapsed
    if (w.title && w.use) slim.title = w.title
    if (w.params && w.use) slim.params = w.params
    return { ...slim, order: w.order ?? i + 1 }
  })
  widgets.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  return { ...view, version: 2, widgets: widgets.map((w, i) => ({ ...w, order: i + 1 })) }
}

export type Edit =
  | { op: 'move'; key: string; by: -1 | 1 }
  | { op: 'remove'; key: string }
  | { op: 'collapse'; key: string; collapsed: boolean }
  | { op: 'band'; key: string; on: boolean; current: string[] }
  | { op: 'add'; widget: CatalogWidget }

export function applyEdit(view: ViewSpec, edit: Edit): ViewSpec {
  const list = [...(view.widgets ?? [])]
  const at = 'key' in edit ? list.findIndex(w => keyOf(w) === edit.key) : -1
  if (edit.op === 'add') {
    if (!list.some(w => keyOf(w) === edit.widget.id)) list.push({ id: edit.widget.id, use: edit.widget.id, kind: edit.widget.kind })
  } else if (at >= 0) {
    const w = list[at]!
    if (edit.op === 'move') {
      const to = at + edit.by
      if (to >= 0 && to < list.length) { list[at] = list[to]!; list[to] = w }
    } else if (edit.op === 'remove') {
      list.splice(at, 1)
    } else if (edit.op === 'collapse') {
      list[at] = { ...w, collapsed: edit.collapsed }
    } else {
      const rest = edit.current.filter(p => p !== 'band')
      list[at] = { ...w, place: (edit.on ? [...rest, 'band'] : rest) as WidgetSpec['place'] }
    }
  }
  return { ...view, version: 2, widgets: list.map((w, i) => ({ ...w, order: i + 1 })) }
}

// 4. Linear 판정
export type LinearIssue = {
  id: string
  /** 사람이 읽는 키 (SHOP-47). 새 Linear MCP 는 id 가 UUID 라 이걸 보인다 */
  identifier?: string
  title: string
  url?: string
  status?: string
  statusType?: string
  dueDate?: string | null
  startedAt?: string | null
  updatedAt?: string
  assignee?: string | null
}

const CLOSED = new Set(['completed', 'canceled', 'duplicate'])

/** Linear ListIssues 결과 → 판정용 이슈. 담당자가 {id, name} 객체로 오면 이름만 남긴다 (2026-12 새 Linear MCP) */
export function toIssues(json: unknown): LinearIssue[] {
  const list = (json as { issues?: unknown } | null)?.issues
  if (!Array.isArray(list)) return []
  return list
    .filter((i): i is Record<string, unknown> => !!i && typeof i === 'object')
    .map(i => {
      const a = i.assignee
      const assignee = a && typeof a === 'object' ? ((a as { name?: unknown }).name ? String((a as { name?: unknown }).name) : null) : (a as string | null | undefined)
      return { ...(i as unknown as LinearIssue), assignee }
    })
}
const DEFAULTS: Required<Omit<LinearParams, 'team'>> = { stale_started_days: 5, stale_review_days: 3, review_states: ['In Review'], list: 3 }

/** KST 날짜 YYYY-MM-DD */
export function kstDate(ms: number): string {
  return new Date(ms + KST).toISOString().slice(0, 10)
}

function daysSince(iso: string | null | undefined, now: number): number {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? Math.max(0, Math.floor((now - t) / DAY)) : 0
}

/** 마감일까지 남은 날 (지났으면 음수). KST 날짜 기준 */
function dueIn(due: string, now: number): number {
  return Math.round((Date.parse(`${due}T00:00:00Z`) - Date.parse(`${kstDate(now)}T00:00:00Z`)) / DAY)
}

/** 이번 주(월~일, KST) 일요일까지 남은 날 */
function daysToSunday(now: number): number {
  const dow = new Date(now + KST).getUTCDay() // 0=일
  return dow === 0 ? 0 : 7 - dow
}

type Judged = LinearIssue & { overdue: boolean; dueWeek: boolean; review: boolean; started: boolean; stale: boolean; age: number; due: number | null }

export function judge(issues: LinearIssue[], params: LinearParams = {}, now = Date.now()): Judged[] {
  const p = { ...DEFAULTS, ...params }
  const sunday = daysToSunday(now)
  return issues
    .filter(i => !CLOSED.has(i.statusType ?? ''))
    .map(i => {
      const due = i.dueDate ? dueIn(i.dueDate, now) : null
      const review = !!i.status && p.review_states.includes(i.status)
      const started = !review && i.statusType === 'started'
      // 리뷰는 상태가 바뀐 시각이 이슈 필드에 없어 최종 수정 시각으로 근사한다
      const age = review ? daysSince(i.updatedAt, now) : daysSince(i.startedAt ?? i.updatedAt, now)
      return {
        ...i, due, review, started, age,
        overdue: due !== null && due < 0,
        dueWeek: due !== null && due >= 0 && due <= sunday,
        stale: (started && age >= p.stale_started_days) || (review && age >= p.stale_review_days),
      }
    })
}

function rank(i: Judged): [number, number] {
  if (i.overdue) return [0, i.due!]
  if (i.dueWeek) return [1, i.due!]
  if (i.stale) return [2, -i.age]
  if (i.review) return [3, -i.age]
  if (i.started) return [4, -i.age]
  return [9, 0]
}

function itemOf(i: Judged, who?: boolean): Item {
  const [group] = rank(i)
  const prefix = who && i.assignee ? `${i.assignee} · ` : ''
  const state = i.review ? '리뷰' : '진행'
  const note =
    group === 0 ? (i.due === -1 ? '마감 어제 지남' : `마감 ${-i.due!}일 지남`)
    : group === 1 ? (i.due === 0 ? '오늘 마감' : `마감 ${i.due}일 남음`)
    : `${state} ${i.age}일째`
  const mark = group === 0 ? '⚠' : group === 1 ? '⏰' : group === 2 ? '⏸' : i.review ? '◎' : '▶'
  return { mark, key: i.identifier ?? i.id, title: i.title, note: prefix + note, url: i.url, tone: group === 0 ? 'error' : group === 2 ? 'warning' : undefined }
}

function urgent(list: Judged[], n: number, who?: boolean, only?: (i: Judged) => boolean): Item[] {
  return list
    .filter(i => rank(i)[0] < 9 && (!only || only(i)))
    .sort((a, b) => { const [ga, va] = rank(a); const [gb, vb] = rank(b); return ga - gb || va - vb })
    .slice(0, n)
    .map(i => itemOf(i, who))
}

/** 숫자 칸 → 한 줄 (0 인 칸은 뺀다) */
export function tilesLine(tiles: Tile[]): string {
  const parts = tiles.filter(t => t.value > 0).map(t => `${t.tone ? '⚠ ' : ''}${t.label.replace(/ 중$| 대기$/, '')} ${t.value}`)
  return parts.length ? parts.join(' · ') : '급한 일 없음'
}

export function linearNow(issues: LinearIssue[], params: LinearParams = {}, now = Date.now()): { tiles: Tile[]; items: Item[]; line: string } {
  const j = judge(issues, params, now)
  const late = j.filter(i => i.overdue).length
  const tiles: Tile[] = [
    { label: '진행 중', value: j.filter(i => i.started).length },
    { label: '리뷰 대기', value: j.filter(i => i.review).length },
    { label: '이번 주 마감', value: j.filter(i => i.dueWeek).length },
    { label: '지연', value: late, tone: late ? 'error' : undefined },
  ]
  return { tiles, items: urgent(j, params.list ?? DEFAULTS.list), line: tilesLine(tiles) }
}

export function linearTeam(issues: LinearIssue[], params: LinearParams = {}, now = Date.now()): { tiles: Tile[]; items: Item[]; bars: Bar[]; line: string } {
  const j = judge(issues, params, now)
  const late = j.filter(i => i.overdue).length
  const stale = j.filter(i => i.stale).length
  const tiles: Tile[] = [
    { label: '진행 중', value: j.filter(i => i.started).length },
    { label: '리뷰 대기', value: j.filter(i => i.review).length },
    { label: '지연', value: late, tone: late ? 'error' : undefined },
    { label: '멈춤', value: stale, tone: stale ? 'warning' : undefined },
  ]
  const per = new Map<string, number>()
  for (const i of j) if (i.started || i.review) per.set(i.assignee ?? '(담당 없음)', (per.get(i.assignee ?? '(담당 없음)') ?? 0) + 1)
  const bars = [...per].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value)
  const items = urgent(j, params.list ?? 5, true, i => i.overdue || i.stale)
  return { tiles, items, bars, line: tilesLine(tiles) }
}

export type LinearNotification = {
  type?: string; category?: string; title?: string; subtitle?: string; url?: string; isPriority?: boolean; createdAt?: string
  readAt?: string | null; archivedAt?: string | null; snoozedUntilAt?: string | null
  /** 새 Linear MCP: 안 읽음 여부 · 받은편지함 링크 · 대상(이슈면 identifier) */
  isUnread?: boolean; inboxUrl?: string; subject?: { identifier?: string }
}

function ago(iso: string | undefined, now: number): string {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return ''
  const m = Math.max(0, Math.floor((now - t) / 60_000))
  return m < 60 ? `${m}분 전` : m < 1440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1440)}일 전`
}

/** 내 Linear 알림: 안 읽은 것만. 멘션 · 할당을 칸으로, 우선(isPriority) 먼저 최신순 목록 */
export function linearInbox(list: LinearNotification[], params: LinearParams = {}, now = Date.now()): { tiles: Tile[]; items: Item[]; line: string } {
  const open = list.filter(n => n.isUnread !== false && !n.readAt && !n.archivedAt && !(n.snoozedUntilAt && Date.parse(n.snoozedUntilAt) > now))
  const mention = (n: LinearNotification) => n.category === 'mentions' || /Mention/.test(n.type ?? '')
  const assigned = (n: LinearNotification) => n.type === 'issueAssignedToYou'
  const tiles: Tile[] = [
    { label: '안 읽음', value: open.length },
    { label: '멘션', value: open.filter(mention).length, tone: open.some(mention) ? 'warning' : undefined },
    { label: '할당', value: open.filter(assigned).length },
  ]
  const items = [...open]
    .sort((a, b) => Number(!!b.isPriority) - Number(!!a.isPriority) || Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? ''))
    .slice(0, params.list ?? 5)
    .map(n => ({
      mark: mention(n) ? '@' : assigned(n) ? '→' : '•',
      key: n.subject?.identifier ?? /\/issue\/([A-Z0-9]+-\d+)/.exec(n.url ?? n.inboxUrl ?? '')?.[1] ?? '',
      title: n.title ?? '',
      note: [(n.subtitle ?? '').slice(0, 60), ago(n.createdAt, now)].filter(Boolean).join(' · '),
      url: n.url ?? n.inboxUrl,
      tone: n.isPriority ? 'warning' as const : undefined,
    }))
  const line = open.length === 0 ? '안 읽은 알림 없음' : tiles.filter(t => t.value > 0).map(t => `${t.label} ${t.value}`).join(' · ')
  return { tiles, items, line }
}

export type LinearCycle = { title?: string; name?: string; number?: number; startsAt?: string; endsAt?: string; completedIssueCountHistory?: number[]; issueCountHistory?: number[] }

export function linearCycle(cycles: LinearCycle[], now = Date.now()): { tiles: Tile[]; line: string } | null {
  const c = cycles[0]
  if (!c) return null
  const done = c.completedIssueCountHistory?.at(-1) ?? 0
  const all = c.issueCountHistory?.at(-1) ?? 0
  const left = c.endsAt ? Math.max(0, Math.ceil((Date.parse(c.endsAt) - now) / DAY)) : 0
  const tiles: Tile[] = [{ label: '완료', value: done }, { label: '전체', value: all }, { label: '남은 날', value: left }]
  return { tiles, line: `${c.title ?? c.name ?? (c.number ? `사이클 ${c.number}` : '사이클')} · 완료 ${done}/${all} · ${left}일 남음` }
}

// 5. MCP 결과에서 JSON 꺼내기: 구조화 결과가 있으면 그것, 없으면 첫 text 블록
export function mcpJson(result: { content: unknown[]; structuredContent?: unknown }): unknown {
  if (result.structuredContent !== undefined) return result.structuredContent
  const text = result.content.find((c): c is { type: 'text'; text: string } =>
    !!c && typeof c === 'object' && (c as { type?: unknown }).type === 'text')
  return text ? JSON.parse(text.text) : null
}

// 6. 기억 검색 결과 → 줄
export type Recalled = { text: string; when?: string }
export function recallLines(json: unknown, max = 8): Recalled[] {
  const rows = (json as { results?: unknown } | null)?.results
  if (!Array.isArray(rows)) return []
  const seen = new Set<string>()
  const out: Recalled[] = []
  for (const r of rows as { text?: unknown; mentioned_at?: unknown }[]) {
    if (typeof r?.text !== 'string') continue
    const text = r.text.split(' | ')[0]!.trim()
    if (!text || seen.has(text)) continue
    seen.add(text)
    out.push({ text, when: typeof r.mentioned_at === 'string' ? r.mentioned_at.slice(0, 10) : undefined })
    if (out.length >= max) break
  }
  return out
}
