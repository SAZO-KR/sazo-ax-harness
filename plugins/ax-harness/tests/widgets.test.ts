import { expect, test } from 'claude-code/testing'
import type { Catalog, CatalogWidget } from '../types'
import { CATALOG } from '../hooks/catalog'
import { applyEdit, catalogProblems, kstDate, linearCycle, linearInbox, linearNow, linearTeam, recallLines, resolveWidgets, toIssues, toV2 } from '../hooks/widgets'

const DAY = 86_400_000
// 2026-12-16(수) 12:00 KST
const NOW = Date.parse('2026-12-16T03:00:00Z')
const ago = (d: number) => new Date(NOW - d * DAY).toISOString()

const CAT: Catalog = {
  version: 1,
  widgets: [
    { id: 'a', title: 'A', summary: 'a', audience: 'all', default: true, kind: 'memory', place: ['pane'] },
    { id: 'b', title: 'B', summary: 'b', audience: 'all', default: true, kind: 'linear-now', connector: 'linear', params: { list: 3 }, place: ['pane', 'band'] },
    { id: 'c', title: 'C', summary: 'c', audience: 'lead', kind: 'linear-team', connector: 'linear', place: ['pane'] },
  ],
}

test('회사 위젯 목록: 플러그인에 든 목록이 검사를 통과한다 (읽기 도구만 · 스크립트 없음 · connector 로만)', () => {
  const catalog = CATALOG
  expect(catalogProblems(catalog, ['linear'])).toEqual([])
  expect(catalog.widgets.filter(w => w.default).map(w => w.id)).toEqual(['linear-now', 'linear-inbox', 'linear-cycle', 'memory'])
})

test('회사 위젯 목록 검사: 쓰기 도구 · command · 서버 이름 · 모르는 커넥터를 잡는다', () => {
  const bad = { version: 1, widgets: [
    { id: 'x', title: 'X', summary: 's', audience: 'all', kind: 'mcp', connector: 'linear', tool: 'save_issue' },
    { id: 'y', title: 'Y', summary: 's', audience: 'all', kind: 'bars', command: ['sh'] },
    { id: 'z', title: 'Z', summary: 's', audience: 'all', kind: 'mcp', server: 'claude.ai Linear', connector: 'nope', tool: 'list_issues' },
  ] as CatalogWidget[] } as Catalog
  const p = catalogProblems(bad, ['linear'])
  expect(p).toContain('x: 읽기 도구가 아니다 (save_issue)')
  expect(p).toContain('y: 회사 목록엔 command 를 둘 수 없다')
  expect(p).toContain('z: 서버 이름 대신 connector 를 쓴다')
  expect(p).toContain('z: 연결 목록에 없는 connector nope')
})

test('배치: view.json 이 없으면 회사 기본, 있으면 use 로 가져오고 order 순', () => {
  expect(resolveWidgets(null, CAT).map(r => r.spec.id)).toEqual(['a', 'b'])
  const r = resolveWidgets({ version: 2, widgets: [
    { id: 'b', use: 'b', kind: 'linear-now', order: 2, place: ['pane'], params: { list: 5 } },
    { id: 'mine', kind: 'text', command: ['echo'], order: 1 },
    { id: 'gone', use: 'gone', kind: 'text', order: 3 },
  ] }, CAT)
  expect(r.map(x => x.spec.id)).toEqual(['mine', 'b', 'gone'])
  expect(r[1]!.spec.place).toEqual(['pane']) // 개인 배치가 이긴다
  expect(r[1]!.spec.params).toEqual({ list: 5 })
  expect(r[1]!.spec.connector).toBe('linear') // 정의는 목록에서
  expect(r[2]!.missing).toMatch(/회사 위젯 목록에 없는/)
  expect(r[0]!.spec.collapsed).toBe(undefined)
})

test('버전 1 파일: 직접 만든 위젯은 예전처럼 접힌 채, 편집하면 버전 2 로', () => {
  const v1 = { widgets: [{ id: 'old', kind: 'mcp' as const, server: 's', tool: 'list_issues' }] }
  expect(resolveWidgets(v1, CAT)[0]!.spec.collapsed).toBe(true)
  const v2 = toV2(v1, CAT)
  expect(v2.version).toBe(2)
  expect(v2.widgets![0]).toMatchObject({ id: 'old', collapsed: true, order: 1 })
  expect(toV2(null, CAT).widgets).toEqual([{ id: 'a', use: 'a', kind: 'memory', order: 1 }, { id: 'b', use: 'b', kind: 'linear-now', order: 2 }])
})

test('편집: 순서 · 빼기 · 추가 · 띠 · 접기', () => {
  let v = toV2(null, CAT)
  v = applyEdit(v, { op: 'move', key: 'b', by: -1 })
  expect(v.widgets!.map(w => `${w.id}${w.order}`)).toEqual(['b1', 'a2'])
  v = applyEdit(v, { op: 'move', key: 'b', by: -1 }) // 맨 위에서 더 못 올라간다
  expect(v.widgets!.map(w => w.id)).toEqual(['b', 'a'])
  v = applyEdit(v, { op: 'add', widget: CAT.widgets[2]! })
  v = applyEdit(v, { op: 'add', widget: CAT.widgets[2]! }) // 두 번 넣지 않는다
  expect(v.widgets!.map(w => w.id)).toEqual(['b', 'a', 'c'])
  v = applyEdit(v, { op: 'band', key: 'c', on: true, current: ['pane'] })
  expect(v.widgets![2]!.place).toEqual(['pane', 'band'])
  v = applyEdit(v, { op: 'band', key: 'c', on: false, current: ['pane', 'band'] })
  expect(v.widgets![2]!.place).toEqual(['pane'])
  v = applyEdit(v, { op: 'collapse', key: 'a', collapsed: true })
  expect(v.widgets![1]!.collapsed).toBe(true)
  v = applyEdit(v, { op: 'remove', key: 'b' })
  expect(v.widgets!.map(w => `${w.id}${w.order}`)).toEqual(['a1', 'c2'])
})

const ISSUES = [
  { id: 'DEV-1', title: '지연된 일', url: 'u1', status: 'In Progress', statusType: 'started', dueDate: '2026-12-15', startedAt: ago(2) },
  { id: 'DEV-2', title: '오래 멈춘 일', status: 'In Progress', statusType: 'started', startedAt: ago(6), assignee: '가' },
  { id: 'DEV-3', title: '이번 주 마감', status: 'Todo', statusType: 'unstarted', dueDate: '2026-12-18' },
  { id: 'DEV-4', title: '리뷰 중', status: 'In Review', statusType: 'started', updatedAt: ago(1), assignee: '나' },
  { id: 'DEV-5', title: '막 시작', status: 'In Progress', statusType: 'started', startedAt: ago(1), assignee: '가' },
  { id: 'DEV-6', title: '끝남', status: 'Done', statusType: 'completed', dueDate: '2026-12-01' },
  { id: 'DEV-7', title: '다음 주 마감', status: 'Todo', statusType: 'unstarted', dueDate: '2026-12-22' },
]

test('내 Linear · 지금: 숫자 칸 넷, 급한 순 3줄, 0 인 칸은 한 줄에서 뺀다', () => {
  expect(kstDate(NOW)).toBe('2026-12-16')
  const r = linearNow(ISSUES, { list: 3 }, NOW)
  expect(r.tiles).toEqual([
    { label: '진행 중', value: 3 },
    { label: '리뷰 대기', value: 1 },
    { label: '이번 주 마감', value: 1 },
    { label: '지연', value: 1, tone: 'error' },
  ])
  expect(r.items.map(i => `${i.mark} ${i.key} ${i.note}`)).toEqual([
    '⚠ DEV-1 마감 어제 지남',
    '⏰ DEV-3 마감 2일 남음',
    '⏸ DEV-2 진행 6일째',
  ])
  expect(r.items[0]!.url).toBe('u1')
  expect(r.line).toBe('진행 3 · 리뷰 1 · 이번 주 마감 1 · ⚠ 지연 1')
  expect(linearNow([], {}, NOW).line).toBe('급한 일 없음')
})

test('리뷰 상태 이름은 설정값, 리뷰 3일이면 멈춤', () => {
  const r = linearNow([{ id: 'R', title: 'r', status: 'Review', statusType: 'started', updatedAt: ago(3) }], { review_states: ['Review'] }, NOW)
  expect(r.tiles[1]!.value).toBe(1)
  expect(r.items[0]!.note).toBe('리뷰 3일째')
  expect(r.items[0]!.mark).toBe('⏸')
})

test('팀 Linear: 지연 · 멈춤만 담당자와 함께, 사람별 진행 막대', () => {
  const r = linearTeam(ISSUES, {}, NOW)
  expect(r.tiles.map(t => `${t.label} ${t.value}`)).toEqual(['진행 중 3', '리뷰 대기 1', '지연 1', '멈춤 1'])
  expect(r.items.map(i => i.key)).toEqual(['DEV-1', 'DEV-2'])
  expect(r.items[1]!.note).toBe('가 · 진행 6일째')
  expect(r.bars).toEqual([{ label: '가', value: 2 }, { label: '(담당 없음)', value: 1 }, { label: '나', value: 1 }])
})

test('이번 사이클: 마지막 기록의 완료/전체와 남은 날', () => {
  const r = linearCycle([{ title: 'DEV Cycle 33', endsAt: '2026-12-20T15:00:00.000Z', completedIssueCountHistory: [0, 1, 4], issueCountHistory: [30, 32, 32] }], NOW)
  expect(r!.tiles).toEqual([{ label: '완료', value: 4 }, { label: '전체', value: 32 }, { label: '남은 날', value: 5 }])
  expect(r!.line).toBe('DEV Cycle 33 · 완료 4/32 · 5일 남음')
  expect(linearCycle([], NOW)).toBe(null)
})

test('기억 검색 결과: 본문만, 같은 문장은 한 번', () => {
  const lines = recallLines({ results: [
    { text: '결론부터 말한다. | Involving: K | 소통', mentioned_at: '2026-12-11T09:29:31Z' },
    { text: '결론부터 말한다.', mentioned_at: '2026-12-11T09:29:31Z' },
    { text: '다른 사실' },
    { nope: 1 },
  ] })
  expect(lines).toEqual([{ text: '결론부터 말한다.', when: '2026-12-11' }, { text: '다른 사실', when: undefined }])
  expect(recallLines(null)).toEqual([])
})

test('내 Linear 알림: 안 읽은 것만, 멘션 · 할당 칸, 우선 먼저 최신순', () => {
  const now = Date.parse('2026-12-16T03:00:00Z')
  const r = linearInbox([
    { type: 'issueCommentMention', category: 'mentions', title: '프로토타입 공유', subtitle: 'bokyeong.seo mentioned you', url: 'https://linear.app/sazo/issue/OS-771/x', isPriority: true, createdAt: '2026-12-15T04:22:33Z', readAt: null },
    { type: 'issueAssignedToYou', title: '컬렉션 API', url: 'https://linear.app/sazo/issue/OS-165/y', createdAt: '2026-12-16T01:00:00Z', readAt: null },
    { type: 'issueStatusChanged', title: '읽은 것', createdAt: '2026-12-16T02:00:00Z', readAt: '2026-12-16T02:10:00Z' },
  ], { list: 5 }, now)
  expect(r.tiles.map(t => [t.label, t.value])).toEqual([['안 읽음', 2], ['멘션', 1], ['할당', 1]])
  expect(r.items.map(i => `${i.mark} ${i.key}`)).toEqual(['@ OS-771', '→ OS-165'])
  expect(r.items[0]!.note).toBe('bokyeong.seo mentioned you · 22시간 전')
  expect(r.line).toBe('안 읽음 2 · 멘션 1 · 할당 1')
  expect(linearInbox([], {}, now).line).toBe('안 읽은 알림 없음')
})

// 2026-12-22 실측: 새 Linear MCP(ListIssues · ListInboxNotifications · ListCycles) 응답 모양
test('새 Linear 응답: 담당자 객체는 이름으로, 목록엔 UUID 대신 SHOP-47 같은 키', () => {
  const issues = toIssues({ totalCount: 1, issues: [
    { id: '24b1adea-ea6e-4842-a680-27d708d68b2b', identifier: 'SHOP-47', title: '쿠폰 재배분', status: 'In Progress', statusType: 'started', startedAt: ago(6), updatedAt: ago(6), assignee: { id: 'u1', name: '방기준' } },
    { id: 'x', identifier: 'BE-1', title: '담당 없음', status: 'Todo', statusType: 'unstarted', assignee: null },
  ] })
  expect(issues[0]!.assignee).toBe('방기준')
  expect(issues[1]!.assignee).toBe(null)
  expect(toIssues(null)).toEqual([])
  const t = linearTeam(issues, {}, NOW)
  expect(t.items[0]!.key).toBe('SHOP-47')
  expect(t.bars).toEqual([{ label: '방기준', value: 1 }])
})

test('새 Linear 알림: isUnread · 받은편지함 링크 · 대상 키', () => {
  const r = linearInbox([
    { type: 'issueStatusChanged', category: 'statusChanges', title: '시간대별 쿠폰', isUnread: true, createdAt: ago(1), inboxUrl: 'https://linear.app/x/issue/SHOP-58/notification/1', subject: { identifier: 'SHOP-58' } },
    { type: 'issueMention', category: 'mentions', title: '읽은 멘션', isUnread: false, createdAt: ago(1) },
  ], {}, NOW)
  expect(r.tiles[0]).toEqual({ label: '안 읽음', value: 1 })
  expect(r.items[0]).toMatchObject({ key: 'SHOP-58', url: 'https://linear.app/x/issue/SHOP-58/notification/1' })
})

test('새 Linear 사이클: 제목 대신 name', () => {
  expect(linearCycle([{ name: '12월 2주', endsAt: new Date(NOW + 3 * DAY).toISOString(), completedIssueCountHistory: [1, 4], issueCountHistory: [9, 10] }], NOW)?.line).toBe('12월 2주 · 완료 4/10 · 3일 남음')
})
