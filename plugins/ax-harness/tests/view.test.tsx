import { expect, test } from 'claude-code/testing'

/** 화면 갱신은 세션 시작을 막지 않고 뒤에서 돈다 → 끝날 때까지 기다린다 */
const settled = async () => { for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 5)) }

// 엔진 자리에 선 훅들: 세션 상태를 흉내 낸다.
// 지금 기준 계정 상태 = litellm 연결됨 · hindsight 도구 0개 (2단계).
function stubEngine(
  on: Parameters<Parameters<typeof test>[1]>[1],
  opts: { view?: object; hindsightTools?: number; tools?: string[]; written?: Record<string, string>; servers?: object[] } = {},
) {
  const written = opts.written ?? {}
  on('env.get', () => ({ value: '/home/t' }))
  const VIEW = '/home/t/.claude/ax-harness/view.json'
  on('fs.exists', (_, e) => ({ value: String(e.path).endsWith('view.json') && (!!opts.view || VIEW in written) }))
  on('fs.read', (_, e, next) => {
    if (String(e.path).endsWith('connections.json')) return { value: JSON.stringify({ sources: [LINEAR] }) }
    if (String(e.path).endsWith('view.json')) return { value: written[VIEW] ?? JSON.stringify(opts.view) }
    if (String(e.path).endsWith('banks.json')) {
      return { value: JSON.stringify({ tiers: { company: { server_match: 'hindsight_org', bank: 'sazo', use_when: '전사 정책', write: 'never' }, sensitive: { server_match: 'hindsight_sensitive', bank: '권한 있는 bank', write: 'never' } } }) }
    }
    if (String(e.path) in written) return { value: written[String(e.path)]! }
    throw new Error('ENOENT')
  })
  on('fs.write', (_, e) => {
    written[String(e.path)] = String(e.text)
    return { value: undefined }
  })
  on('fs.rename', (_, e) => {
    written[String(e.to)] = written[String(e.from)] ?? ''
    return { value: undefined }
  })
  on('state.get', (_, e, next) =>
    e.plugin === 'engine' && e.key === 'servers'
      ? { value: { value: opts.servers ?? [
          { name: 'litellm-mcp', scope: 'user', state: 'connected' },
          { name: 'claude.ai Linear', scope: 'claude.ai', state: 'connected' },
          { name: 'claude.ai Gmail', scope: 'claude.ai', state: 'needs-auth' },
        ], version: 1 } }
      : next(e),
  )
  on('ui.status', () => ({ value: undefined }))
  on('tool.list', () => ({
    value: opts.tools?.map(name => ({ name, description: '' }))
      ?? Array.from({ length: opts.hindsightTools ?? 0 }, (_, i) => ({ name: `mcp__litellm-mcp__hindsight_personal-recall_${i}`, description: '' })),
  }))
  on('command.register', () => ({ value: { command: 'ax-view' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: undefined as never }))
  on('clock.after', () => new Promise<never>(() => {})) // 시간 제한은 테스트에서 터지지 않게
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  return written
}

// 회사 커넥터 목록 중 Linear 한 줄 (위젯이 connector id 로 서버를 찾는다)
const LINEAR = { id: 'linear', name: 'Linear', tool_match: ['Linear', 'linear'], signature: ['list_teams', 'save_issue'] }

const PANE = {
  plugin: 'ax-harness',
  component: 'Pane',
  requestId: 'ax-view',
  props: { title: 'AX 하네스', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
} as const

test('시작 직후 붙는 중 · 실패 · 지난 오류는 "확인 필요" 가 아니라 "연결 확인 중" 으로 보인다', async ($, on) => {
  // 지난 세션 화면 파일에 오류가 남아 있고, 커넥터는 아직 붙는 중(실패로 잠깐 보이는 것 포함)
  const old = { version: 1, memory: '기억: 연결 실패', display: { status: true, band: true, pane: true }, updatedAt: 1, widgets: [
    { id: 'linear-mine', title: '내 Linear 이슈', kind: 'mcp', line: '', bars: [], error: 'Linear list_issues 실패', collectedAt: 1, collector: 'x' },
  ] }
  stubEngine(on, {
    written: { '/home/t/.claude/ax-harness/snapshot.json': JSON.stringify(old) },
    servers: [{ name: 'litellm-mcp', scope: 'user', state: 'failed' }, { name: 'claude.ai Linear', scope: 'claude.ai', state: 'pending' }],
    tools: [],
  })
  on('mcp.call', () => ({ value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [] }) }] } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settled()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Button', text: /확인 필요/ })).toBeFalsy()
  expect(await pane.find({ type: 'Text', text: /실패/ })).toBeFalsy()
  expect((await pane.find({ type: 'Text', text: /연결 확인 중/ }))?.text).toMatch(/사내 기억/)
  await pane.unmount()
  const band = await $.ui.mount({ plugin: 'ax-harness', component: 'AbovePrompt', surface: 'desktop', props: { hasSurvey: false, isCollapsed: false, isLoading: false } })
  expect(await band.find({ type: 'Text', text: /확인/ })).toBeFalsy()
  await band.unmount()
})

test('2단계 상태가 패널·띠에 모든 표면에서 보인다', { timeoutMs: 15_000 }, async ($, on) => { // 표면 4종 × 2번 그려 CI 에서 5초를 넘긴다
  stubEngine(on)
  on('mcp.call', () => ({ value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [{ status: 'Todo' }] }) }] } })) // 기본 Linear 위젯
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settled()

  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    expect((await pane.find({ type: 'Text', text: /2단계/ }))?.text).toBe('2단계 · 조직 그룹 필요') // 확인 필요 그룹
    expect(await pane.find({ type: 'Button', text: /확인 필요 1/ })).toBeTruthy()
    expect(await pane.find({ type: 'Text', text: /MCP/ })).toBeFalsy() // 내부 정보는 현황에 안 올린다
    await pane.unmount()

    const band = await $.ui.mount({ plugin: 'ax-harness', component: 'AbovePrompt', surface, props: { hasSurvey: false, isCollapsed: false, isLoading: false } })
    expect(await band.find({ type: 'Text', text: /^AX$/ })).toBeTruthy()
    expect((await band.find({ type: 'Text', text: /확인/ }))?.text).toBe('⚠ 확인 1') // 문제는 개수만
    expect(await band.find({ type: 'Text', text: /MCP/ })).toBeFalsy() // 내부 정보는 띠에 안 올린다
    await band.unmount()
  }
})

test('mcp 위젯: Linear 결과를 상태별로 세고 snapshot.json 에 쓴다', async ($, on) => {
  const written = stubEngine(on, {
    view: { widgets: [{ id: 'linear', title: '내 이슈', kind: 'mcp', server: 'claude.ai Linear', tool: 'list_issues', args: { assignee: 'me' }, items: 'issues', groupBy: 'status' }] },
  })
  on('mcp.call', () => ({
    value: {
      isError: false,
      content: [{ type: 'text', text: JSON.stringify({ issues: [{ status: 'Todo' }, { status: 'Todo' }, { status: 'Done' }] }) }],
    },
  }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await settled()

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Button', text: /▸ 이슈/ })).toBeTruthy() // 기본 접힘, "내 " 뗀 짧은 제목
  expect(await pane.find({ type: 'Box', text: 'Todo 2' })).toBeFalsy()
  await pane.press({ key: 'sec-linear' })
  expect(await pane.find({ type: 'Box', text: 'Todo 2' })).toBeTruthy() // Progress 막대 (표면이 Box 로 풀어 그림)
  await pane.unmount()

  const snap = JSON.parse(written['/home/t/.claude/ax-harness/snapshot.json'] ?? 'null')
  expect(snap.widgets[0].bars).toEqual([{ label: 'Todo', value: 2 }, { label: 'Done', value: 1 }])
  expect(snap.widgets[0].collector).toBe('claude-code')
})

test('지시문: 2단계면 추측 금지 안내, 연결되면 bank 안내', async ($, on) => {
  stubEngine(on)
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'x', scope: 'shared' as const }] }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await settled()
  const r = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as never)
  const sec = r.sections.find(s => s.id === 'ax-harness:memory')
  expect(sec?.text).toMatch(/2단계/)
  expect(sec?.text).toMatch(/connection-status/)
})

test('지시문: 연결되면 memory 스킬과 bank 안내', async ($, on) => {
  stubEngine(on, { hindsightTools: 4 })
  on('prompt.compose', () => ({ sections: [] }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await settled()
  const r = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['terminal'], tools: [], outputStyle: null, traits: [] } as never)
  const sec = r.sections.find(s => s.id === 'ax-harness:memory')
  expect(sec?.text).toMatch(/연결됨 · 도구 4/)
  expect(sec?.text).toMatch(/company: hindsight_org · sazo — 전사 정책 \(쓰기: never\)/)
  expect(sec?.text).toMatch(/교정 · 결정 · 작업 상태 변화가 나오면 개인 메모리에 남길 한 줄/)
  expect(sec?.text).toMatch(/본문\(초안·문서·로그\)은 올리지 않고 결론과 위치만/)
  expect(sec?.text).toMatch(/hindsight_personal 의 retain/)
  expect(sec?.text).toMatch(/Claude Code 파일 메모리\(memory\/ 폴더의 md 파일\)에 쓰지 않는다/)  // 연결 판정 전에 만들어져도 게이트웨이 부르는 법은 늘 들어간다
  expect(r.sections.find(s => s.id === 'ax-harness:gateway')?.text).toMatch(/search_tools 에 <하위서버>-<도구> 이름[\s\S]*한 번 더 찾는다/)
})

test('현황: 상위 3개만, 더보기로 나머지', async ($, on) => {
  stubEngine(on, { view: { widgets: [{ id: 'c', title: '커밋 (레포별)', kind: 'mcp', server: 'claude.ai Linear', tool: 'list_issues', args: {}, items: 'issues', groupBy: 'status' }] } })
  on('mcp.call', () => ({ value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: ['a', 'a', 'b', 'c', 'd', 'e'].map(status => ({ status })) }) }] } }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await settled()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'sec-c' })
  expect(await pane.findAll({ type: 'Box', text: /^[a-e] \d$/ })).toHaveLength(3)
  await pane.press({ key: 'more-c' })
  expect(await pane.findAll({ type: 'Box', text: /^[a-e] \d$/ })).toHaveLength(5)
  expect(await pane.find({ type: 'Text', text: /^6$/ })).toBeTruthy() // 합계
  await pane.unmount()
})

test('회사 기본 배치: 내 Linear 숫자 칸 · 급한 목록이 패널에, 숫자 한 줄이 띠에', async ($, on) => {
  stubEngine(on)
  const due = new Date(Date.now() - 2 * 86_400_000 + 9 * 3_600_000).toISOString().slice(0, 10)
  on('mcp.call', (_, e) => ({ value: { isError: false, content: [{ type: 'text', text: JSON.stringify(
    String(e.tool).endsWith('ListIssues')
      ? { issues: [
        { id: '9d0c6f3a-0000-4000-8000-000000000009', identifier: 'DEV-9', title: '결제 재시도', assignee: { id: 'u1', name: '나' }, url: 'https://linear.app/x', status: 'In Progress', statusType: 'started', dueDate: due, startedAt: new Date().toISOString() },
        { id: 'DEV-8', title: '주문 API', status: 'In Progress', statusType: 'started', startedAt: new Date().toISOString() },
      ] }
      : [],
  ) }] } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settled()

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Button', text: '▾ Linear · 지금' })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: '지연' })).toBeTruthy()
  expect(await pane.find({ type: 'Link', text: 'DEV-9 결제 재시도' })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: '마감 2일 지남' })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: /Linear 팀을 정하면/ })).toBeTruthy() // 사이클: 팀 모르면 경고 대신 안내
  await pane.unmount()

  const band = await $.ui.mount({ plugin: 'ax-harness', component: 'AbovePrompt', surface: 'desktop', props: { hasSurvey: false, isCollapsed: false, isLoading: false } })
  expect((await band.find({ type: 'Text', text: /Linear/ }))?.text).toBe('Linear 진행 2 · ⚠ 지연 1')
  await band.unmount()
})

test('패널 편집: ↓ 로 순서, ⋯ 빼기, + 위젯 추가 — view.json 버전 2 로 쓴다', async ($, on) => {
  const written = stubEngine(on)
  on('mcp.call', () => ({ value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [] }) }] } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settled()
  const VIEW = '/home/t/.claude/ax-harness/view.json'
  const ids = () => (JSON.parse(written[VIEW]!).widgets as { id: string }[]).map(w => w.id)

  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await pane.find({ type: 'Button', key: 'up-linear-now' })).toBeFalsy() // 맨 위는 ↑ 없음
  await pane.press({ key: 'down-linear-now' })
  expect(JSON.parse(written[VIEW]!).version).toBe(2)
  expect(ids()).toEqual(['linear-inbox', 'linear-now', 'linear-cycle', 'memory'])

  await pane.press({ key: 'menu-memory' })
  await pane.press({ key: 'rm-memory' })
  expect(ids()).toEqual(['linear-inbox', 'linear-now', 'linear-cycle'])

  await pane.press({ key: 'pick' })
  expect(await pane.find({ type: 'Text', text: /팀 Linear · 지금/ })).toBeTruthy()
  await pane.press({ key: 'addbtn-linear-team' })
  expect(ids()).toEqual(['linear-inbox', 'linear-now', 'linear-cycle', 'linear-team'])
  await pane.unmount()
})

test('기억 탭: 검색어를 넣으면 개인 bank recall 로 찾아 보여 준다 (읽기만)', async ($, on) => {
  stubEngine(on, { tools: ['mcp__litellm-mcp__hindsight_personal-recall'] })
  const calls: unknown[] = []
  on('mcp.call', (_, e) => {
    calls.push({ server: e.server, tool: e.tool, args: e.args })
    if (String(e.tool).includes('hindsight')) {
      return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ results: [{ text: '결론부터 말한다. | 소통', mentioned_at: '2026-12-11T00:00:00Z' }] }) }] } }
    }
    return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [] }) }] } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settled()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-기억' })
  await pane.input({ key: 'memory-query', text: '결론', kind: 'submit' })
  expect(calls).toContainEqual({ server: 'litellm-mcp', tool: 'hindsight_personal-recall', args: { query: '결론', max_tokens: 2048 } })
  expect(await pane.find({ type: 'Text', text: '결론부터 말한다.' })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: '2026-12-11' })).toBeTruthy()
  await pane.unmount()
})

test('기억 탭: 전사는 hindsight_org 에 sazo bank 로, 민감은 권한이 있을 때만 보이고 보이는 bank 로 찾는다', async ($, on) => {
  stubEngine(on, { tools: ['mcp__litellm-mcp__hindsight_org-recall', 'mcp__litellm-mcp__hindsight_sensitive-recall', 'mcp__litellm-mcp__hindsight_sensitive-list_banks'] })
  const calls: unknown[] = []
  on('mcp.call', (_, e) => {
    calls.push({ tool: e.tool, args: e.args })
    if (String(e.tool).endsWith('list_banks')) return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ banks: [{ bank_id: 'leaders' }] }) }] } }
    return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ results: [] }) }] } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settled()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-기억' })
  await pane.press({ key: 'tier-company' })
  await pane.input({ key: 'memory-query', text: '정책', kind: 'submit' })
  expect(calls).toContainEqual({ tool: 'hindsight_org-recall', args: { query: '정책', max_tokens: 2048, bank_id: 'sazo' } })
  await pane.press({ key: 'tier-sensitive' })
  await pane.input({ key: 'memory-query', text: '보상', kind: 'submit' })
  expect(calls).toContainEqual({ tool: 'hindsight_sensitive-recall', args: { query: '보상', max_tokens: 2048, bank_id: 'leaders' } })
  await pane.unmount()
})

test('기억 탭: 민감 기억 도구가 없으면 민감 버튼을 내지 않는다', async ($, on) => {
  stubEngine(on, { tools: ['mcp__litellm-mcp__hindsight_personal-recall'] })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await settled()
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-기억' })
  expect(await pane.find({ key: 'tier-sensitive' })).toBeFalsy()
  expect(await pane.find({ key: 'tier-company' })).toBeTruthy()
  await pane.unmount()
})
