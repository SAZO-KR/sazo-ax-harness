import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { GatewayState } from '../types'
import { mcpJson } from './widgets'

// Sazo MCP(LiteLLM 게이트웨이) /mcp/proxy 주소: 하위 서버 도구 320개를 이름으로 내놓지 않고
// search_tools · get_tool_schema · call_tool 세 개만 내놓는다 (2026-12-16 실측).
// - search_tools {query} → [{tool_id, name, description, score}] 최대 5개. 의미 검색이라 정확한 이름을 넣어도 상위 5개에 없을 수 있다
//   (2026-12-22 실측: linear-ListIssues). 그래서 이름으로 못 찾으면 connections.json 의 gateway_hints 문구로 한 번 더 찾는다
// - call_tool {tool_id, arguments}. tool_id 는 알 수 없는 문자열(세션이 바뀌어도 같았다). 이름을 넣으면 거절
// - 로그인 안 한 하위 서버의 도구는 검색에 안 나온다 → 이름 앞부분(<하위서버>-)으로 연결 여부를 본다
// 하네스는 찾은 이름 ↔ id 를 세션 상태에 모아, 연결 판정 · 위젯 호출 · 실행 전 확인에 쓴다.

export const gateway = atom({ plugin: 'ax-harness', key: 'gateway' } as const, { ids: {} } as GatewayState, { shape: 'gateway-1' })

export type Hit = { tool_id: string; name: string }

const PROXY_TOOLS = ['search_tools', 'call_tool']

/** 프록시 게이트웨이 서버의 도구 이름 쪽 표기(mcp__<여기>__call_tool). 없으면 undefined */
export function proxyKey(toolNames: string[]): string | undefined {
  const by = new Map<string, Set<string>>()
  for (const n of toolNames) {
    const m = /^mcp__(.+?)__(.+)$/.exec(n)
    if (!m) continue
    if (!by.has(m[1]!)) by.set(m[1]!, new Set())
    by.get(m[1]!)!.add(m[2]!)
  }
  for (const [key, own] of by) if (PROXY_TOOLS.every(t => own.has(t))) return key
  return undefined
}

/** 서버 이름(표면마다 "claude.ai Sazo MCP" · UUID · 도구 표기)이 프록시 서버를 가리키는가 */
export function sameServer(name: string, key: string): boolean {
  const n = name.toLowerCase()
  const k = key.toLowerCase()
  return n === k || n.replace(/[^a-z0-9_-]/g, '_') === k
}

/** search_tools 결과에서 {tool_id, name} 만 */
export function parseHits(json: unknown): Hit[] {
  const list = Array.isArray(json) ? json : ((json as { results?: unknown; tools?: unknown } | null)?.results ?? (json as { tools?: unknown } | null)?.tools)
  if (!Array.isArray(list)) return []
  return list.filter((h): h is Hit => !!h && typeof (h as Hit).tool_id === 'string' && typeof (h as Hit).name === 'string')
    .map(h => ({ tool_id: h.tool_id, name: h.name }))
}

/** 모델이 부른 search_tools 의 결과(본문 텍스트 · MCP 블록 · 값)에서 찾은 도구 */
export function hitsFromResult(r: { text?: unknown; result?: unknown }): Hit[] {
  const tryJson = (t: string): unknown => { try { return JSON.parse(t) } catch { return null } }
  if (typeof r.text === 'string') return parseHits(tryJson(r.text))
  const v = r.result
  if (typeof v === 'string') return parseHits(tryJson(v))
  if (Array.isArray(v) && v.every(b => b && typeof b === 'object' && (b as { type?: unknown }).type === 'text')) {
    return parseHits(tryJson(v.map(b => (b as { text: string }).text).join('')))
  }
  return parseHits(v)
}

const STORE_IDS = 'gateway-ids'

export async function remember($: EngineInterface, hits: Hit[]): Promise<void> {
  if (hits.length === 0) return
  let ids: Record<string, string> = {}
  await update($, gateway, s => {
    ids = { ...s.ids }
    for (const h of hits) ids[h.name] = h.tool_id
    return { ...s, ids }
  })
  // 새 세션이 찾는 단계를 건너뛰게 세션 사이에 둔다 (실패해도 이번 세션은 그대로)
  await $.store.set(STORE_IDS, ids).catch(() => undefined)
}

/** 지난 세션에 찾아 둔 이름 → ID 를 불러온다 */
export async function restoreIds($: EngineInterface): Promise<void> {
  const saved = await $.store.get(STORE_IDS).catch(() => undefined)
  if (!saved || typeof saved !== 'object') return
  await update($, gateway, s => ({ ...s, ids: { ...(saved as Record<string, string>), ...s.ids } }))
}

async function forget($: EngineInterface, name: string): Promise<void> {
  let ids: Record<string, string> = {}
  await update($, gateway, s => {
    ids = { ...s.ids }
    delete ids[name]
    return { ...s, ids }
  })
  await $.store.set(STORE_IDS, ids).catch(() => undefined)
}

export async function gatewayState($: EngineInterface): Promise<GatewayState> {
  return read($, gateway)
}

/** id → 이름 (실행 전 확인용) */
export async function nameOfId($: EngineInterface, id: string): Promise<string | undefined> {
  const { ids } = await read($, gateway)
  return Object.keys(ids).find(n => ids[n] === id)
}

/** 이름으로 못 찾을 때 쓸 검색 문구 (connections.json 의 gateway_hints) */
export async function hintsOf($: EngineInterface): Promise<Record<string, string>> {
  try {
    const cat = JSON.parse(await $.fs.read(`${$.plugin.root}/skills/connection-status/connections.json`)) as { gateway_hints?: Record<string, unknown> }
    return Object.fromEntries(Object.entries(cat.gateway_hints ?? {}).filter((e): e is [string, string] => !e[0].startsWith('_') && typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

async function search($: EngineInterface, key: string, query: string): Promise<Hit[]> {
  const r = await $.mcp.call(key, 'search_tools', { query })
  if (r.isError) return []
  const hits = parseHits(mcpJson(r as { content: unknown[]; structuredContent?: unknown }))
  await remember($, hits)
  return hits
}

/** 이름 하나를 지금 찾아 본다: 있음 · 없음 · 검색 실패를 가른다 (찾아 둔 목록이 실패로 비었을 때 판정용) */
export async function lookup($: EngineInterface, key: string, name: string): Promise<'found' | 'missing' | 'error'> {
  try {
    const r = await $.mcp.call(key, 'search_tools', { query: name })
    if (r.isError) return 'error'
    const hits = parseHits(mcpJson(r as { content: unknown[]; structuredContent?: unknown }))
    await remember($, hits)
    if (hits.some(h => h.name === name)) return 'found'
    const hint = (await hintsOf($))[name]
    return hint && (await search($, key, hint)).some(h => h.name === name) ? 'found' : 'missing'
  } catch {
    return 'error'
  }
}

/** 이름 → tool_id. 모으지 않았으면 이름으로 찾는다 */
export async function idFor($: EngineInterface, key: string, name: string): Promise<string | undefined> {
  const known = (await read($, gateway)).ids[name]
  if (known) return known
  const hit = (await search($, key, name)).find(h => h.name === name)
  if (hit) return hit.tool_id
  const hint = (await hintsOf($))[name]
  return hint ? (await search($, key, hint)).find(h => h.name === name)?.tool_id : undefined
}

/** 이름으로 하위 서버 도구 부르기 */
export async function callVia($: EngineInterface, key: string, name: string, args: Record<string, unknown>) {
  const id = await idFor($, key, name)
  if (!id) throw new Error(`${name} 도구를 찾지 못했습니다 (연결 안 된 하위 서버일 수 있음)`)
  const r = await $.mcp.call(key, 'call_tool', { tool_id: id, arguments: args })
  // 저장해 둔 ID 가 낡았으면(게이트웨이 쪽 변경) 지우고 한 번만 다시 찾는다
  if (r.isError && /unknown or unauthorized tool_id/i.test(JSON.stringify(r.content ?? ''))) {
    await forget($, name)
    const again = await idFor($, key, name)
    if (!again) throw new Error(`${name} 도구를 찾지 못했습니다 (연결 안 된 하위 서버일 수 있음)`)
    return $.mcp.call(key, 'call_tool', { tool_id: again, arguments: args })
  }
  return r
}

/**
 * 하네스가 판정 · 호출에 쓰는 이름과 하위 서버들을 미리 찾아 둔다.
 * names: 정확한 도구 이름(예: linear-ListIssues), subs: 하위 서버 키(예: metabase) — 그 이름으로 찾아 앞부분이 맞는 게 나오면 연결됨
 */
let running: Promise<void> | null = null
export function discover($: EngineInterface, key: string, names: string[], subs: string[]): Promise<void> {
  if (running) return running
  running = (async () => {
    const before = (await read($, gateway)).ids
    const queries = [...new Set([...names.filter(n => !before[n]), ...subs])]
    await Promise.all(queries.map(q => search($, key, q).catch(() => [] as Hit[])))
    // 이름으로 안 잡힌 것은 설명 문구로 한 번 더
    const found = (await read($, gateway)).ids
    const hints = await hintsOf($)
    const retry = names.filter(n => !found[n] && hints[n]).map(n => hints[n]!)
    await Promise.all(retry.map(q => search($, key, q).catch(() => [] as Hit[])))
    await update($, gateway, s => ({ ...s, key, at: Date.now() }))
  })().finally(() => { running = null })
  return running
}
