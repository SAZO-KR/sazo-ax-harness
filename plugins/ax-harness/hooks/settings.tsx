import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { ConnectorRow, ConnectorSource, PersonalConnectors, PaneSettings, Profile, SecretEntry, SecretForm, SecretRecipe } from '../types'
import { fillStep, loadRecipes, loadRegistry, nextStep, removeSecret, setSecret } from './secret'
import type { FormStep } from './secret'
import { callVia, discover, gatewayState, hitsFromResult, nameOfId, proxyKey, remember, sameServer } from './gateway'
import { mcpJson, recallLines } from './widgets'

// 설정 패널: 회사 기본(읽기 전용) + 내 추가.
//
// - 연결: 회사 커넥터 카탈로그(skills/connection-status/connections.json) + 개인 추가(~/.claude/ax-harness/connectors.json)
//   상태 표시 · [확인](읽기 도구) · [연결하기] 링크 · 연결된 커넥터의 규칙을 지시문에 · confirm_tools 실행 전 확인 창
// - 기억 · 인증정보 · 내 정보: 이미 있는 파일을 보여 주고, 바꾸는 일은 버튼 또는 대화로
// 규칙 합치기: 개인은 규칙을 더할 수만 있고 회사 규칙을 뺄 수 없다.

const DIR = '.claude/ax-harness'
export const TABS = ['현황', '연결', '기억', '인증', '나'] as const

export const settings = atom({ plugin: 'ax-harness', key: 'settings' } as const, { tab: '현황', probes: {} } as PaneSettings, { shape: 'settings-1' })

type Server = { name: string; state: string }

// 1. 카탈로그 합치기 (순수 함수)
export function mergeCatalog(company: ConnectorSource[], personal: PersonalConnectors | null): ConnectorRow[] {
  const rows: ConnectorRow[] = company
    .filter(s => (s.tool_match?.length ?? 0) > 0)
    .map(s => ({
      id: s.id,
      name: s.name,
      origin: 'company' as const,
      match: s.tool_match!.map(m => m.toLowerCase()),
      signature: s.signature ?? [],
      example: s.example,
      rules: [...(s.rules ?? []), ...(personal?.extra_rules?.[s.id] ?? [])],
      confirm: s.confirm_tools ?? [],
      link: s.link,
      guide: s.connect?.claude_app,
      probe: s.probe?.tool ? { tool: s.probe.tool, args: s.probe.args ?? {} } : undefined,
    }))
  const taken = new Set(rows.map(r => r.id))
  for (const a of personal?.added ?? []) {
    if (taken.has(a.id) || !a.server) continue // 회사 항목을 같은 id 로 덮지 못한다
    rows.push({ id: a.id, name: a.name, origin: 'personal', match: [a.server.toLowerCase()], signature: [], rules: a.rules ?? [], confirm: [] })
  }
  return rows
}

// 2. 서버 상태 판정
// 이름으로 먼저 찾고(CLI: "claude.ai Linear"), 안 되면 그 커넥터만 가진 도구로 찾는다
// (Desktop Code 탭은 계정 커넥터 서버 이름을 UUID 로 준다. 2026-12-09 실화면)
export type ToolsByServer = Map<string, Set<string>>

export function toolsByServer(tools: { name: string }[]): ToolsByServer {
  const map: ToolsByServer = new Map()
  for (const t of tools) {
    const m = /^mcp__(.+?)__(.+)$/.exec(t.name)
    if (!m) continue
    const key = m[1]! // 원래 표기 그대로 ($.mcp.call 에 쓴다)
    if (!map.has(key)) map.set(key, new Set())
    map.get(key)!.add(m[2]!)
    // LiteLLM 게이트웨이는 "<하위서버>-<도구>" 로 내놓는다 (slack-slack_send_message). 뒤쪽 이름도 같이 담는다
    const inner = /^[a-z0-9_]+-(.+)$/i.exec(m[2]!)
    if (inner) map.get(key)!.add(inner[1]!)
  }
  return map
}

export function toolsOf(tools: ToolsByServer, server: string): Set<string> {
  const n = server.toLowerCase()
  for (const [key, own] of tools) {
    const k = key.toLowerCase()
    if (k === n || k === n.replace(/[^a-z0-9_-]/g, '_')) return own
  }
  return new Set()
}

/** 이 항목이 연결된 경로들 (LiteLLM 게이트웨이 · claude.ai 기본 커넥터 등). 둘 이상이면 같은 도구가 두 벌 */
export function connectedPaths(servers: Server[], row: ConnectorRow, tools: ToolsByServer): { name: string; gateway: boolean }[] {
  if (row.signature.length === 0) return []
  return servers
    .filter(s => s.state === 'connected')
    .filter(s => { const own = toolsOf(tools, s.name); return row.signature.every(t => own.has(t)) })
    .map(s => ({ name: s.name, gateway: [...toolsOf(tools, s.name)].some(t => /^hindsight_/i.test(t)) }))
}

export function serverOf(servers: Server[], row: ConnectorRow, tools: ToolsByServer = new Map()): Server | undefined {
  // 이름이 맞는 서버와 도구 서명이 맞는 서버를 모두 모아 연결된 것을 먼저 고른다
  // (예: 플러그인 litellm-mcp 는 로그인 전인데 claude.ai 커넥터로 들어온 게이트웨이는 연결됨)
  const byName = servers.filter(s => row.match.some(m => s.name.toLowerCase().includes(m)))
  const bySig = row.signature.length === 0 ? []
    : servers.filter(s => { const own = toolsOf(tools, s.name); return row.signature.every(t => own.has(t)) })
  const all = [...byName, ...bySig]
  const best = all.find(s => s.state === 'connected') ?? all[0]
  if (best) return best
  // 서버 목록 이름과 도구 이름 앞부분이 다르게 오는 표면 대비: 도구 앞부분으로 찾으면 연결된 것으로 본다
  // ($.mcp.call 은 도구 이름 쪽 표기도 받는다)
  for (const [key, own] of tools) {
    if (row.match.some(m => key.toLowerCase().includes(m)) || (row.signature.length > 0 && row.signature.every(t => own.has(t)))) {
      return { name: key, state: 'connected' }
    }
  }
  return undefined
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HIDDEN = /^(ccd_|plugin:|ax-harness$)/

const STATE: Record<string, string> = {
  connected: '연결됨', 'needs-auth': '로그인 필요', pending: '연결 중', failed: '연결 실패', disabled: '꺼짐',
}
export function stateLabel(server: Server | undefined): string {
  return server ? (STATE[server.state] ?? server.state) : '추가 안 됨'
}

// 3. 확인이 필요한 도구인가: mcp__<서버>__<도구> 의 도구 이름이 같으면 서버 이름과 무관하게 건다
//    (서버 이름은 표면마다 다르다. 같은 이름의 도구가 다른 서버에 있어도 확인 쪽으로 기운다)
export function confirmTarget(tool: string, rows: ConnectorRow[]): ConnectorRow | undefined {
  const m = /^mcp__(.+?)__(.+)$/.exec(tool)
  if (!m) return undefined
  const name = m[2]!
  return rows.find(r => r.confirm.some(c => name === c || name.endsWith(`-${c}`)))
}

// 4. 지시문: 연결된 커넥터의 규칙만
export function connectorsSection(rows: ConnectorRow[], servers: Server[], tools: ToolsByServer = new Map()): string | null {
  const lines: string[] = []
  for (const r of rows) {
    if (serverOf(servers, r, tools)?.state !== 'connected' || r.rules.length === 0) continue
    lines.push(`- ${r.name}${r.origin === 'personal' ? ' (내가 추가)' : ''}: ${r.rules.join(' ')}`)
    // 게이트웨이와 claude.ai 기본 커넥터에 같은 도구가 있으면 ToolSearch 가 기본 커넥터 쪽을 먼저 내준다 (실측). 회사 기준인 게이트웨이 쪽을 쓰게 한다
    const gw = connectedPaths(servers, r, tools).find(p => p.gateway && [...toolsOf(tools, p.name)].some(t => t.startsWith(`${r.id}-`)))
    if (gw && toolsOf(tools, gw.name).has('call_tool')) {
      // /mcp/proxy: 하위 서버 도구가 이름으로 안 보이고 search_tools → call_tool 로만 부른다
      const ex = r.example ?? r.signature[0]
      const eg = ex ? `\`${r.id}-${ex}\`` : `\`${r.id}-<도구 이름>\``
      lines.push(`  - 회사 기준 경로는 LiteLLM 게이트웨이(${gw.name})다. 이 게이트웨이는 도구를 이름으로 내놓지 않는다: search_tools 에 \`${r.id}-<도구 이름>\`(예: ${eg})을 넣어 tool_id 를 받고, 인자가 헷갈리면 get_tool_schema 로 본 뒤 call_tool {tool_id, arguments} 로 부른다. claude.ai 기본 커넥터에 같은 서비스가 보여도 게이트웨이 쪽을 쓴다.`)
    } else if (gw) {
      lines.push(`  - 회사 기준 경로는 LiteLLM 게이트웨이(${gw.name})다. 같은 도구가 claude.ai 기본 커넥터에도 보이면 게이트웨이 쪽, 이름이 \`${r.id}-\` 로 시작하는 도구를 쓴다. ToolSearch 로 찾을 때도 \`${r.id}-<도구 이름>\` 으로 찾는다.`)
    }
    if (r.confirm.length) lines.push(`  - ${r.confirm.join(', ')} 은 호출하면 확인 창이 떠 사용자가 받는 곳·내용을 보고 고른다. 이 화면에서는 그 창이 확인을 대신하므로 대화로 따로 묻지 말고 내용을 정한 뒤 바로 호출한다. 취소되면 다시 시도하지 않는다.`)
  }
  if (lines.length === 0) return null
  return ['# 연결된 도구 사용 규칙 (ax-harness)', '회사 기본 규칙이며 사용자가 더한 규칙이 붙을 수 있다. 어기지 않는다.', ...lines].join('\n')
}

// 5. 파일 읽기
async function home($: EngineInterface): Promise<string> {
  return `${await $.env.get('HOME')}/${DIR}`
}

async function readJson<T>($: EngineInterface, path: string): Promise<T | null> {
  try {
    return JSON.parse(await $.fs.read(path)) as T
  } catch {
    return null
  }
}

export async function loadRows($: EngineInterface): Promise<ConnectorRow[]> {
  const company = await readJson<{ sources: ConnectorSource[] }>($, `${$.plugin.root}/skills/connection-status/connections.json`)
  const personal = await readJson<PersonalConnectors>($, `${await home($)}/connectors.json`)
  return mergeCatalog(company?.sources ?? [], personal)
}

export async function servers($: EngineInterface): Promise<Server[]> {
  const { value = [] } = await $.state.get({ plugin: 'engine', key: 'servers' })
  return value as Server[]
}

// 위젯 등이 "claude.ai Linear" 처럼 CLI 이름으로 적은 서버를 이 표면의 실제 이름으로 바꾼다
export async function resolveServerName($: EngineInterface, name: string): Promise<string> {
  const list = await servers($)
  // 이름이 맞아도 연결 안 된 서버(끊은 claude.ai Linear 등)면 같은 원천의 연결된 경로(게이트웨이)로 바꾼다
  if (list.some(s => s.name === name && s.state === 'connected')) return name
  const row = (await loadRows($)).find(r => r.match.some(m => name.toLowerCase().includes(m)))
  return (row && serverOf(list, row, await loadTools($))?.name) ?? name
}

/** 이 세션의 도구 이름 + Sazo MCP 프록시에서 찾아 둔 하위 서버 도구 이름(mcp__<프록시>__<하위서버>-<도구> 꼴로) */
export async function allToolNames($: EngineInterface): Promise<string[]> {
  const real = (await $.tool.list()).map(t => t.name)
  const key = proxyKey(real)
  if (!key) return real
  const { ids } = await gatewayState($)
  return [...real, ...Object.keys(ids).map(n => `mcp__${key}__${n}`)]
}

export async function loadTools($: EngineInterface): Promise<ToolsByServer> {
  return toolsByServer((await allToolNames($)).map(name => ({ name })))
}

/** 프록시면 하네스가 판정 · 호출에 쓸 이름을 미리 찾는다 (세션마다 한 번, 서버 목록이 바뀌면 다시) */
export async function ensureDiscovered($: EngineInterface, force = false): Promise<boolean> {
  const key = proxyKey((await $.tool.list()).map(t => t.name))
  if (!key) return false
  const st = await gatewayState($)
  if (!force && st.key === key && st.at) return false
  const cat = await readJson<{ sources: ConnectorSource[]; gateway_servers?: Record<string, string> }>($, `${$.plugin.root}/skills/connection-status/connections.json`)
  const banks = await readJson<{ tiers: Record<string, { server_match?: string }> }>($, `${$.plugin.root}/skills/memory/banks.json`)
  const subs = Object.keys(cat?.gateway_servers ?? {})
  const names: string[] = []
  for (const src of cat?.sources ?? []) {
    if (!subs.includes(src.id)) continue
    for (const t of [...(src.signature ?? []), ...(src.probe?.tool ? [src.probe.tool] : [])]) names.push(`${src.id}-${t}`)
  }
  for (const t of Object.values(banks?.tiers ?? {})) {
    if (t.server_match) names.push(`${t.server_match}-recall`, `${t.server_match}-list_banks`)
  }
  names.push('linear-ListIssues', 'linear-ListTeams', 'linear-ListCycles', 'linear-ListInboxNotifications')
  await discover($, key, names, subs)
  return true
}

/** 서버의 도구 부르기: 그 서버에 그 도구가 실제로 보이면 그대로, 아니면 Sazo MCP 프록시로 이름 → tool_id → call_tool.
 *  서버 이름은 표면마다 다르고(Desktop 은 UUID) 끊긴 커넥터가 목록에 남기도 해서, 이름 판정보다 "도구가 실제로 있나" 로 고른다 */
export async function callMcp($: EngineInterface, server: string, tool: string, args: Record<string, unknown>) {
  const call = await resolveCall($, server, tool)
  const real = (await $.tool.list()).map(t => t.name)
  const has = (srv: string, t: string) => real.some(n => { const m = /^mcp__(.+?)__(.+)$/.exec(n); return !!m && sameServer(srv, m[1]!) && m[2] === t })
  if (has(call.server, call.tool)) return $.mcp.call(call.server, call.tool, args)
  const key = proxyKey(real)
  if (key) {
    // 이미 게이트웨이 이름(<하위서버>-<도구>)이면 그대로, 아니면 서버 이름이 가리키는 원천(claude.ai Linear → linear)을 앞에 붙인다
    const { ids } = await gatewayState($)
    let name = call.tool
    if (!ids[name] && !/^[a-z0-9_]+-/i.test(name)) {
      const row = (await loadRows($)).find(r => r.match.some(m => `${server} ${call.server}`.toLowerCase().includes(m)))
      if (row) name = `${row.id}-${tool}`
    }
    return callVia($, key, name, args)
  }
  return $.mcp.call(call.server, call.tool, args)
}

async function addPersonal($: EngineInterface, server: string, rule: string): Promise<string> {
  const path = `${await home($)}/connectors.json`
  const cur = (await readJson<PersonalConnectors>($, path)) ?? { version: 1 as const, added: [] }
  const id = server.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom'
  if (cur.added.some(a => a.id === id)) return `${server} 는 이미 추가돼 있다`
  const first = [...toolsOf(await loadTools($), server)][0]
  const name = UUID.test(server) ? `커넥터 (${first ?? server.slice(0, 8)})` : server.replace(/^claude\.ai /, '')
  cur.added.push({ id, name, server, rules: rule.trim() ? [rule.trim()] : [] })
  await $.fs.write(path, JSON.stringify(cur, null, 2))
  return `추가함: ${server}`
}

export async function currentTab($: EngineInterface): Promise<string> {
  return (await read($, settings)).tab
}

export async function setTab($: EngineInterface, tab: string): Promise<void> {
  await update($, settings, s => ({ ...s, tab, note: undefined, adding: undefined }))
}

async function note($: EngineInterface, text: string): Promise<void> {
  await update($, settings, s => ({ ...s, note: text }))
}

// Sazo MCP(LiteLLM 게이트웨이) 안에서 지금 연결된 하위 서버: 도구 이름 "<하위서버>-<도구>" 의 앞부분으로 센다.
// 로그인한 하위 서버만 도구가 보인다 (12-09 실측: 로그인 안 한 metabase · sazo_pulse 는 도구 0)
export type GatewaySub = { key: string; label: string; tools?: number }
export async function gatewaySubs($: EngineInterface): Promise<GatewaySub[]> {
  const cat = await readJson<{ gateway_servers?: Record<string, string> }>($, `${$.plugin.root}/skills/connection-status/connections.json`)
  const names = cat?.gateway_servers ?? {}
  const raw = (await allToolNames($)).map(n => /^mcp__(.+?)__(.+)$/.exec(n)).filter((m): m is RegExpExecArray => !!m)
  // 게이트웨이 = hindsight_ 하위 도구를 가진 서버
  const gw = new Set(raw.filter(m => /^hindsight_[a-z]+-/i.test(m[2]!)).map(m => m[1]!))
  const counts = new Map<string, number>()
  for (const m of raw) {
    if (!gw.has(m[1]!)) continue
    const sub = /^([a-z0-9_]+)-/i.exec(m[2]!)?.[1]
    if (sub) counts.set(sub, (counts.get(sub) ?? 0) + 1)
  }
  const order = Object.keys(names)
  // 프록시는 찾아 둔 도구만 알아서 개수가 실제와 다르다 → 개수는 빼고 연결 여부만
  const proxy = proxyKey((await $.tool.list()).map(t => t.name))
  return [...counts]
    .map(([key, tools]) => ({ key, label: names[key] ?? key, tools: proxy ? undefined : tools }))
    .sort((a, b) => (order.indexOf(a.key) + 1 || 99) - (order.indexOf(b.key) + 1 || 99))
}

/** 위젯 호출: 게이트웨이면 도구 이름에 하위 서버 접두가 붙는다 (ListIssues → linear-ListIssues) */
export async function resolveCall($: EngineInterface, server: string, tool: string): Promise<{ server: string; tool: string }> {
  const name = await resolveServerName($, server)
  // 서버 목록 이름("claude.ai Sazo MCP")과 도구 표기("claude_ai_Sazo_MCP")가 달라도 같은 서버로 본다
  const own = (await allToolNames($)).map(n => /^mcp__(.+?)__(.+)$/.exec(n)).filter((m): m is RegExpExecArray => !!m && sameServer(name, m[1]!)).map(m => m[2]!)
  if (own.length === 0 || own.includes(tool)) return { server: name, tool }
  return { server: name, tool: own.find(n => n.endsWith(`-${tool}`)) ?? tool }
}

// 기억 검색 (기억 탭): 계층의 recall 도구를 찾아 읽기만 한다. 서버는 banks.json 의 server_match
// (전사·부서는 같은 hindsight_org 에 bank 만 다르다). 부서는 내 챕터 bank, 회사는 banks.json 의 bank, 민감은 list_banks 에 보이는 bank 전부
type Tier = 'personal' | 'department' | 'company' | 'sensitive'
type BanksFile = { tiers: Record<string, { server_match?: string; bank: string; has?: string; write: string }> }
export async function recallTool($: EngineInterface, tier: string): Promise<{ server: string; prefix: string } | undefined> {
  const banks = await readJson<BanksFile>($, `${$.plugin.root}/skills/memory/banks.json`)
  const match = banks?.tiers[tier]?.server_match ?? `hindsight_${tier}`
  const name = (await allToolNames($)).find(n => n.endsWith(`__${match}-recall`))
  const m = name ? /^mcp__(.+?)__(.+)-recall$/.exec(name) : null
  return m ? { server: m[1]!, prefix: m[2]! } : undefined
}
export async function searchMemory($: EngineInterface, tier: Tier, query: string): Promise<void> {
  const q = query.trim()
  if (!q) return
  await update($, settings, s => ({ ...s, search: { tier, query: q, busy: true } }))
  const done = (patch: Partial<NonNullable<PaneSettings['search']>>) =>
    update($, settings, s => ({ ...s, search: { tier, query: q, ...patch } }))
  try {
    const found = await recallTool($, tier)
    if (!found) return void await done({ error: '이 계층의 기억 도구가 없습니다 (연결 탭 확인)' })
    const { server, prefix } = found
    let bankIds: (string | undefined)[] = [undefined]
    if (tier === 'department') {
      // 프로필의 챕터 bank 가 없으면, bank 목록(내가 볼 수 있는 것만 나온다)에서 회사 bank 를 뺀 것
      let bank = (await readJson<Profile>($, `${await home($)}/profile.json`))?.chapter_bank
      if (!bank) {
        const banks = await readJson<BanksFile>($, `${$.plugin.root}/skills/memory/banks.json`)
        const listed = await callMcp($, server, `${prefix}-list_banks`, {})
        const ids = ((mcpJson(listed as { content: unknown[]; structuredContent?: unknown }) as { banks?: { bank_id: string }[] } | undefined)?.banks ?? []).map(b => b.bank_id)
        bank = ids.find(id => id !== (banks?.tiers.company?.bank ?? 'sazo') && !id.endsWith('-kb'))
      }
      if (!bank) return void await done({ error: '내 챕터 bank 를 찾지 못했습니다 → 나 탭에서 프로필 만들기' })
      bankIds = [bank]
    } else if (tier === 'company') {
      const banks = await readJson<BanksFile>($, `${$.plugin.root}/skills/memory/banks.json`)
      bankIds = [banks?.tiers.company?.bank ?? 'sazo']
    } else if (tier === 'sensitive') {
      const listed = await callMcp($, server, `${prefix}-list_banks`, {})
      const ids = ((mcpJson(listed as { content: unknown[]; structuredContent?: unknown }) as { banks?: { bank_id: string }[] } | undefined)?.banks ?? []).map(b => b.bank_id)
      if (ids.length === 0) return void await done({ error: '볼 수 있는 민감 bank 가 없습니다' })
      bankIds = ids
    }
    const results: { text: string; when?: string }[] = []
    for (const bank of bankIds) {
      const result = await callMcp($, server, `${prefix}-recall`, bank ? { query: q, max_tokens: 2048, bank_id: bank } : { query: q, max_tokens: 2048 })
      if (result.isError) return void await done({ error: '검색 실패' })
      results.push(...recallLines(mcpJson(result as { content: unknown[]; structuredContent?: unknown })))
    }
    await done({ results: results.slice(0, 8) })
  } catch (err) {
    await done({ error: err instanceof Error ? err.message : String(err) })
  }
}

/** 회사 커넥터 id(connections.json) → 지금 이 세션의 서버 이름. 없으면 undefined */
export async function serverForConnector($: EngineInterface, id: string): Promise<string | undefined> {
  const row = (await loadRows($)).find(r => r.id === id)
  return row ? serverOf(await servers($), row, await loadTools($))?.name : undefined
}

// 현황 섹션 펼침 · [더보기] 토글
export async function toggle($: EngineInterface, field: 'expanded' | 'more', id: string): Promise<void> {
  await update($, settings, s => {
    const cur = s[field] ?? []
    return { ...s, [field]: cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id] }
  })
}

/** 패널 상태 고치기 (다른 모듈용) */
export async function patchPane($: EngineInterface, fn: (s: PaneSettings) => PaneSettings): Promise<void> {
  await update($, settings, fn)
}

export async function paneState($: EngineInterface): Promise<PaneSettings> {
  return read($, settings)
}

/** 세션 시작 직후(커넥터가 붙는 중)엔 실패 · 없음도 잠깐 보인다 → 이 동안은 '확인 중' 으로 두고 판정하지 않는다 */
export const GRACE_MS = 60_000
let startedAt = Date.now()
export function markStarted(): void { startedAt = Date.now() }
export function inGrace(): boolean { return Date.now() - startedAt < GRACE_MS }

/** 사용자가 손댈 것: 연결 안 된 회사 커넥터 중 서버가 있는데 안 된 것(로그인 필요 · 실패).
 *  checking: 아직 붙는 중(연결 중, 시작 직후의 실패) — 손댈 것으로 세지 않는다 */
export type Attention = { id: string; name: string; state: string; guide?: string; link?: string; checking?: boolean }
export async function attention($: EngineInterface): Promise<Attention[]> {
  const rows = await loadRows($)
  const list = await servers($)
  const tools = await loadTools($)
  const out: Attention[] = []
  for (const r of rows) {
    const srv = serverOf(list, r, tools)
    if (!srv || srv.state === 'connected' || srv.state === 'disabled') continue
    const checking = srv.state === 'pending' || (srv.state === 'failed' && inGrace())
    out.push({ id: r.id, name: r.name.replace(/\s*\(.*\)$/, ''), state: checking ? '연결 확인 중' : stateLabel(srv), guide: r.guide, link: r.link, checking })
  }
  return out
}

// 6. 탭 그리기 (register.tsx 의 패널이 부른다)
// 꾸밈(테두리 · 배경 · 아이콘)은 Desktop 에서 더해지고, 터미널에서도 글자만으로 읽히게 만든다.
type Els = ReturnType<EngineInterface['ui']['resolve']>

function pathNote(paths: { gateway: boolean }[], id: string): string {
  if (id === 'hindsight-via-litellm' || paths.length === 0) return ''
  if (paths.length > 1) return ' · 두 경로 중복'
  return paths[0]!.gateway ? ' · LiteLLM' : ' · 직접'
}

const TONE: Record<string, string> = { connected: 'success', 'needs-auth': 'warning', pending: 'warning', failed: 'error', disabled: 'inactive' }

/** 탭 줄: 선택된 탭만 primary */
export function renderTabs($: EngineInterface, els: Els, tab: string): RenderChildren {
  const { Box, Button } = els
  return (
    <Box flexDirection="row" flexWrap="nowrap" alignItems="center" gap={1} marginBottom={1}>
      {TABS.map(t => (
        t === tab
          ? <Button key={`tab-${t}`} label={t} variant="primary" onPress={() => void setTab($, t)} />
          : <Button key={`tab-${t}`} plain dimColor label={t} onPress={() => void setTab($, t)} />
      ))}
    </Box>
  )
}

/** 둥근 테두리 카드 + 작은 제목 */
export function card(els: Els, key: string, title: string | null, children: RenderChildren, extra?: RenderChildren): RenderChildren {
  const { Box, Text } = els
  return (
    <Box key={key} flexDirection="column" marginBottom={1}>
      {title || extra ? (
        <Box flexDirection="row" justifyContent="space-between" alignItems="center">
          <Text size="caption" dimColor weight="semibold">{title ?? ''}</Text>
          {extra ?? null}
        </Box>
      ) : null}
      <Box flexDirection="column" borderStyle="round" borderDimColor paddingX={1} rowGap={1}>
        {children}
      </Box>
    </Box>
  )
}

/** 서비스 아이콘: skills/connection-status/icons/<id>.svg 가 있으면 그것, 없으면 머리글자 배지 */
async function loadIcons($: EngineInterface, rows: ConnectorRow[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {}
  for (const r of rows) {
    try {
      out[r.id] = await $.fs.read(`${$.plugin.root}/skills/connection-status/icons/${r.id}.svg`)
    } catch {
      out[r.id] = null
    }
  }
  return out
}

function icon(els: Els, r: ConnectorRow, svg: string | null | undefined): RenderChildren {
  const { Box, Text } = els
  // 터미널에는 Svg 가 없다 → 머리글자 배지
  if (svg && 'Svg' in els) return <els.Svg source={svg} alt={r.name} width={16} height={16} />
  return (
    <Box backgroundColor="subtle" paddingX={1}>
      <Text size="caption" weight="bold">{[...r.name][0]}</Text>
    </Box>
  )
}

export async function renderTab($: EngineInterface, els: Els, tab: string, memory: string): Promise<RenderChildren> {
  const { Box, Text, Button } = els
  const s = await read($, settings)
  const foot = s.note ? <Text size="footnote" dimColor>{s.note}</Text> : null

  if (tab === '연결') {
    const rows = await loadRows($)
    const list = await servers($)
    const tools = await loadTools($)
    const icons = await loadIcons($, rows)
    const subs = await gatewaySubs($)
    const known = new Set(rows.map(r => serverOf(list, r, tools)?.name).filter(Boolean))
    const others = list.filter(x => x.state === 'connected' && !known.has(x.name) && !HIDDEN.test(x.name)).map(x => {
      if (!UUID.test(x.name)) return x.name
      const own = [...toolsOf(tools, x.name)]
      const sample = own.filter(n => !own.some(o => o !== n && o.endsWith(`-${n}`))).slice(0, 2).join(', ') // 게이트웨이 접두 뗀 사본은 빼고
      return `${x.name} (${sample || '도구 없음'})`
    })
    const rank = (r: ConnectorRow) => (serverOf(list, r, tools)?.state === 'connected' ? 0 : 1)
    const item = (r: ConnectorRow) => {
      const srv = serverOf(list, r, tools)
      const on = srv?.state === 'connected'
      const open = s.open === r.id
      const toggle = () => void update($, settings, x => ({ ...x, open: x.open === r.id ? undefined : r.id }))
      return (
        <Box key={r.id} flexDirection="column">
          <Box flexDirection="row" justifyContent="space-between" alignItems="center" gap={1}>
            <Box flexDirection="row" alignItems="center" gap={1} flexShrink={1}>
              {icon(els, r, icons[r.id])}
              <Text weight="medium" wrap="truncate-end">{r.name}</Text>
            </Box>
            <Box flexDirection="row" alignItems="center" gap={1}>
              <Text color={srv ? (TONE[srv.state] ?? 'inactive') : 'inactive'}>{on ? '●' : '○'}</Text>
              <Text size="footnote" dimColor>{stateLabel(srv)}{r.id === 'hindsight-via-litellm' && subs.length ? ` · ${subs.length}개` : pathNote(connectedPaths(list, r, tools), r.id)}</Text>
              <Button key={`open-${r.id}`} plain label={open ? '⌃' : '›'} onPress={toggle} />
            </Box>
          </Box>
          {open ? (
            <Box flexDirection="column" paddingLeft={2} rowGap={0}>
              {r.id === 'hindsight-via-litellm' && subs.length
                ? <Box flexDirection="column">
                  <Text size="footnote" dimColor>연결된 내부 서버 {subs.length}</Text>
                  {subs.map(g => (
                    <Box key={`gw-${g.key}`} flexDirection="row" justifyContent="space-between">
                      <Box flexDirection="row" gap={1}><Text color="success">●</Text><Text size="footnote">{g.label}</Text></Box>
                      {g.tools ? <Text size="footnote" dimColor>도구 {g.tools}</Text> : null}
                    </Box>
                  ))}
                </Box>
                : null}
              {r.rules.map((x, i) => <Text key={`${r.id}-r${i}`} size="footnote" dimColor>· {x}</Text>)}
              {r.confirm.length ? <Text size="footnote" dimColor>· 실행 전 확인 창: {r.confirm.join(', ')}</Text> : null}
              {!on && r.guide ? <Text size="footnote">연결: {r.guide}</Text> : null}
              <Box flexDirection="row" gap={1} alignItems="center">
                {on && r.probe ? <Button key={`probe-${r.id}`} label="동작 확인" onPress={() => void probe($, r, srv!.name)} /> : null}
                {srv?.state === 'needs-auth' && !r.link ? <Button key={`login-${r.id}`} variant="primary" label="로그인" onPress={() => void login($, r)} /> : null}
                {r.link ? <els.Link href={r.link} label={on ? '연결 관리 (해제)' : '커넥터 설정 열기'} /> : null}
              </Box>
              {s.probes[r.id]?.startsWith('login:')
                ? <Box flexDirection="column"><els.Link href={s.probes[r.id]!.slice(6)} label="→ 로그인 창 열기 (회사 Google 계정)" /><Text size="footnote" dimColor>로그인을 마치면 잠시 뒤 연결됨으로 바뀝니다.</Text></Box>
                : s.probes[r.id] ? <Text size="footnote">{s.probes[r.id]}</Text> : null}
              {connectedPaths(list, r, tools).length > 1 ? <Text size="footnote" color="warning">LiteLLM 커넥터와 기본 커넥터가 둘 다 켜져 같은 도구가 두 벌입니다. 기본 커넥터를 끄세요.</Text> : null}
            </Box>
          ) : null}
        </Box>
      )
    }
    const company = rows.filter(r => r.origin === 'company').sort((a, b) => rank(a) - rank(b))
    const mine = rows.filter(r => r.origin === 'personal')
    const adding = s.adding
      ? s.adding.server === undefined
        ? (
          <Box key="adding" flexDirection="column" rowGap={0}>
            <Text size="footnote" dimColor>연결돼 있지만 목록에 없는 서버: {others.join(', ') || '없음'}</Text>
            <els.Input key="add-server" label="서버" placeholder="위 이름 하나를 붙여 넣기" autoFocus onSubmit={v => {
              const server = v.trim().replace(/\s*\(.*\)$/, '') // 목록의 "UUID (도구)" 를 그대로 붙여 넣어도 된다
              if (server) void update($, settings, x => ({ ...x, adding: { server } }))
            }} />
          </Box>
        )
        : (
          <els.Input key="add-rule" label="메모" placeholder="예: 견적 시트만 본다 (비워도 됨)" autoFocus onSubmit={async v => {
            const msg = await addPersonal($, s.adding!.server!, v)
            await update($, settings, x => ({ ...x, adding: undefined, note: msg }))
          }} />
        )
      : null
    return (
      <Box flexDirection="column">
        {card(els, 'company', '회사 기본', company.map(item))}
        {card(els, 'mine', '내가 추가',
          mine.length || adding ? [...mine.map(item), adding] : <Text size="footnote" dimColor>없음</Text>,
          s.adding ? null : <Button key="add" plain label="+ 추가" onPress={() => void update($, settings, x => ({ ...x, adding: {} }))} />)}
        {foot}
      </Box>
    )
  }

  if (tab === '기억') {
    const banks = await readJson<{ tiers: Record<string, { bank: string; has?: string; write: string }> }>($, `${$.plugin.root}/skills/memory/banks.json`)
    const profile = await readJson<Profile>($, `${await home($)}/profile.json`)
    const on = memory.startsWith('기억: 연결됨')
    const WRITE: Record<string, string> = { never: '읽기만', confirm: '확인 후 쓰기', free: '자유' }
    const TIER: Record<string, string> = { company: '전사 메모리', department: '조직 메모리', personal: '개인 메모리', sensitive: '민감 메모리' }
    // 민감 계층은 권한이 있어 도구가 보일 때만 버튼을 낸다
    const tiers: Tier[] = ['personal', 'department', 'company', ...((await recallTool($, 'sensitive')) ? ['sensitive' as const] : [])]
    const s = await read($, settings)
    const sr = s.search ?? { tier: 'personal' as Tier }
    const search = card(els, 'search', '기억 찾기', (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="row" gap={1}>
          {tiers.map(t => (
            <Button key={`tier-${t}`} {...(sr.tier === t ? { variant: 'primary' as const } : { plain: true as const })} label={TIER[t]!.replace(' 메모리', '')}
              onPress={() => void update($, settings, x => ({ ...x, search: { tier: t, query: x.search?.query } }))} />
          ))}
        </Box>
        <els.Input key="memory-query" placeholder="무엇을 찾을까요? (예: 결제 재시도 결정)" value={sr.query ?? ''} submitLabel="찾기"
          onSubmit={(v: string) => void searchMemory($, sr.tier, v)} />
        {sr.busy ? <Text size="footnote" dimColor>찾는 중…</Text> : null}
        {sr.error ? <Text size="footnote" color="error">{sr.error}</Text> : null}
        {!sr.busy && sr.results ? (sr.results.length === 0
          ? <Text size="footnote" dimColor>찾은 기억이 없습니다.</Text>
          : sr.results.map((r, i) => (
            <Box key={`r-${i}`} flexDirection="column">
              <Text>{r.text}</Text>
              {r.when ? <Text size="footnote" dimColor>{r.when}</Text> : null}
            </Box>
          ))) : null}
      </Box>
    ))
    return (
      <Box flexDirection="column">
        {search}
        {card(els, 'state', '연결', (
          <Box flexDirection="row" gap={1} alignItems="center">
            <Text color={on ? 'success' : 'warning'}>{on ? '●' : '○'}</Text>
            <Text>{memory.replace(/^기억: /, '')}</Text>
          </Box>
        ))}
        {card(els, 'banks', 'bank', Object.entries(banks?.tiers ?? {}).filter(([tier]) => tier !== 'sensitive' || tiers.includes('sensitive')).map(([tier, t]) => (
          <Box key={tier} flexDirection="column">
            <Box flexDirection="row" justifyContent="space-between">
              <Text weight="medium">{TIER[tier] ?? tier} · {tier === 'department' && profile?.chapter_bank ? profile.chapter_bank : t.bank.length > 20 ? '내 계정' : t.bank}</Text>
              <Text size="footnote" dimColor>{WRITE[t.write] ?? t.write}</Text>
            </Box>
            {t.has ? <Text size="footnote" dimColor>{t.has}</Text> : null}
          </Box>
        )))}
        <Text size="footnote" dimColor>다른 챕터 기억은 대화로 "○○ 챕터 기억도 찾아줘".</Text>
      </Box>
    )
  }

  if (tab === '인증') {
    const byName = await loadRecipes($)
    const recipes = Object.values(byName)
    const form = s.secretForm
    const formOf = (service?: string) => form && (service ? form.recipe && form.service === service : !form.recipe)
      ? secretFormView($, els, form, form.recipe ? byName[form.service ?? ''] : undefined) : null
    const reg = await loadRegistry($)
    const entries = Object.values(reg.entries)
    // 회사 제공 항목 아래에 보이는 것은 빼고, 나머지는 모두 '내가 추가' 에 보인다
    const mine = entries.filter(x => !recipes.some(r => r.scope !== 'org' && r.service === x.service && (r.environments[x.env] || r.environments['*'])))
    const saved = (x: SecretEntry, name: string) => (
      <Box key={`${x.service}/${x.env}`} flexDirection="row" justifyContent="space-between" alignItems="center">
        <Box flexDirection="column" flexShrink={1}>
          <Text weight="medium">{name}</Text>
          <Text size="footnote" dimColor wrap="truncate-end">{x.hosts.join(', ')}</Text>
        </Box>
        <Box flexDirection="row" gap={1}>
          <Button key={`reset-${x.service}-${x.env}`} plain label="교체" onPress={() => void replace($, x.service, x.env)} />
          <Button key={`del-${x.service}-${x.env}`} plain label="삭제" onPress={() => void remove($, x.service, x.env)} />
        </Box>
      </Box>
    )
    return (
      <Box flexDirection="column">
        {card(els, 'company', '회사 제공', recipes.map(r => (
          <Box key={r.service} flexDirection="column">
            <Text weight="medium">{r.title}</Text>
            {r.scope === 'org'
              ? <Text size="footnote" dimColor>회사 키 · {r.mcp ? `${r.mcp} 로 연결` : '담당자에게 문의'}</Text>
              : Object.keys(r.environments).map(env => {
                if (env === '*') {
                  return (
                    <Box key={`${r.service}-any`} flexDirection="column">
                      {entries.filter(x => x.service === r.service && !r.environments[x.env]).map(x => saved(x, x.env))}
                      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
                        <Text size="footnote" dimColor>주소를 직접 넣어 등록</Text>
                        <Button key={`set-${r.service}-any`} plain label="+ 등록" onPress={() => void startForm($, { recipe: true, service: r.service })} />
                      </Box>
                    </Box>
                  )
                }
                const has = reg.entries[`${r.service}/${env}`]
                return (
                  <Box key={`${r.service}-${env}`} flexDirection="row" justifyContent="space-between" alignItems="center">
                    <Box flexDirection="row" gap={1}>
                      <Text color={has ? 'success' : 'inactive'}>{has ? '●' : '○'}</Text>
                      <Text>{env}</Text>
                    </Box>
                    <Box flexDirection="row" gap={1}>
                      <Button key={`set-${r.service}-${env}`} plain label={has ? '교체' : '등록'} onPress={() => void startForm($, { recipe: true, service: r.service, env })} />
                      {has ? <Button key={`rm-${r.service}-${env}`} plain label="삭제" onPress={() => void remove($, r.service, env)} /> : null}
                    </Box>
                  </Box>
                )
              })}
            {formOf(r.service)}
          </Box>
        )))}
        {card(els, 'mine', '내가 추가', mine.length || formOf() ? [...mine.map(x => saved(x, `${x.service} · ${x.env}`)), formOf()] : <Text size="footnote" dimColor>없음</Text>,
        form && !form.recipe ? null : <Button key="new-secret" plain label="+ 추가" onPress={() => void startForm($, { recipe: false })} />)}
        <Text size="footnote" dimColor>값은 Mac 입력창으로만 받고 키체인에만 둡니다.</Text>
        {foot}
      </Box>
    )
  }

  if (tab === '나') {
    const p = await readJson<Profile>($, `${await home($)}/profile.json`)
    const rows: [string, string | undefined][] = p ? [['이름', p.name], ['역할', p.role], ['챕터 bank', p.chapter_bank], ['Linear 팀', p.linear?.team]] : []
    return (
      <Box flexDirection="column">
        {card(els, 'profile', '내 정보', p
          ? rows.map(([k, v]) => (
            <Box key={k} flexDirection="row" justifyContent="space-between">
              <Text dimColor>{k}</Text>
              <Text>{v ?? '—'}</Text>
            </Box>
          ))
          : <Text size="footnote" dimColor>프로필이 없습니다.</Text>,
        <Button key="profile" plain label={p ? '바꾸기' : '만들기'} onPress={() => void $.prompt.fill({ text: p ? '내 프로필 바꿔줘: ' : '내 프로필 만들어줘' })} />)}
      </Box>
    )
  }
  return null
}

// 7. 버튼 동작
async function probe($: EngineInterface, row: ConnectorRow, server: string): Promise<void> {
  const at = new Date().toTimeString().slice(0, 5)
  let line: string
  try {
    const r = await callMcp($, server, row.probe!.tool, row.probe!.args)
    line = r.isError ? `✗ ${row.probe!.tool} 실패 (${at})` : `✓ ${row.probe!.tool} 응답 확인 (${at})`
  } catch (err) {
    line = `✗ ${err instanceof Error ? err.message : String(err)} (${at})`
  }
  await update($, settings, s => ({ ...s, probes: { ...s.probes, [row.id]: line } }))
}

// 로그인: 로그인이 필요한 MCP 서버는 엔진이 <서버>__authenticate 도구를 내놓는다.
// 버튼 누름(consent)으로 그 도구를 불러 로그인 주소를 받고, 패널에 링크로 보인다.
// 모드 API 에는 로그인을 직접 띄우거나 연결을 끊는 호출이 없다 (mcp.connect 는 로그인을 걸지 않는다).
export function authTool(tools: { name: string }[], row: { match: string[] }): string | undefined {
  return tools.map(t => t.name).find(n => /__authenticate$/.test(n) && row.match.some(m => n.toLowerCase().includes(m.replace(/[^a-z0-9]+/g, '_')) || n.toLowerCase().includes(m)))
}

export async function login($: EngineInterface, row: ConnectorRow): Promise<void> {
  const all = await $.tool.list()
  const tool = authTool(all, row)
  if (!tool) {
    // 진단: 이 표면에 보이는 로그인 도구 · 이 서버 이름 (Desktop 이 어떻게 내놓는지 확인용)
    const auth = all.map(t => t.name).filter(n => /authenticate/i.test(n)).slice(0, 3)
    const srv = (await servers($)).filter(x => row.match.some(m => x.name.toLowerCase().includes(m))).map(x => `${x.name}=${x.state}`)
    await $.prompt.fill({ text: `${row.name.replace(/\s*\(.*\)$/, '')} 로그인 도와줘` })
    return note($, `로그인 도구가 보이지 않아 대화로 넘겼습니다. (도구 ${all.length}개 · authenticate: ${auth.join(', ') || '없음'} · 서버: ${srv.join(', ') || '없음'})`)
  }
  let text: string
  try {
    const r = await $.tool.call({ tool, consent: `The user pressed "로그인" for ${row.name} on the AX panel` } as never) as { deny: string } | { text?: string; result?: unknown }
    text = 'deny' in r ? r.deny : String(r.text ?? JSON.stringify(r.result ?? ''))
  } catch (err) {
    text = err instanceof Error ? err.message : String(err)
  }
  const url = /https?:\/\/[^\s)"'<>]+/.exec(text)?.[0]
  await update($, settings, s => ({
    ...s,
    open: row.id,
    probes: { ...s.probes, [row.id]: url ? `login:${url}` : `✗ ${text.slice(0, 200)}` },
  }))
}

function resultText(r: { deny: string } | { result: string }): string {
  return 'deny' in r ? r.deny : r.result
}

// 인증 등록 폼: 비밀이 아닌 칸만 패널에서 채우고, 다 차면 Mac 입력창으로 값을 받는다
async function startForm($: EngineInterface, form: SecretForm): Promise<void> {
  await advance($, form)
}

async function submitStep($: EngineInterface, step: FormStep, raw: string): Promise<void> {
  const { secretForm: form } = await read($, settings)
  const recipes = await loadRecipes($)
  // 늦게 온 입력(이미 지난 칸 · 닫힌 폼)은 버린다
  if (!form || nextStep(form, form.recipe ? recipes[form.service ?? ''] : undefined) !== step) return
  await advance($, fillStep(form, step, raw, { recipes, reg: await loadRegistry($) }))
}

async function advance($: EngineInterface, form: SecretForm): Promise<void> {
  const recipe = form.recipe ? (await loadRecipes($))[form.service ?? ''] : undefined
  if (form.error || nextStep(form, recipe)) {
    return update($, settings, x => ({ ...x, secretForm: form, note: undefined })).then(() => undefined)
  }
  await update($, settings, x => ({ ...x, secretForm: undefined, note: 'Mac 입력창에 값을 붙여 넣고 저장을 누르세요.' }))
  await note($, resultText(await setSecret($, { service: form.service, env: form.env, hosts: form.hosts, params: form.params, auth: form.auth })))
}

const METHODS: [NonNullable<SecretForm['method']>, string][] = [
  ['bearer', 'Bearer 토큰 (가장 흔함)'],
  ['header', '헤더 이름 직접 지정'],
  ['query', '주소 뒤에 붙이기 (?key=)'],
  ['basic', '아이디 · 비밀번호 (Basic)'],
]

function secretFormView($: EngineInterface, els: Els, form: SecretForm, recipe?: SecretRecipe): RenderChildren {
  const { Box, Text, Button, Input } = els
  const step = nextStep(form, recipe)
  if (!step) return null
  const send = (v: string) => void submitStep($, step, v)
  const param = step.startsWith('param:') ? recipe?.params?.[step.slice(6)] : undefined
  const choices: [string, string][] | undefined = step === 'method' ? METHODS
    : step === 'env' && recipe && !recipe.environments['*'] ? Object.keys(recipe.environments).map(o => [o, o])
    : param?.options?.map(o => [o, o])
  const ask: Record<string, [string, string]> = {
    service: ['이름', '예: my-api'],
    env: ['구분할 이름', recipe?.service === 'elasticsearch' ? '클러스터 이름, 예: korea-shop' : '예: prod'],
    hosts: ['키가 전송될 서버 주소', recipe?.service === 'elasticsearch' ? '예: abc123.us-east-1.aws.elastic-cloud.com' : '예: api.example.com'],
    authName: form.method === 'query' ? ['파라미터 이름', '예: key'] : ['헤더 이름', '예: X-API-Key'],
  }
  const [label, placeholder] = param ? [param.label, ''] : ask[step] ?? ['인증 방식', '']
  const hint = step === 'hosts' ? '이름이 아니라 https 로 접속하는 주소입니다. 여기 적은 주소로만 키를 보냅니다. 여러 개는 쉼표로 나눕니다.' : undefined
  const done = [form.service, form.env, form.hosts?.join(', ')].filter(Boolean).join(' · ')
  const title = recipe?.title ?? '인증정보'
  return (
    <Box key="secret-form" flexDirection="column" rowGap={0}>
      {done ? <Text size="footnote" dimColor>{done}</Text> : null}
      {(recipe?.constraints ?? []).map((c, i) => <Text key={`c-${i}`} size="footnote" dimColor>· {c}</Text>)}
      {recipe?.how_to_get ? <Text size="footnote" dimColor>· 발급: {recipe.how_to_get}</Text> : null}
      {choices
        ? (
          <Box flexDirection="column">
            <Text>{label}</Text>
            {choices.map(([v, l]) => <Button key={`pick-${v}`} label={l} onPress={() => send(v)} />)}
          </Box>
        )
        : <Input key={`secret-${step}`} label={label} placeholder={placeholder} autoFocus onSubmit={send} />}
      {hint ? <Text size="footnote" dimColor>{hint}</Text> : null}
      {form.error ? <Text size="footnote" color="error">{form.error}</Text> : null}
      <Text size="footnote" dimColor>키 값은 여기에 넣지 마세요. 마지막에 Mac 입력창이 따로 뜹니다.</Text>
      <Box flexDirection="row" gap={1}>
        <Button key="secret-cancel" plain label="취소" onPress={() => void update($, settings, x => ({ ...x, secretForm: undefined }))} />
        <Button key="secret-chat" plain label="대화로 등록" onPress={async () => {
          await update($, settings, x => ({ ...x, secretForm: undefined }))
          await $.prompt.fill({ text: `${title} 등록해줘` })
        }} />
      </Box>
    </Box>
  )
}

async function replace($: EngineInterface, service: string, env: string): Promise<void> {
  const entry = (await loadRegistry($)).entries[`${service}/${env}`]
  if (!entry) return note($, `${service}/${env} 가 없습니다`)
  await note($, resultText(await setSecret($, { service, env, hosts: entry.hosts, auth: entry.auth, fields: entry.fields, params: entry.params, description: entry.description })))
}

async function remove($: EngineInterface, service: string, env: string): Promise<void> {
  await note($, resultText(await removeSecret($, { service, env })))
}

// 8. 실행 전 확인 창의 내용 줄: 흔한 필드만 사람 말로, 나머지는 짧은 JSON
const FIELDS: [string, string[]][] = [
  ['받는 곳', ['channel_id', 'channel', 'to', 'recipient', 'user_id']],
  ['제목', ['subject', 'title']],
  ['내용', ['message', 'text', 'body', 'content']],
  ['대상', ['page_ids', 'page_id', 'id']],
]
export function brief(args: Record<string, unknown>): string {
  const lines: string[] = []
  const used = new Set<string>()
  for (const [label, keys] of FIELDS) {
    const key = keys.find(k => args[k] !== undefined && args[k] !== '')
    if (!key) continue
    used.add(key)
    const v = typeof args[key] === 'string' ? (args[key] as string) : JSON.stringify(args[key])
    lines.push(`${label}: ${v.length > 200 ? `${v.slice(0, 200)}…` : v}`)
  }
  const rest = Object.fromEntries(Object.entries(args).filter(([k]) => !used.has(k)))
  if (Object.keys(rest).length) lines.push(`기타: ${JSON.stringify(rest).slice(0, 150)}`)
  return lines.join('\n')
}

// 9. 실행 전 확인 (모드가 도는 화면에서만 강제)
const CONFIRM_NO = '보내지 않음'
const CONFIRM_YES = '실행'
/** Sazo MCP 프록시의 call_tool: tool_id 로 이름을 찾아 확인 대상인지 본다. 모르는 id 는 확인 쪽으로 */
export async function proxyTarget($: EngineInterface, input: Record<string, unknown>, rows: ConnectorRow[]): Promise<{ row: ConnectorRow; name: string; args: Record<string, unknown> } | undefined> {
  const id = typeof input.tool_id === 'string' ? input.tool_id : ''
  const args = (input.arguments && typeof input.arguments === 'object' ? input.arguments : {}) as Record<string, unknown>
  const name = await nameOfId($, id)
  if (!name) {
    const unknown: ConnectorRow = { id: 'gateway', name: 'Sazo MCP', origin: 'company', match: [], signature: [], rules: [], confirm: [] }
    return { row: unknown, name: `알 수 없는 도구 (${id.slice(0, 8) || 'id 없음'})`, args }
  }
  const row = confirmTarget(`mcp__gateway__${name}`, rows)
  return row ? { row, name, args } : undefined
}

export const registerSettings: Register = on => {
  // 모델이 search_tools 로 찾은 이름 ↔ id 를 모아 둔다 (call_tool 확인 판정에 쓴다)
  on('tool.call', { tool: /__search_tools$/ }, async ($, e, next) => {
    const r = await next(e)
    if (!('deny' in r && r.deny) && !('isError' in r && r.isError)) await remember($, hitsFromResult(r as { text?: unknown; result?: unknown }))
    return r
  })

  on('tool.call', { tool: /^mcp__/ }, async ($, e, next) => {
    const rows = await loadRows($)
    const { tool, tool_use_id: _id, ...input } = e as unknown as Record<string, unknown>
    let row = confirmTarget(e.tool, rows)
    let name = String(tool).split('__').pop()
    let args = input
    const key = /__call_tool$/.test(e.tool) ? proxyKey((await $.tool.list()).map(t => t.name)) : undefined
    if (!row && key && e.tool === `mcp__${key}__call_tool`) {
      const hit = await proxyTarget($, input, rows)
      if (hit) ({ row, name, args } = hit)
    }
    if (!row) return next(e)
    let answer = ''
    try {
      // 첫 항목이 기본 선택이라 "보내지 않음" 을 먼저 둔다. 라벨은 동사로 써서 화면마다 뜻이 헷갈리지 않게.
      answer = await $.ui.ask(`${name}\n${brief(args)}\n이대로 실행할까요?`, { header: `AX ${row.name}`.slice(0, 12), options: [CONFIRM_NO, CONFIRM_YES] })
    } catch {
      // 창을 닫거나 건너뛰었거나, 물을 사람이 없는 실행(-p · 예약)
      $.ui.log(`ax-harness 확인 창: ${name} — 답 없음(닫힘 또는 물을 사람 없음)`, { to: 'debug' })
      return { deny: `${row.name}: 확인받지 못해 실행하지 않았다 (창이 닫혔거나 확인할 사람 없음). 다시 시도하지 않는다.` }
    }
    $.ui.log(`ax-harness 확인 창: ${name} — 받은 답 "${answer}"`, { to: 'debug' })
    if (answer.trim() === CONFIRM_YES) return next(e)
    if (answer.trim() === CONFIRM_NO) return { deny: `사용자가 "${CONFIRM_NO}"을 골랐다 (${row.name}). 다시 시도하지 않는다.` }
    // "기타" 에 적은 말: 실행하지 않고 그 말을 모델에 돌려준다 (예: "채널을 #dev 로")
    return { deny: `사용자가 실행하지 않고 이렇게 답했다 (${row.name}): "${answer}". 이 말에 맞춰 고친 뒤 다시 호출하면 확인 창이 또 뜬다.` }
  }).catch(($, e, next) => next.called ? next(e) : { deny: '확인 규칙 판정 실패: 안전을 위해 이번 호출은 막았다.' })
}
