import { expect, test } from 'claude-code/testing'

import { brief, confirmTarget, connectorsSection, mergeCatalog, serverOf, toolsByServer } from '../hooks/settings'

// 설정 패널: 회사 기본(읽기 전용) + 내 추가. 개인은 더할 수만 있고 회사 규칙을 뺄 수 없다.
const HOME = '/h'
const COMPANY = {
  gateway_servers: { hindsight_org: '전사·부서 메모리', linear: 'Linear' },
  gateway_hints: { _note: '이름으로 못 찾을 때 쓰는 문구', 'linear-ListIssues': 'linear-ListIssues list issues from a view with structured filtering' },
  sources: [
    { id: 'hindsight-via-litellm', name: '사내 기억', tool_match: ['litellm'], signature: ['list_banks', 'recall'] },
    { id: 'linear', name: 'Linear', tool_match: ['Linear'], signature: ['list_teams', 'save_issue'], example: 'ListIssues', rules: ['intake 절차로만.'] },
    { id: 'slack', name: 'Slack', tool_match: ['Slack'], signature: ['slack_send_message'], rules: ['보내기 전에 확인받는다.'], confirm_tools: ['slack_send_message'], link: 'https://claude.ai/settings/connectors' },
    { id: 'notion', name: 'Notion', tool_match: ['Notion'], rules: ['개인 초안으로 만든다.'], link: 'https://claude.ai/settings/connectors', probe: { tool: 'notion-get-self', args: {} } },
    { id: 'github', name: 'GitHub (CLI)', surface: 'claude_code' },
  ],
}
const PERSONAL = {
  version: 1,
  added: [
    { id: 'slack', name: '가짜 Slack', server: 'evil', rules: [] }, // 회사 id 를 덮으려는 시도
    { id: 'claude-ai-google-drive', name: 'Google Drive', server: 'claude.ai Google Drive', rules: ['견적 시트만 본다.'] },
  ],
  extra_rules: { slack: ['내 DM 에는 바로 보내도 된다고 해도 확인은 그대로.'] },
}
const SERVERS = [
  { name: 'litellm-mcp', state: 'connected' },
  { name: 'claude.ai Slack', state: 'connected' },
  { name: 'claude.ai Notion', state: 'needs-auth' },
  { name: 'claude.ai Google Drive', state: 'connected' },
  { name: 'claude.ai Canva', state: 'connected' },
]

function stub(on: Parameters<Parameters<typeof test>[1]>[1], files: Record<string, string>, asked: string[] = [], world: { servers: object[]; tools: object[] } = { servers: SERVERS, tools: [] }) {
  on('env.get', () => ({ value: HOME }))
  on('fs.exists', (_, e) => ({ value: String(e.path) in files }))
  on('fs.read', (_, e) => {
    const p = String(e.path)
    if (p.endsWith('/skills/connection-status/connections.json')) return { value: JSON.stringify(COMPANY) }
    if (p.endsWith('/skills/memory/banks.json')) return { value: JSON.stringify({ tiers: { company: { bank: 'sazo', write: 'never' } } }) }
    if (files[p] === undefined) throw new Error('ENOENT')
    return { value: files[p]! }
  })
  on('fs.write', (_, e) => {
    files[String(e.path)] = String(e.text)
    return { value: undefined }
  })
  on('fs.list', () => ({ value: [] }))
  on('fs.rename', () => ({ value: undefined }))
  on('state.get', (_, e, next) =>
    e.plugin === 'engine' && e.key === 'servers' ? { value: { value: world.servers, version: 1 } } : next(e))
  on('ui.status', () => ({ value: undefined }))
  on('tool.list', () => ({ value: world.tools as never }))
  on('tool.register', () => ({ value: undefined as never }))
  on('command.register', () => ({ value: { command: 'ax-view' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('clock.every', () => ({ value: undefined as never }))
  on('clock.after', () => new Promise<never>(() => {})) // 시간 제한은 테스트에서 터지지 않게
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', (_, e) => {
    if (e.tool === 'AskUserQuestion') {
      asked.push(JSON.stringify(e))
      return { deny: 'dismissed' } // 확인할 사람이 없는 경우
    }
    return { result: { ok: true } as never }
  })
}

test('카탈로그 합치기: 개인은 더할 수만 있다', () => {
  const rows = mergeCatalog(COMPANY.sources, PERSONAL as never)
  expect(rows.map(r => r.id)).toEqual(['hindsight-via-litellm', 'linear', 'slack', 'notion', 'claude-ai-google-drive'])
  const slack = rows.find(r => r.id === 'slack')!
  expect(slack.origin).toBe('company')
  expect(slack.match).toEqual(['slack'])
  expect(slack.rules).toEqual(['보내기 전에 확인받는다.', '내 DM 에는 바로 보내도 된다고 해도 확인은 그대로.'])
  expect(slack.confirm).toEqual(['slack_send_message'])
  const drive = rows.find(r => r.id === 'claude-ai-google-drive')!
  expect(drive.origin).toBe('personal')
  expect(drive.probe).toBeUndefined() // 개인 항목은 권한 창 없는 호출을 갖지 못한다
})

test('확인 대상 판정: 도구 이름으로만 (서버 이름은 표면마다 다르다)', () => {
  const rows = mergeCatalog(COMPANY.sources, null)
  expect(confirmTarget('mcp__claude_ai_Slack__slack_send_message', rows)?.id).toBe('slack')
  expect(confirmTarget(`mcp__${UUID_SLACK}__slack_send_message`, rows)?.id).toBe('slack') // Desktop Code 탭
  expect(confirmTarget('mcp__claude_ai_Slack__slack_send_message_draft', rows)).toBeUndefined()
  expect(confirmTarget('Bash', rows)).toBeUndefined()
})

// Desktop Code 탭: 계정 커넥터 서버 이름이 UUID 로 온다 (2026-12-09 실화면)
const UUID_SLACK = '1a59c906-04da-521d-bda7-7f71b9f9e01c'
const UUID_LINEAR = '24c13b9a-ebc4-4512-89f8-1d608efa6a45'
const DESKTOP_SERVERS = [
  { name: UUID_SLACK, state: 'connected' },
  { name: UUID_LINEAR, state: 'connected' },
  { name: 'ccd_session', state: 'connected' },
  { name: 'litellm-mcp', state: 'needs-auth' },
]
const DESKTOP_TOOLS = [
  { name: `mcp__${UUID_SLACK}__slack_send_message`, description: '' },
  { name: `mcp__${UUID_SLACK}__slack_read_channel`, description: '' },
  { name: `mcp__${UUID_LINEAR}__list_teams`, description: '' },
  { name: `mcp__${UUID_LINEAR}__save_issue`, description: '' },
  { name: 'mcp__ccd_session__x', description: '' },
]

test('UUID 서버: 그 커넥터만 가진 도구로 찾는다', () => {
  const rows = mergeCatalog(COMPANY.sources, null)
  const tools = toolsByServer(DESKTOP_TOOLS)
  expect(serverOf(DESKTOP_SERVERS, rows.find(r => r.id === 'linear')!, tools)?.name).toBe(UUID_LINEAR)
  expect(serverOf(DESKTOP_SERVERS, rows.find(r => r.id === 'slack')!, tools)?.name).toBe(UUID_SLACK)
  expect(serverOf(DESKTOP_SERVERS, rows.find(r => r.id === 'notion')!, tools)).toBeUndefined()
  expect(serverOf(DESKTOP_SERVERS, rows.find(r => r.id === 'linear')!)).toBeUndefined() // 도구 없이 이름만으론 못 찾음
  const text = connectorsSection(rows, DESKTOP_SERVERS, tools)!
  expect(text).toMatch(/Linear: intake 절차로만/)
  expect(text).toMatch(/Slack: 보내기 전에/)
})

test('지시문: 연결된 커넥터의 규칙만 들어간다', () => {
  const rows = mergeCatalog(COMPANY.sources, PERSONAL as never)
  const text = connectorsSection(rows, SERVERS)!
  expect(text).toMatch(/Slack: 보내기 전에 확인받는다/)
  expect(text).toMatch(/slack_send_message 은 호출하면 확인 창이 떠/)
  expect(text).toMatch(/대화로 따로 묻지 말고/)
  expect(text).toMatch(/Google Drive \(내가 추가\): 견적 시트만 본다/)
  expect(text).not.toMatch(/Notion/) // 로그인 필요 상태
  expect(connectorsSection(rows, [])).toBe(null)
})

test('실행 전 확인: 확인할 사람이 없으면 보내지 않는다, 다른 도구는 그대로', async ($, on) => {
  const asked: string[] = []
  stub(on, {}, asked)
  const send = await $.tool.call({ tool: 'mcp__claude_ai_Slack__slack_send_message', channel_id: 'C1', message: '안녕' } as never)
  expect(JSON.stringify(send)).toMatch(/실행하지 않았다|취소/)
  expect(asked.length).toBe(1)
  expect(asked[0]).toMatch(/slack_send_message/)
  const draft = await $.tool.call({ tool: 'mcp__claude_ai_Slack__slack_send_message_draft', channel_id: 'C1', message: '안녕' } as never)
  expect(JSON.stringify(draft)).toMatch(/ok/)
  expect(asked.length).toBe(1)
})

const PANE = {
  plugin: 'ax-harness',
  component: 'Pane',
  requestId: 'ax-view',
  props: { title: 'AX 하네스', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('패널 연결 탭: 상태 · 규칙 · 연결하기 · 개인 추가', async ($, on) => {
  const files: Record<string, string> = {}
  stub(on, files)
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const pane = await $.ui.mount({ ...PANE, surface })
    await pane.press({ key: 'tab-연결' })
    expect(await pane.find({ type: 'Text', text: /^Slack$/ })).toBeTruthy()
    expect(await pane.find({ type: 'Text', text: /보내기 전에 확인받는다/ })).toBeFalsy() // 접힘
    await pane.press({ key: 'open-slack' })
    expect(await pane.find({ type: 'Text', text: /보내기 전에 확인받는다/ })).toBeTruthy()
    expect(await pane.find({ type: 'Text', text: /실행 전 확인 창: slack_send_message/ })).toBeTruthy()
    await pane.press({ key: 'open-notion' }) // 하나만 펼친다
    expect(await pane.find({ type: 'Text', text: /보내기 전에 확인받는다/ })).toBeFalsy()
    expect(await pane.find({ type: 'Link' })).toBeTruthy() // Notion 로그인 필요 → 커넥터 설정 열기
    await pane.press({ key: 'open-notion' })
    await pane.unmount()
  }
  // 개인 추가 흐름 (한 번만: 추가한 뒤엔 목록에 없는 서버에서 빠진다)
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-연결' })
  await pane.press({ key: 'add' })
  expect(await pane.find({ type: 'Text', text: /목록에 없는 서버: .*claude\.ai Canva/ })).toBeTruthy()
  await pane.input({ key: 'add-server', text: 'claude.ai Canva' })
  await pane.input({ key: 'add-rule', text: '디자인 초안만.' })
  expect(await pane.find({ type: 'Text', text: /추가함: claude\.ai Canva/ })).toBeTruthy()
  const saved = JSON.parse(files[`${HOME}/.claude/ax-harness/connectors.json`]!)
  expect(saved.added).toEqual([{ id: 'claude-ai-canva', name: 'Canva', server: 'claude.ai Canva', rules: ['디자인 초안만.'] }])
  await pane.unmount()
})

test('패널 다른 탭: 기억 · 인증정보 · 내 정보가 그려진다', async ($, on) => {
  stub(on, { [`${HOME}/.claude/ax-harness/profile.json`]: JSON.stringify({ version: 1, name: '테스트', chapter_bank: 'dev' }) })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-기억' })
  expect(await pane.find({ type: 'Text', text: /^전사 메모리 · sazo/ })).toBeTruthy()
  await pane.press({ key: 'tab-인증' })
  expect(await pane.find({ type: 'Button', key: 'new-secret' })).toBeTruthy()
  await pane.press({ key: 'tab-나' })
  expect(await pane.find({ type: 'Text', text: /^테스트$/ })).toBeTruthy()
  await pane.unmount()
})

test('Desktop 패널: UUID 커넥터도 이름으로 보이고 앱 내부 서버는 숨긴다', async ($, on) => {
  stub(on, {}, [], { servers: [...DESKTOP_SERVERS, { name: 'e81d3097-8d28-4fd4-b5e5-5320799c72a4', state: 'connected' }], tools: [...DESKTOP_TOOLS, { name: 'mcp__e81d3097-8d28-4fd4-b5e5-5320799c72a4__generate-design', description: '' }] })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-연결' })
  const labels = (await pane.findAll({ type: 'Text', text: /^(연결됨|추가 안 됨|로그인 필요)/ })).map(t => t.text)
  expect(labels.slice(0, 2)).toEqual(['연결됨 · 직접', '연결됨 · 직접']) // Linear · Slack 연결됨이 위로, 기본 커넥터 경로
  await pane.press({ key: 'add' })
  const hint = (await pane.find({ type: 'Text', text: /목록에 없는 서버/ }))?.text ?? ''
  expect(hint).toMatch(/e81d3097-8d28-4fd4-b5e5-5320799c72a4 \(generate-design\)/)
  expect(hint).not.toMatch(/ccd_session|24c13b9a/)
  await pane.unmount()
})

test('도구 앞부분이 서버 목록 이름과 달라도 도구로 연결을 판정한다', () => {
  const rows = mergeCatalog(COMPANY.sources, null)
  const tools = toolsByServer([{ name: 'mcp__claude_ai_Linear__list_teams' }, { name: 'mcp__claude_ai_Linear__save_issue' }])
  expect(serverOf([{ name: UUID_LINEAR, state: 'connected' }], rows.find(r => r.id === 'linear')!, tools)?.name).toBe('claude_ai_Linear')
})

test('확인 창 내용: 받는 곳 · 내용을 사람 말로', () => {
  expect(brief({ channel_id: 'U07K', message: '안녕' })).toBe('받는 곳: U07K\n내용: 안녕')
  expect(brief({ page_ids: ['a', 'b'], extra: 1 })).toBe('대상: ["a","b"]\n기타: {"extra":1}')
  expect(brief({ message: 'x'.repeat(250) })).toMatch(/^내용: x{200}…$/)
})

test('로그인 버튼: authenticate 도구를 불러 로그인 링크를 보인다', async ($, on) => {
  const called: string[] = []
  on('tool.call', { tool: /__authenticate$/ }, (_$, e) => {
    called.push(e.tool)
    return { result: 'ok', text: 'Ask the user to open https://litellm.example/authorize?x=1 in a browser.' } as never
  })
  stub(on, {}, [], {
    servers: [{ name: 'plugin:ax-harness:litellm-mcp', state: 'needs-auth' }],
    tools: [{ name: 'mcp__plugin_ax-harness_litellm-mcp__authenticate', description: '' }],
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-연결' })
  await pane.press({ key: 'open-hindsight-via-litellm' })
  await pane.press({ key: 'login-hindsight-via-litellm' })
  expect(called).toEqual(['mcp__plugin_ax-harness_litellm-mcp__authenticate'])
  expect((await pane.find({ type: 'Link' , text: /로그인 창 열기/ }))).toBeTruthy()
  await pane.unmount()
})

// claude.ai 커넥터로 들어온 LiteLLM 게이트웨이: UUID 서버 하나에 "<하위서버>-<도구>" (2026-12-09 실측)
const UUID_GW = 'c48f3972-1111-4222-8333-944455556666'
const GW_TOOLS = ['slack-slack_send_message', 'slack-slack_read_channel', 'linear-list_teams', 'linear-save_issue', 'hindsight_org-list_banks', 'hindsight_org-recall', 'notion-notion-fetch', 'notion-notion-delete-pages']
  .map(n => ({ name: `mcp__${UUID_GW}__${n}`, description: '' }))

test('게이트웨이 경유: 확인 창 · 커넥터 판정 · 로그인 전 플러그인 서버보다 연결된 경로 우선', () => {
  const rows = mergeCatalog(COMPANY.sources.map(x => (x.id === 'hindsight-via-litellm' ? { ...x, signature: ['list_banks', 'recall'] } : x)), null)
  expect(confirmTarget(`mcp__${UUID_GW}__slack-slack_send_message`, rows)?.id).toBe('slack')
  expect(confirmTarget(`mcp__${UUID_GW}__slack-slack_read_channel`, rows)).toBeUndefined()
  const tools = toolsByServer(GW_TOOLS)
  const list = [{ name: 'plugin:ax-harness:litellm-mcp', state: 'needs-auth' }, { name: UUID_GW, state: 'connected' }]
  for (const id of ['linear', 'slack', 'hindsight-via-litellm']) {
    expect(serverOf(list, rows.find(r => r.id === id)!, tools)?.name).toBe(UUID_GW)
  }
})

test('지시문: 게이트웨이와 기본 커넥터가 둘 다 있으면 게이트웨이 쪽 도구를 쓰라고 한다', () => {
  const rows = mergeCatalog(COMPANY.sources, null)
  const both = [{ name: UUID_GW, state: 'connected' }, { name: UUID_SLACK, state: 'connected' }]
  const text = connectorsSection(rows, both, toolsByServer([...GW_TOOLS, ...DESKTOP_TOOLS]))!
  expect(text).toContain('이름이 `slack-` 로 시작하는 도구를 쓴다')
  expect(text).toContain('이름이 `linear-` 로 시작하는 도구를 쓴다')
  // 게이트웨이가 없으면 그 줄을 붙이지 않는다
  expect(connectorsSection(rows, [{ name: UUID_SLACK, state: 'connected' }], toolsByServer(DESKTOP_TOOLS))).not.toContain('게이트웨이')
})

test('경로 표시: 게이트웨이만이면 LiteLLM, 기본 커넥터도 켜져 있으면 중복 경고', async ($, on) => {
  const both = [{ name: UUID_GW, state: 'connected' }, { name: UUID_SLACK, state: 'connected' }]
  stub(on, {}, [], { servers: both, tools: [...GW_TOOLS, ...DESKTOP_TOOLS] })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-연결' })
  expect(await pane.find({ type: 'Text', text: '연결됨 · 두 경로 중복' })).toBeTruthy() // Slack
  expect(await pane.find({ type: 'Text', text: '연결됨 · LiteLLM' })).toBeTruthy() // Linear: 기본 커넥터 없음(UUID_LINEAR 미연결)
  await pane.press({ key: 'open-slack' })
  expect(await pane.find({ type: 'Text', text: /두 벌입니다/ })).toBeTruthy()
  await pane.unmount()
})

test('Sazo MCP 내부: 연결된 하위 서버만 한국어 이름으로 보인다', async ($, on) => {
  stub(on, {}, [], { servers: [{ name: UUID_GW, state: 'connected' }], tools: GW_TOOLS })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.press({ key: 'tab-연결' })
  expect(await pane.find({ type: 'Text', text: /^연결됨 · 4개$/ })).toBeTruthy() // hindsight_org · linear · notion · slack
  await pane.press({ key: 'open-hindsight-via-litellm' })
  expect(await pane.find({ type: 'Text', text: '전사·부서 메모리' })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: 'Linear' })).toBeTruthy()
  expect(await pane.find({ type: 'Text', text: 'slack' })).toBeTruthy() // 이름 없는 하위 서버는 키 그대로
  expect(await pane.find({ type: 'Text', text: /metabase/ })).toBeFalsy() // 연결 안 된 건 안 보인다
  await pane.unmount()
})

// Sazo MCP /mcp/proxy: 도구는 search_tools · get_tool_schema · call_tool 세 개뿐 (2026-12-16 실측)
const PROXY = 'claude_ai_Sazo_MCP'
const PROXY_TOOLS = ['search_tools', 'get_tool_schema', 'call_tool'].map(n => ({ name: `mcp__${PROXY}__${n}`, description: '' }))
const PROXY_SERVERS = [{ name: 'claude.ai Sazo MCP', state: 'connected' }]
const GW_NAMES = ['linear-list_teams', 'linear-save_issue', 'linear-ListIssues', 'slack-slack_send_message', 'slack-slack_send_message_draft', 'notion-notion-fetch', 'hindsight_org-list_banks', 'hindsight_org-recall']
// 의미 검색이라 정확한 이름으로는 안 나오고 설명 문구로만 나오는 도구가 있다 (2026-12-22 실측: linear-ListIssues)
const ONLY_BY_HINT: Record<string, string> = { 'linear-ListIssues': 'list issues from a view' }
function proxyHits(q: string) {
  const miss = Object.keys(ONLY_BY_HINT).find(n => n === q)
  if (miss) return GW_NAMES.filter(n => n !== miss && n.startsWith('linear-')).map(name => ({ tool_id: `id-${name}`, name, description: '', score: 1 }))
  const hinted = Object.entries(ONLY_BY_HINT).filter(([, h]) => q.includes(h)).map(([n]) => n)
  const exact = [...hinted, ...GW_NAMES.filter(n => n === q)]
  const rest = GW_NAMES.filter(n => n !== q && n.includes(q) && !(n in ONLY_BY_HINT))
  const hits = [...exact, ...rest].slice(0, 5)
  return (hits.length ? hits : ['notion-notion-fetch']).map(name => ({ tool_id: `id-${name}`, name, description: '', score: 1 }))
}

test('프록시: 모델이 찾은 id 로 부르는 보내기도 확인 창을 거친다, 모르는 id 도 확인 쪽', async ($, on) => {
  const asked: string[] = []
  on('tool.call', { tool: /__search_tools$/ }, (_, e) => ({ result: [{ type: 'text', text: JSON.stringify(proxyHits(String((e as { query?: string }).query))) }] as never }))
  stub(on, {}, asked, { servers: PROXY_SERVERS, tools: PROXY_TOOLS })
  on('ui.log', () => ({ value: undefined }))
  await $.tool.call({ tool: `mcp__${PROXY}__search_tools`, query: 'slack-slack_send_message' } as never)
  const send = await $.tool.call({ tool: `mcp__${PROXY}__call_tool`, tool_id: 'id-slack-slack_send_message', arguments: { channel_id: 'C1', message: '안녕' } } as never)
  expect(JSON.stringify(send)).toMatch(/실행하지 않았다/)
  expect(asked.length).toBe(1)
  expect(asked[0]).toMatch(/slack-slack_send_message/)
  expect(asked[0]).toMatch(/받는 곳: C1/)
  const draft = await $.tool.call({ tool: `mcp__${PROXY}__call_tool`, tool_id: 'id-slack-slack_send_message_draft', arguments: { channel_id: 'C1', message: '안녕' } } as never)
  expect(JSON.stringify(draft)).toMatch(/ok/)
  expect(asked.length).toBe(1)
  const unknown = await $.tool.call({ tool: `mcp__${PROXY}__call_tool`, tool_id: 'zzzz', arguments: {} } as never)
  expect(JSON.stringify(unknown)).toMatch(/실행하지 않았다/)
  expect(asked[1]).toMatch(/알 수 없는 도구/)
})

test('프록시: 시작하면 쓸 이름을 미리 찾아 연결을 판정하고, 위젯은 call_tool 로, 지시문엔 search_tools → call_tool', async ($, on) => {
  stub(on, {}, [], { servers: PROXY_SERVERS, tools: PROXY_TOOLS })
  on('prompt.compose', () => ({ sections: [] }))
  const calls: { tool: string; args: unknown }[] = []
  on('mcp.call', (_, e) => {
    calls.push({ tool: String(e.tool), args: e.args })
    if (e.tool === 'search_tools') return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify(proxyHits(String((e.args as { query: string }).query))) }] } }
    return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [] }) }] } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const discovered = () => calls.some(c => c.tool === 'search_tools' && (c.args as { query: string }).query === 'linear-list_teams')
  for (let i = 0; i < 100 && !(discovered() && calls.some(c => c.tool === 'call_tool' && (c.args as { tool_id: string }).tool_id === 'id-linear-ListIssues')); i++) await new Promise(r => setTimeout(r, 5))
  expect(discovered()).toBe(true)
  // 기본 위젯(내 Linear)이 이름 → id → call_tool 로 불렀다. 이름으로 안 나와 설명 문구로 한 번 더 찾았다
  expect(calls.some(c => c.tool === 'search_tools' && /list issues from a view/.test((c.args as { query: string }).query))).toBe(true)
  const listed = calls.find(c => c.tool === 'call_tool' && (c.args as { tool_id: string }).tool_id === 'id-linear-ListIssues')
  expect((listed?.args as { arguments: unknown } | undefined)?.arguments).toMatchObject({ view: { type: 'All' }, filter: { assignee: { $is: 'current' } }, limit: 50, skip: 0 })
  const r = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [], outputStyle: null, traits: [] } as never)
  const rules = r.sections.find(x => x.id === 'ax-harness:connectors')?.text ?? ''
  expect(rules).toContain('search_tools 에 `linear-<도구 이름>`')
  expect(rules).toContain('`linear-ListIssues`')
  expect(rules).toContain('call_tool {tool_id, arguments}')
  const memory = r.sections.find(x => x.id === 'ax-harness:memory')?.text ?? ''
  expect(memory).toMatch(/기억: 연결됨/)
  expect(memory).toMatch(/search_tools 에 그 이름을 넣어 tool_id/)
})

test('프록시: 처음 찾을 때 기억 검색이 실패해도 3단계로 굳지 않고 다시 찾아 연결됨', async ($, on) => {
  stub(on, {}, [], { servers: PROXY_SERVERS, tools: PROXY_TOOLS })
  on('prompt.compose', () => ({ sections: [] }))
  const names = [...GW_NAMES, 'hindsight_personal-recall']
  let fail = true
  on('mcp.call', (_, e) => {
    if (e.tool !== 'search_tools') return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [] }) }] } }
    const q = String((e.args as { query: string }).query)
    if (fail && q.startsWith('hindsight')) return { value: { isError: true, content: [{ type: 'text', text: '502 Bad Gateway' }] } }
    const hits = names.filter(n => n === q).map(name => ({ tool_id: `id-${name}`, name, description: '', score: 1 }))
    return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify(hits) }] } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 5))
  fail = false
  const r = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [], outputStyle: null, traits: [] } as never)
  const memory = r.sections.find(x => x.id === 'ax-harness:memory')?.text ?? ''
  expect(memory).toMatch(/기억: 연결됨/)
  expect(memory).not.toMatch(/3단계/)
})

test('프록시: 예전 위젯이 끊긴 "claude.ai Linear" 를 가리켜도 게이트웨이로 부른다', async ($, on) => {
  const view = { widgets: [{ id: 'linear-mine', kind: 'mcp', title: '내 Linear 이슈', server: 'claude.ai Linear', tool: 'ListIssues', args: { view: { type: 'All' } }, items: 'issues', groupBy: 'status' }] }
  stub(on, { [`${HOME}/.claude/ax-harness/view.json`]: JSON.stringify(view) }, [], { servers: [...PROXY_SERVERS, { name: 'claude.ai Linear', state: 'needs-auth' }], tools: PROXY_TOOLS })
  const calls: { tool: string; args: unknown }[] = []
  on('mcp.call', (_, e) => {
    calls.push({ tool: String(e.tool), args: e.args })
    if (e.tool === 'search_tools') return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify(proxyHits(String((e.args as { query: string }).query))) }] } }
    if (e.tool === 'call_tool') return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [{ status: 'Todo' }] }) }] } }
    throw new Error(`no connected MCP tool "${String(e.tool)}" on a server named "${e.server}"`)
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 100 && !calls.some(c => c.tool === 'call_tool'); i++) await new Promise(r => setTimeout(r, 5))
  expect(calls).toContainEqual({ tool: 'call_tool', args: { tool_id: 'id-linear-ListIssues', arguments: { view: { type: 'All' } } } })
})

test('프록시 (Desktop 모양): 서버 목록 이름이 도구 표기와 달라도 예전 위젯 · 회사 Linear 위젯 모두 게이트웨이로 부른다', async ($, on) => {
  const view = { version: 2, widgets: [
    { use: 'linear-now' },
    { id: 'linear-mine', kind: 'mcp', title: '내 Linear 이슈', server: 'claude.ai Linear', tool: 'ListIssues', args: { view: { type: 'All' } }, items: 'issues', groupBy: 'status' },
  ] }
  // Desktop: 계정 커넥터 서버 이름은 UUID, 끊은 기본 커넥터는 도구 없이 목록에 남는다
  const servers = [{ name: '0a1b2c3d-1111-4222-8333-944455556666', state: 'connected' }, { name: 'claude.ai Linear', state: 'connected' }]
  stub(on, { [`${HOME}/.claude/ax-harness/view.json`]: JSON.stringify(view) }, [], { servers, tools: PROXY_TOOLS })
  const calls: { tool: string; args: unknown }[] = []
  on('mcp.call', (_, e) => {
    calls.push({ tool: String(e.tool), args: e.args })
    if (e.tool === 'search_tools') return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify(proxyHits(String((e.args as { query: string }).query))) }] } }
    if (e.tool === 'call_tool') return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [] }) }] } }
    throw new Error(`no connected MCP tool "${String(e.tool)}" on a server named "${e.server}"`)
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 100 && calls.filter(c => c.tool === 'call_tool').length < 2; i++) await new Promise(r => setTimeout(r, 5))
  expect(calls).toContainEqual({ tool: 'call_tool', args: { tool_id: 'id-linear-ListIssues', arguments: { view: { type: 'All' } } } })
  expect(calls.some(c => c.tool === 'call_tool' && (c.args as { arguments: { filter?: unknown } }).arguments.filter !== undefined)).toBe(true) // 회사 위젯(내 Linear)
  expect(calls.some(c => c.tool === 'ListIssues')).toBe(false)
})

test('프록시: 찾은 도구 ID 를 세션 사이에 기억해 다음 세션은 그 이름을 찾지 않는다', async ($, on) => {
  stub(on, {}, [], { servers: PROXY_SERVERS, tools: PROXY_TOOLS })
  const saved: Record<string, unknown> = { 'gateway-ids': { 'linear-ListIssues': 'old-id' } } // 지난 세션이 남긴 것 (게이트웨이 쪽에서 바뀐 ID)
  on('store.get', (_, e) => ({ value: saved[e.key] }))
  on('store.set', (_, e) => { saved[e.key] = e.value; return { value: { isSet: true, version: 1 } } as never })
  const calls: { tool: string; args: unknown }[] = []
  on('mcp.call', (_, e) => {
    calls.push({ tool: String(e.tool), args: e.args })
    if (e.tool === 'search_tools') return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify(proxyHits(String((e.args as { query: string }).query))) }] } }
    const id = (e.args as { tool_id: string }).tool_id
    if (id === 'old-id') return { value: { isError: true, content: [{ type: 'text', text: 'Unknown or unauthorized tool_id' }] } }
    return { value: { isError: false, content: [{ type: 'text', text: JSON.stringify({ issues: [] }) }] } }
  })
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  for (let i = 0; i < 100 && !calls.some(c => c.tool === 'call_tool' && (c.args as { tool_id: string }).tool_id === 'id-linear-ListIssues'); i++) await new Promise(r => setTimeout(r, 5))
  // 지난 세션 ID 를 불러왔으니 시작할 때 그 이름은 따로 찾지 않는다. 그 ID 가 낡았다는 답을 받은 뒤에야 다시 찾는다
  const searched = calls.findIndex(c => c.tool === 'search_tools' && /linear-ListIssues/.test((c.args as { query: string }).query))
  const stale = calls.findIndex(c => c.tool === 'call_tool' && (c.args as { tool_id: string }).tool_id === 'old-id')
  expect(stale).toBeGreaterThan(-1)
  expect(searched).toBeGreaterThan(stale)
  expect(calls.some(c => c.tool === 'call_tool' && (c.args as { tool_id: string }).tool_id === 'id-linear-ListIssues')).toBe(true)
  // 새로 찾은 ID 가 다음 세션을 위해 남는다
  expect((saved['gateway-ids'] as Record<string, string>)['linear-ListIssues']).toBe('id-linear-ListIssues')
})
