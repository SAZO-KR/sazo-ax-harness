import type { EngineInterface, Register } from 'claude-code'

import type { SecretAuth, SecretEntry, SecretForm, SecretRecipe, SecretRegistry } from '../types'

// 인증정보 모드: 값은 Mac 키체인에만 두고, AI 는 이름으로만 쓴다.
//
// - 등록(secret_set): Mac 가림 입력창 → 키체인. AI 에게는 "저장됨" 만.
// - 사용(secret_call): 등록 때 사용자가 승인한 호스트로만 HTTP 호출. 응답 속 값은 가린다.
// - 목록(secret_list) · 삭제(secret_remove).
// - 차단: Bash 의 security · printenv, 목록 파일 수정.
// 규칙은 모든 값에 같다(등급 구분 없음). 정책 문서: docs/security-policy.md

const SERVICE = 'ax-harness' // 키체인 항목의 서비스 이름
const SECURITY = '/usr/bin/security' // 저장·읽기는 항상 이 실행 파일로 (키체인 접근 확인 창 방지)
const OSASCRIPT = '/usr/bin/osascript'
const REGISTRY = '.claude/ax-harness/secrets.json'
const MAX_BODY = 100_000
const NAME = /^[a-z0-9][a-z0-9_-]{0,40}$/
const HOST = /^[a-z0-9.-]+$/
const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])

export const TOOL = {
  set: 'mcp__ax-harness__secret_set',
  call: 'mcp__ax-harness__secret_call',
  list: 'mcp__ax-harness__secret_list',
  remove: 'mcp__ax-harness__secret_remove',
} as const

// ── 순수 함수 (테스트 대상) ─────────────────────────────────────────

/** UTF-8 바이트를 hex 로. security -X 용 (값에 따옴표·공백이 있어도 안전) */
export function toHex(text: string): string {
  const pct = encodeURIComponent(text)
  let out = ''
  for (let i = 0; i < pct.length; i++) {
    if (pct.charAt(i) === '%') { out += pct.slice(i + 1, i + 3).toLowerCase(); i += 2 }
    else out += pct.charCodeAt(i).toString(16).padStart(2, '0')
  }
  return out
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
/** UTF-8 기준 base64 (Basic 인증용) */
export function toBase64(text: string): string {
  const hex = toHex(text)
  const bytes: number[] = []
  for (let i = 0; i < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16))
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a = 0, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]]
    const n = (a << 16) | (b << 8) | c
    out += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63)
    out += i + 1 < bytes.length ? B64.charAt((n >> 6) & 63) : '='
    out += i + 2 < bytes.length ? B64.charAt(n & 63) : '='
  }
  return out
}

/** https URL 의 호스트(소문자). https 가 아니거나 형식이 틀리면 null */
export function httpsHost(url: string): string | null {
  const m = /^https:\/\/([^/?#:@]+)(?::\d+)?(?:[/?#]|$)/i.exec(url)
  return m && m[1] ? m[1].toLowerCase() : null
}

/** {name} 자리에 값 넣기. 없는 이름은 그대로 둔다 */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{([a-z0-9_]+)\}/gi, (whole, key: string) => values[key] ?? whole)
}

/** 등록된 인증 방식대로 URL · 헤더를 만든다 */
export function applyAuth(auth: SecretAuth, url: string, values: Record<string, string>): { url: string; headers: Record<string, string> } {
  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(auth.static_headers ?? {})) headers[k] = fill(v, values)
  if (auth.type === 'header') {
    for (const [k, v] of Object.entries(auth.headers ?? {})) headers[k] = fill(v, values)
    return { url, headers }
  }
  if (auth.type === 'query') {
    const sep = url.includes('?') ? '&' : '?'
    const pairs = Object.entries(auth.query ?? {}).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(fill(v, values))}`)
    return { url: url + sep + pairs.join('&'), headers }
  }
  // basic
  const user = fill(auth.username ?? '{username}', values)
  const pass = fill(auth.password ?? '{password}', values)
  headers['Authorization'] = `Basic ${toBase64(`${user}:${pass}`)}`
  return { url, headers }
}

/** 응답에서 값(그리고 값의 흔한 변형)을 *** 로 */
export function maskValues(text: string, secrets: string[]): string {
  let out = text
  const forms = new Set<string>()
  for (const s of secrets) {
    if (s.length < 4) continue
    forms.add(s)
    forms.add(encodeURIComponent(s))
    forms.add(toBase64(s))
  }
  for (const f of [...forms].sort((a, b) => b.length - a.length)) out = out.split(f).join('***')
  return out
}

/** Bash 명령이 값을 꺼내 볼 수 있는 명령인지 */
export function bashLeak(command: string): string | null {
  if (/(^|[\s;&|(`$])(\/usr\/bin\/)?security(\s|$)/.test(command)) return 'security'
  if (/(^|[\s;&|(`$])printenv(\s|$)/.test(command)) return 'printenv'
  if (/\.claude\/ax-harness\/secrets\.json/.test(command)) return 'secrets.json'
  return null
}

export function entryKey(service: string, env: string): string {
  return `${service}/${env}`
}

/**
 * 사용자가 넣은 주소(쉼표 · 공백으로 여러 개)에서 호스트만 남긴다. https:// · 포트 · 경로는 뗀다.
 * 하나라도 형식이 틀리면 null: 키가 갈 곳이라 일부만 받아들이지 않는다.
 */
export function parseHosts(input: string): string[] | null {
  const parts = input.split(/[\s,]+/).filter(Boolean)
  const out = new Set<string>()
  for (const part of parts) {
    const host = httpsHost(/^[a-z][a-z0-9+.-]*:\/\//i.test(part) ? part : `https://${part}`)
    if (!host || !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host)) return null
    out.add(host)
  }
  return out.size > 0 ? [...out] : null
}

export type FormStep = 'service' | 'env' | 'hosts' | 'method' | 'authName' | `param:${string}`

/** 등록 폼에서 다음에 물을 것. 다 찼으면 null */
export function nextStep(form: SecretForm, recipe?: SecretRecipe): FormStep | null {
  if (!form.service) return 'service'
  if (recipe) {
    if (!form.env) return 'env'
    if ((recipe.environments[form.env] ?? recipe.environments['*'])?.hosts.length === 0 && !form.hosts) return 'hosts'
    for (const key of Object.keys(recipe.params ?? {})) if (form.params?.[key] === undefined) return `param:${key}`
    return null
  }
  if (!form.hosts) return 'hosts'
  if (!form.method) return 'method'
  return form.auth ? null : 'authName'
}

/** 한 칸을 채운다. 틀리면 채우지 않고 error 만 단다 (잘못 붙여 넣은 값이 비밀일 수 있어 되풀이해 보이지 않는다) */
export function fillStep(form: SecretForm, step: FormStep, raw: string, known: { recipes: Record<string, SecretRecipe>; reg: SecretRegistry }): SecretForm {
  const v = raw.trim()
  const ok = (patch: Partial<SecretForm>): SecretForm => ({ ...form, ...patch, error: undefined })
  const no = (error: string): SecretForm => ({ ...form, error })
  if (step === 'service' || step === 'env') {
    if (!NAME.test(v)) return no('영어 소문자 · 숫자 · - · _ 만 쓸 수 있습니다 (41자까지).')
    // 회사 제공 서비스 이름이면 막지 않고 그 등록 절차로 넘긴다 (주소 · 인증 방식은 레시피가 정한다)
    const recipe = known.recipes[step === 'service' ? v : form.service ?? '']
    if (step === 'service' && recipe) {
      if (recipe.scope === 'org') return no('회사 키로 쓰는 서비스라 따로 등록하지 않습니다.')
      return { recipe: true, service: v }
    }
    if (step === 'env' && form.recipe && recipe && !recipe.environments[v] && !recipe.environments['*']) return no('목록에 있는 환경만 고를 수 있습니다.')
    const key = step === 'service' ? entryKey(v, 'default') : entryKey(form.service!, v)
    if (known.reg.entries[key]) return no('이미 등록된 이름입니다. 아래 목록의 [교체] 를 쓰거나 다른 이름을 넣으세요.')
    return ok({ [step]: v })
  }
  if (step === 'hosts') {
    const hosts = parseHosts(v)
    return hosts ? ok({ hosts }) : no('주소 형식이 맞지 않습니다. https 주소만 됩니다. 예: api.example.com')
  }
  if (step === 'method') {
    if (v === 'bearer') return ok({ method: v, auth: { type: 'header', headers: { Authorization: 'Bearer {token}' } } })
    if (v === 'basic') return ok({ method: v, auth: { type: 'basic' } })
    if (v === 'header' || v === 'query') return ok({ method: v, auth: undefined })
    return no('인증 방식을 골라 주세요.')
  }
  if (step === 'authName') {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(v)) return no('영어 · 숫자 · - · _ 만 쓸 수 있습니다. 키 값이 아니라 이름을 넣으세요.')
    return ok({ auth: form.method === 'query' ? { type: 'query', query: { [v]: '{token}' } } : { type: 'header', headers: { [v]: '{token}' } } })
  }
  const name = step.slice('param:'.length)
  const options = known.recipes[form.service ?? '']?.params?.[name]?.options
  if (!v || v.length > 64 || (options && !options.includes(v))) return no('값이 맞지 않습니다. 다시 확인해 주세요.')
  return ok({ params: { ...form.params, [name]: v } })
}

// ── 엔진 연결 ──────────────────────────────────────────────────────

async function registryPath($: EngineInterface): Promise<string> {
  return `${await $.env.get('HOME')}/${REGISTRY}`
}

export async function loadRegistry($: EngineInterface): Promise<SecretRegistry> {
  try {
    return JSON.parse(await $.fs.read(await registryPath($))) as SecretRegistry
  } catch {
    return { version: 1, entries: {} }
  }
}

async function saveRegistry($: EngineInterface, reg: SecretRegistry): Promise<void> {
  await $.fs.write(await registryPath($), JSON.stringify(reg, null, 2))
}

export async function loadRecipes($: EngineInterface): Promise<Record<string, SecretRecipe>> {
  const dir = `${$.plugin.root}/skills/secret/services`
  const out: Record<string, SecretRecipe> = {}
  try {
    for (const f of await $.fs.list(dir)) {
      if (!f.name.endsWith('.json')) continue
      try {
        const r = JSON.parse(await $.fs.read(`${dir}/${f.name}`)) as SecretRecipe
        if (r.service) out[r.service] = r
      } catch { /* 깨진 레시피는 건너뛴다 */ }
    }
  } catch { /* 폴더 없음 */ }
  return out
}

/** Mac 가림 입력창. 취소 · 시간 초과면 null. 메시지는 argv 로 넘겨 AppleScript 주입을 막는다 */
async function askHidden($: EngineInterface, message: string): Promise<string | null> {
  const r = await $.process.run([OSASCRIPT,
    '-e', 'on run argv',
    '-e', 'set r to display dialog (item 1 of argv) default answer "" with hidden answer with title "ax-harness" buttons {"취소", "저장"} default button "저장" cancel button "취소" giving up after 300',
    '-e', 'if gave up of r then return ""',
    '-e', 'return text returned of r',
    '-e', 'end run', message], { timeoutMs: 310_000 })
  if (r.exitCode !== 0) return null
  const value = r.stdout.replace(/\r?\n$/, '')
  return value === '' ? null : value
}

async function confirm($: EngineInterface, message: string, ok: string): Promise<boolean> {
  const r = await $.process.run([OSASCRIPT,
    '-e', 'on run argv',
    '-e', `display dialog (item 1 of argv) with title "ax-harness" buttons {"취소", "${ok}"} default button "취소" cancel button "취소" giving up after 300`,
    '-e', 'return button returned of result',
    '-e', 'end run', message], { timeoutMs: 310_000 })
  return r.exitCode === 0 && r.stdout.trim() === ok
}

/** 값은 표준입력(security -i)으로, hex(-X)로 넘긴다: 명령 인자에 남지 않고 따옴표 처리도 필요 없다 */
async function keychainWrite($: EngineInterface, account: string, value: string): Promise<void> {
  const r = await $.process.run([SECURITY, '-i'], {
    stdin: `add-generic-password -U -s ${SERVICE} -a ${account} -X ${toHex(value)}\n`,
  })
  if (r.exitCode !== 0 || /error|fail/i.test(r.stderr + r.stdout)) throw new Error('키체인에 쓰지 못했다 (키체인이 잠겨 있으면 화면 잠금을 풀고 다시)')
}

/**
 * security -g 의 password 줄에서 값을 꺼낸다. ASCII 만이면 "값", 아니면 0xHEX 로 나온다.
 * (-w 는 비ASCII 값을 hex 문자열로 내보내 hex 처럼 생긴 토큰과 구분이 안 된다)
 */
export function parsePasswordLine(stderr: string): string | null {
  const line = stderr.split('\n').find(l => l.startsWith('password: '))
  if (!line) return null
  const hex = /^password: 0x([0-9A-Fa-f]+)/.exec(line)
  if (hex && hex[1]) return decodeURIComponent(hex[1].replace(/(..)/g, '%$1'))
  const quoted = /^password: "(.*)"$/.exec(line)
  return quoted ? (quoted[1] ?? '') : null
}

async function keychainRead($: EngineInterface, account: string): Promise<string | null> {
  const r = await $.process.run([SECURITY, 'find-generic-password', '-s', SERVICE, '-a', account, '-g'])
  if (r.exitCode !== 0) return null
  return parsePasswordLine(r.stderr)
}

async function keychainDelete($: EngineInterface, account: string): Promise<void> {
  await $.process.run([SECURITY, 'delete-generic-password', '-s', SERVICE, '-a', account])
}

/** 성공은 결과 블록, 실패는 deny (tool.run 에서 deny = 그 호출의 오류) */
function text(t: string, isError = false): { deny: string } | { result: string } {
  // 플러그인 도구의 result 는 문자열(또는 블록 배열)이어야 한다 (객체는 거부됨, 실측 08)
  return isError ? { deny: t } : { result: t }
}

/** 세션 지시문에 늘 넣는 인증정보 규칙 (정본: docs/security-policy.md) */
export const SECRET_SECTION = [
  '## 인증정보 규칙 (ax-harness)',
  '- 커넥터(MCP)가 있는 서비스는 토큰을 받지 않고 커넥터로 쓴다.',
  '- 사용자가 토큰·비밀번호를 대화창에 붙여 넣으려 하면 멈추고 secret_set 으로 등록하게 한다. 이미 붙여 넣었으면 그 값을 쓰지 말고 재발급을 권한다.',
  '- 인증정보는 secret_set · secret_call · secret_list · secret_remove 로만 다룬다. 값을 출력하거나 파일 · 기억 · 이슈 · 메시지에 옮기지 않는다.',
  '- 사용처(호스트)는 레시피 또는 사용자의 확인으로만 정한다. 추측해서 채우지 않는다.',
  '- 웹 로그인 비밀번호 · 결제 정보는 다루지 않는다. 브라우저 저장 로그인이나 비밀번호 관리자로 안내한다.',
].join('\n')

// ── 도구 설명 (AI 가 읽는다) ─────────────────────────────────────────

const SPECS = [
  {
    name: 'secret_set',
    description: '인증정보(API 키·토큰)를 Mac 키체인에 등록한다. 사용자가 Mac 입력창에 직접 붙여 넣으며, 값은 대화에 나오지 않는다. '
      + '레시피가 있는 서비스는 service·env 만 주면 되고, 없는 서비스는 hosts·auth 를 사용자에게 확인받아 넘긴다. '
      + '사용자가 토큰을 대화창에 붙여 넣으려 하면 대신 이 도구를 쓴다.',
    inputSchema: {
      type: 'object',
      properties: {
        service: { type: 'string', description: '레시피 이름(secret_list 의 recipes) 또는 새 이름 [a-z0-9_-]' },
        env: { type: 'string', description: '환경 (레시피의 environments 키, 예 qa·prod). 레시피가 없으면 기본 "default"' },
        params: { type: 'object', description: '비밀이 아닌 값 (레시피의 params, 예 domain_type)' },
        hosts: { type: 'array', items: { type: 'string' }, description: '레시피 없을 때만: 이 값을 보내도 되는 호스트 (사용자에게 확인받은 것)' },
        auth: { type: 'object', description: '레시피 없을 때만: { type: header|query|basic, headers?, query?, username?, password?, static_headers? }. 값 자리는 {필드이름}' },
        fields: { type: 'array', items: { type: 'string' }, description: '레시피 없을 때만: 입력받을 필드 이름. 기본 ["token"]' },
        description: { type: 'string', description: '무엇에 쓰는 값인지 한 줄' },
      },
      required: ['service'],
    },
  },
  {
    name: 'secret_call',
    description: '등록된 인증정보로 HTTP 요청을 보낸다. 등록 때 승인한 호스트로만 보내고(https), 응답 속 값은 가린다. 값 자체는 돌려주지 않는다.',
    inputSchema: {
      type: 'object',
      properties: {
        service: { type: 'string' },
        env: { type: 'string', description: '등록된 환경이 하나면 생략 가능' },
        url: { type: 'string', description: 'https URL. 호스트가 등록된 사용처와 같아야 한다' },
        method: { type: 'string', description: 'GET(기본)·POST·PUT·PATCH·DELETE' },
        headers: { type: 'object', description: '추가 헤더 (인증 헤더는 덮어쓸 수 없다)' },
        body: { type: 'string' },
      },
      required: ['service', 'url'],
    },
  },
  {
    name: 'secret_list',
    description: '등록된 인증정보(이름·환경·사용처·설명, 값 없음)와 쓸 수 있는 서비스 레시피 목록.',
    inputSchema: { type: 'object', properties: {} },
    isReadOnly: true as const,
  },
  {
    name: 'secret_remove',
    description: '등록된 인증정보를 키체인과 목록에서 지운다. 사용자가 Mac 확인 창에서 승인해야 지워진다.',
    inputSchema: { type: 'object', properties: { service: { type: 'string' }, env: { type: 'string' } }, required: ['service', 'env'] },
  },
]

// ── 등록 ───────────────────────────────────────────────────────────

/** session.start 에서 부른다 (register.tsx 의 session.start 훅 하나에 모은다) */
export type SetInput = { service?: string; env?: string; params?: Record<string, string>; hosts?: string[]; auth?: SecretAuth; fields?: string[]; description?: string }

// 등록·삭제는 모델 도구(secret_set·secret_remove)와 설정 패널 버튼이 같이 쓴다
export async function setSecret($: EngineInterface, input: SetInput): Promise<{ deny: string } | { result: string }> {
  const service = String(input.service ?? '')
  if (!NAME.test(service)) return text(`service 이름 형식이 틀렸다: ${service} ([a-z0-9_-])`, true)
  const recipe = (await loadRecipes($))[service]

  if (recipe?.scope === 'org') {
    return text(`${recipe.title} 은 회사 키라 개인 키체인에 등록하지 않는다. ${recipe.mcp ? `MCP "${recipe.mcp}" 로 연결한다.` : ''} ${recipe.how_to_get ?? ''}`.trim(), true)
  }

  let env: string, hosts: string[], auth: SecretAuth, fields: { name: string; label?: string; hint?: string }[], title: string
  if (recipe) {
    // environments 에 "*" 가 있으면 환경 이름은 자유 (예: 클러스터마다 주소가 다른 서비스)
    const envs = Object.keys(recipe.environments).filter(k => k !== '*')
    env = input.env ?? (envs.length === 1 ? envs[0]! : '')
    const target = recipe.environments[env] ?? (env ? recipe.environments['*'] : undefined)
    if (!target) return text(`${recipe.title}: env 를 골라야 한다 (${envs.join(', ') || '이름 자유'})`, true)
    // 레시피에 호스트가 비어 있으면 사용자에게 확인받은 hosts 를 쓴다 (입력창에 그대로 보인다)
    hosts = target.hosts.length > 0 ? target.hosts : (input.hosts ?? []).map(h => String(h).toLowerCase())
    if (hosts.length === 0 || !hosts.every(h => HOST.test(h))) return text(`${recipe.title}: 이 서비스는 주소가 사람마다 달라 hosts 를 사용자에게 확인받아 넘긴다`, true)
    auth = recipe.auth
    fields = recipe.fields
    title = `${recipe.title} · ${env}`
  } else {
    env = input.env ?? 'default'
    hosts = (input.hosts ?? []).map(h => String(h).toLowerCase())
    if (hosts.length === 0 || !hosts.every(h => HOST.test(h))) return text('레시피가 없는 서비스는 hosts(호스트 이름 목록)를 사용자에게 확인받아 넘긴다', true)
    if (!input.auth || !['header', 'query', 'basic'].includes(input.auth.type)) return text('레시피가 없는 서비스는 auth.type(header·query·basic)이 필요하다', true)
    auth = input.auth
    fields = (input.fields ?? (auth.type === 'basic' ? ['username', 'password'] : ['token'])).map(name => ({ name }))
    title = `${service} · ${env}`
  }
  if (!NAME.test(env) || !fields.every(f => NAME.test(f.name))) return text('env·필드 이름 형식이 틀렸다', true)

  const params: Record<string, string> = {}
  for (const [key, p] of Object.entries(recipe?.params ?? {})) {
    const v = input.params?.[key]
    if (v === undefined) return text(`${title}: params.${key}(${p.label}) 가 필요하다${p.options ? ` (${p.options.join(', ')})` : ''}`, true)
    if (p.options && !p.options.includes(v)) return text(`${title}: params.${key} 는 ${p.options.join(', ')} 중 하나`, true)
    params[key] = v
  }

  // 값을 다 받은 뒤에 한 번에 쓴다 (중간 취소면 아무것도 안 남는다)
  const values: Record<string, string> = {}
  for (const f of fields) {
    const hint = f.hint ? `\n${f.hint}` : ''
    const v = await askHidden($, `[${title}] ${f.label ?? f.name} 을 붙여 넣으세요.${hint}\n\n이 값은 다음 주소로만 보냅니다:\n${hosts.join(', ')}`)
    if (v === null) return text('사용자가 취소했다. 아무것도 저장하지 않았다.')
    values[f.name] = v
  }
  for (const f of fields) await keychainWrite($, `${service}/${env}/${f.name}`, values[f.name]!)

  const reg = await loadRegistry($)
  const entry: SecretEntry = {
    service, env, title, hosts, auth, fields: fields.map(f => f.name), params,
    description: input.description ?? recipe?.description ?? '', created: new Date().toISOString().slice(0, 10),
  }
  reg.entries[entryKey(service, env)] = entry
  await saveRegistry($, reg)
  return text(`저장됨: ${service}/${env} → ${hosts.join(', ')}. 값은 키체인에만 있다. 이제 secret_call 로 쓴다.`)
}

export async function removeSecret($: EngineInterface, input: { service?: string; env?: string }): Promise<{ deny: string } | { result: string }> {
  const reg = await loadRegistry($)
  const key = entryKey(String(input.service ?? ''), String(input.env ?? ''))
  const entry = reg.entries[key]
  if (!entry) return text(`${key} 는 등록되지 않았다`, true)
  if (!(await confirm($, `${entry.title} (${key}) 인증정보를 지울까요?\n키체인에서 삭제되며 되돌릴 수 없습니다.`, '삭제'))) {
    return text('사용자가 취소했다. 지우지 않았다.')
  }
  for (const f of entry.fields) await keychainDelete($, `${entry.service}/${entry.env}/${f}`)
  delete reg.entries[key]
  await saveRegistry($, reg)
  return text(`지웠다: ${key}`)
}

export async function registerSecretTools($: EngineInterface): Promise<void> {
  for (const spec of SPECS) await $.tool.register({ ...spec, isDeferred: false })
}

export const registerSecret: Register = on => {
  // secret_set
  on('tool.run', { tool: TOOL.set }, async ($, e) => setSecret($, e as unknown as SetInput))
    .catch(($, e, next) => next.called ? next(e) : text('secret_set 처리 중 오류. 아무것도 확인되지 않았다.', true))

  // secret_call
  on('tool.run', { tool: TOOL.call }, async ($, e) => {
    const input = e as unknown as { service?: string; env?: string; url?: string; method?: string; headers?: Record<string, string>; body?: string }
    const reg = await loadRegistry($)
    const service = String(input.service ?? '')
    const candidates = Object.values(reg.entries).filter(x => x.service === service)
    const entry = input.env ? reg.entries[entryKey(service, input.env)] : candidates.length === 1 ? candidates[0] : undefined
    if (!entry) {
      return text(candidates.length > 1
        ? `${service}: env 를 골라야 한다 (${candidates.map(c => c.env).join(', ')})`
        : `${service}${input.env ? `/${input.env}` : ''} 는 등록되지 않았다. secret_set 으로 먼저 등록한다.`, true)
    }
    const url = String(input.url ?? '')
    const host = httpsHost(url)
    if (!host) return text('https URL 만 보낼 수 있다', true)
    if (!entry.hosts.includes(host)) return text(`${entry.service}/${entry.env} 는 ${entry.hosts.join(', ')} 전용이다. ${host} 로는 보내지 않는다.`, true)

    const values: Record<string, string> = { ...entry.params }
    const secrets: string[] = []
    for (const f of entry.fields) {
      const v = await keychainRead($, `${entry.service}/${entry.env}/${f}`)
      if (v === null) return text(`${entry.service}/${entry.env}/${f} 를 키체인에서 읽지 못했다. 키체인이 잠겨 있으면 화면 잠금을 풀고, 항목이 없으면 secret_set 으로 다시 등록한다.`, true)
      values[f] = v
      secrets.push(v)
    }
    const built = applyAuth(entry.auth, url, values)
    const authNames = new Set(Object.keys(built.headers).map(k => k.toLowerCase()))
    const extra = Object.fromEntries(Object.entries(input.headers ?? {}).filter(([k]) => !authNames.has(k.toLowerCase())))
    const method = String(input.method ?? 'GET').toUpperCase()

    const res = await $.http.fetch(built.url, {
      method, headers: { ...extra, ...built.headers }, body: input.body, redirect: 'manual', timeoutMs: 30_000,
    })
    let body = res.text.length > MAX_BODY ? `${res.text.slice(0, MAX_BODY)}\n…(잘림)` : res.text
    body = maskValues(body, secrets)
    body = await $.session.redact(body)
    const location = res.status >= 300 && res.status < 400 ? `\n(다른 주소로 넘기려 했다: 따라가지 않음)` : ''
    return { result: `HTTP ${res.status}${location}\n${body}` }
  }).catch(($, e, next) => next.called ? next(e) : text('secret_call 처리 중 오류. 요청은 보내지 않았거나 결과를 확인하지 못했다.', true))

  // secret_list
  on('tool.run', { tool: TOOL.list }, async $ => {
    const reg = await loadRegistry($)
    const recipes = await loadRecipes($)
    const registered = Object.values(reg.entries).map(x => ({ service: x.service, env: x.env, hosts: x.hosts, description: x.description, created: x.created }))
    const available = Object.values(recipes).map(r => ({
      service: r.service, title: r.title, scope: r.scope, mcp: r.mcp ?? null,
      environments: Object.keys(r.environments), params: Object.keys(r.params ?? {}), constraints: r.constraints ?? [],
    }))
    return { result: JSON.stringify({ registered, recipes: available }, null, 2) }
  })

  // secret_remove
  on('tool.run', { tool: TOOL.remove }, async ($, e) => removeSecret($, e as unknown as { service?: string; env?: string }))

  // 차단: 값을 꺼내 보거나 사용처 목록을 몰래 바꾸는 시도
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const hit = bashLeak(String((e as unknown as { command?: string }).command ?? ''))
    if (hit) {
      return { deny: `인증정보 보호: Bash 에서 ${hit} 는 쓰지 않는다. 인증정보는 secret_set · secret_call · secret_list · secret_remove 로만 다룬다.` }
    }
    return next(e)
  }).catch(($, e, next) => next.called ? next(e) : { deny: '인증정보 보호 판정 실패: 안전을 위해 이번 호출은 막았다. 다시 시도한다.' })

  on('tool.call', { tool: /^(Edit|Write|NotebookEdit)$/ }, async ($, e, next) => {
    const args = e as unknown as { file_path?: string; notebook_path?: string }
    const target = args.file_path ?? args.notebook_path ?? ''
    if (EDIT_TOOLS.has(e.tool) && target.endsWith(`/${REGISTRY}`)) {
      return { deny: '인증정보 보호: 사용처 목록(secrets.json)은 직접 고치지 않는다. secret_set 으로 다시 등록하면 사용자가 입력창에서 확인한다.' }
    }
    return next(e)
  }).catch(($, e, next) => next.called ? next(e) : { deny: '인증정보 보호 판정 실패: 안전을 위해 이번 호출은 막았다. 다시 시도한다.' })
}
