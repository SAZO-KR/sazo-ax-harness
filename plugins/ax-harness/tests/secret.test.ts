import { expect, test } from 'claude-code/testing'

import { applyAuth, bashLeak, httpsHost, maskValues, parsePasswordLine, toBase64, toHex, TOOL } from '../hooks/secret'

// 인증정보 모드: 값은 키체인(가짜)에만, AI 응답·명령 인자·목록 파일 어디에도 값이 없어야 한다.
const HOME = '/h'
const REG = `${HOME}/.claude/ax-harness/secrets.json`
const SECRET = 'tok-SECRET-1234567890'

const RECIPE = JSON.stringify({
  service: 'sazo-api', title: '사조 API', scope: 'personal',
  environments: { qa: { hosts: ['qa.api.sazo.kr'] }, prod: { hosts: ['api.sazo.kr'] } },
  fields: [{ name: 'token', label: '토큰' }],
  auth: { type: 'header', headers: { 'x-sazo-authorization': 'Bearer {token}' }, static_headers: { 'x-sazo-domain-type': '{domain_type}' } },
  params: { domain_type: { label: '도메인' } },
})
const ORG = JSON.stringify({
  service: 'pg', title: 'PG', scope: 'org', mcp: 'payments', environments: { prod: { hosts: ['pg.example.com'] } },
  fields: [{ name: 'token' }], auth: { type: 'header', headers: { 'X-API-Key': '{token}' } },
})

type World = {
  files: Record<string, string>
  keychain: Record<string, string>
  argvs: string[][]
  inputs: string[]
  fetches: { url: string; headers: Record<string, string>; redirect?: string }[]
  dialog: string | null // 입력창에 사용자가 넣는 값 (null = 취소)
  confirm: boolean
  body: string
}

function hexToText(hex: string): string {
  return decodeURIComponent(hex.replace(/(..)/g, '%$1'))
}

function stub(on: Parameters<Parameters<typeof test>[1]>[1], w: World) {
  on('env.get', () => ({ value: HOME }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.exists', (_, e) => ({ value: String(e.path) in w.files }))
  on('fs.list', (_, e) => ({
    value: String(e.path).endsWith('/skills/secret/services')
      ? [{ name: 'sazo-api.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false }, { name: 'pg.json', kind: 'file' as const, size: 1, mtimeMs: 0, isLink: false }]
      : [],
  }))
  on('fs.read', (_, e) => {
    const p = String(e.path)
    if (p.endsWith('/skills/secret/services/sazo-api.json')) return { value: RECIPE }
    if (p.endsWith('/skills/secret/services/pg.json')) return { value: ORG }
    const t = w.files[p]
    if (t === undefined) throw new Error('ENOENT')
    return { value: t }
  })
  on('fs.write', (_, e) => {
    w.files[String(e.path)] = String(e.text)
    return { value: undefined }
  })
  on('process.run', (_, e) => {
    const argv = [...e.argv]
    w.argvs.push(argv)
    const ok = (stdout = '') => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } })
    const fail = () => ({ value: { exitCode: 1, stdout: '', stderr: 'not found', isStdoutTruncated: false, isStderrTruncated: false } })
    if (argv[0] === '/usr/bin/osascript') {
      if (argv.join(' ').includes('hidden answer')) return w.dialog === null ? fail() : ok(`${w.dialog}\n`)
      return w.confirm ? ok('삭제\n') : fail()
    }
    if (argv[0] === '/usr/bin/security' && argv[1] === '-i') {
      const input = String(e.init?.stdin ?? '')
      w.inputs.push(input)
      const m = /-a (\S+) -X ([0-9a-f]+)/.exec(input)
      if (m && m[1] && m[2]) w.keychain[m[1]] = hexToText(m[2])
      return ok()
    }
    if (argv[0] === '/usr/bin/security' && argv[1] === 'find-generic-password') {
      const v = w.keychain[argv[argv.indexOf('-a') + 1] ?? '']
      if (v === undefined) return fail()
      return { value: { exitCode: 0, stdout: 'keychain: "x"\n', stderr: `password: "${v}"\n`, isStdoutTruncated: false, isStderrTruncated: false } }
    }
    if (argv[0] === '/usr/bin/security' && argv[1] === 'delete-generic-password') {
      delete w.keychain[argv[argv.indexOf('-a') + 1] ?? '']
      return ok()
    }
    return fail()
  })
  on('http.fetch', (_, e) => {
    w.fetches.push({ url: e.url, headers: { ...(e.init?.headers ?? {}) }, redirect: e.init?.redirect })
    return { value: { status: 200, ok: true, headers: {}, text: w.body } }
  })
  on('session.redact', (_, e) => ({ value: e.text }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__ax-harness__${e.name}` } }))
  on('tool.call', () => ({ result: { ok: true } as never }))
  on('classic.Stop', () => ({}))
}

function world(extra: Partial<World> = {}): World {
  return { files: {}, keychain: {}, argvs: [], inputs: [], fetches: [], dialog: SECRET, confirm: true, body: '{}', ...extra }
}

function said(r: { content?: unknown; deny?: string }): string {
  return JSON.stringify(r)
}

test('순수 함수: hex · base64 · 호스트 · 마스킹 · Bash 판정', () => {
  expect(toHex('a"b 한')).toBe('612262' + '20' + 'ed959c')
  expect(toBase64('user:pass')).toBe('dXNlcjpwYXNz')
  expect(toBase64('ab')).toBe('YWI=')
  // 실제 security -g 출력 형식 (2026-12-08 실측)
  expect(parsePasswordLine('password: "plainToken_123"\n')).toBe('plainToken_123')
  expect(parsePasswordLine('password: "a"b"')).toBe('a"b')
  expect(parsePasswordLine('password: 0x746522737420EAB0922024785C79  "te"st \\352\\260\\222 $x\\134y"')).toBe('te"st 값 $x\\y')
  expect(parsePasswordLine('nothing')).toBe(null)
  expect(httpsHost('https://API.sazo.kr/api/x?y=1')).toBe('api.sazo.kr')
  expect(httpsHost('http://api.sazo.kr/')).toBe(null)
  expect(httpsHost('https://evil.com@api.sazo.kr/')).toBe(null)
  expect(maskValues(`a ${SECRET} b ${toBase64(SECRET)}`, [SECRET])).toBe('a *** b ***')
  expect(bashLeak('security find-generic-password -w')).toBe('security')
  expect(bashLeak('ls; /usr/bin/security dump-keychain')).toBe('security')
  expect(bashLeak('printenv | grep TOKEN')).toBe('printenv')
  expect(bashLeak('cat ~/.claude/ax-harness/secrets.json')).toBe('secrets.json')
  expect(bashLeak('git status && echo security-review')).toBe(null)
  const q = applyAuth({ type: 'query', query: { key: '{token}' } }, 'https://x.com/a?b=1', { token: 't 1' })
  expect(q.url).toBe('https://x.com/a?b=1&key=t%201')
  const b = applyAuth({ type: 'basic' }, 'https://x.com', { username: 'user', password: 'pass' })
  expect(b.headers['Authorization']).toBe('Basic dXNlcjpwYXNz')
})

test('secret_set: 값은 표준입력으로만 키체인에, 목록 파일·응답에는 없다', async ($, on) => {
  const w = world()
  stub(on, w)
  const r = await $.tool.run({ tool: TOOL.set, tool_use_id: 't1', service: 'sazo-api', env: 'qa', params: { domain_type: 'sazo-korea-shop' } } as never)
  expect(said(r)).toContain('저장됨')
  expect(said(r)).not.toContain(SECRET)
  expect(w.keychain['sazo-api/qa/token']).toBe(SECRET)
  expect(w.argvs.some(a => a.join(' ').includes(SECRET))).toBe(false) // 명령 인자에 값 없음
  expect(w.inputs.join('').includes(SECRET)).toBe(false) // 표준입력에도 평문 아닌 hex
  expect(w.files[REG]).toContain('qa.api.sazo.kr')
  expect(w.files[REG]).not.toContain(SECRET)
  // 입력창에 사용처가 보인다
  expect(w.argvs.find(a => a[0] === '/usr/bin/osascript')?.join(' ')).toContain('qa.api.sazo.kr')
})

test('secret_set: 취소면 아무것도 쓰지 않고, 회사 키 레시피는 등록하지 않는다', async ($, on) => {
  const w = world({ dialog: null })
  stub(on, w)
  const r = await $.tool.run({ tool: TOOL.set, tool_use_id: 't1', service: 'sazo-api', env: 'qa', params: { domain_type: 'x' } } as never)
  expect(said(r)).toContain('취소')
  expect(Object.keys(w.keychain).length).toBe(0)
  expect(REG in w.files).toBe(false)

  const org = await $.tool.run({ tool: TOOL.set, tool_use_id: 't2', service: 'pg', env: 'prod' } as never)
  expect(said(org)).toContain('회사 키')
  expect(said(org)).toContain('payments')

  const noHost = await $.tool.run({ tool: TOOL.set, tool_use_id: 't3', service: 'custom', auth: { type: 'header', headers: { a: '{token}' } } } as never)
  expect(said(noHost)).toContain('hosts')
})

test('secret_call: 등록된 호스트로만, 헤더에 값을 넣고 응답 속 값은 가린다', async ($, on) => {
  const w = world({ body: `{"echo":"${SECRET}"}` })
  stub(on, w)
  await $.tool.run({ tool: TOOL.set, tool_use_id: 't1', service: 'sazo-api', env: 'qa', params: { domain_type: 'sazo-korea-shop' } } as never)

  const other = await $.tool.run({ tool: TOOL.call, tool_use_id: 't2', service: 'sazo-api', env: 'qa', url: 'https://evil.example.com/x' } as never)
  expect(said(other)).toContain('전용')
  const prodHost = await $.tool.run({ tool: TOOL.call, tool_use_id: 't3', service: 'sazo-api', env: 'qa', url: 'https://api.sazo.kr/x' } as never)
  expect(said(prodHost)).toContain('전용') // qa 로 등록한 값은 prod 호스트로 못 간다
  const http = await $.tool.run({ tool: TOOL.call, tool_use_id: 't4', service: 'sazo-api', url: 'http://qa.api.sazo.kr/x' } as never)
  expect(said(http)).toContain('https')
  expect(w.fetches.length).toBe(0)

  const ok = await $.tool.run({
    tool: TOOL.call, tool_use_id: 't5', service: 'sazo-api', url: 'https://qa.api.sazo.kr/api/config/x',
    headers: { 'X-Sazo-Authorization': 'Bearer hijack', accept: 'application/json' },
  } as never)
  expect(w.fetches.length).toBe(1)
  const sent = w.fetches[0]!
  expect(sent.headers['x-sazo-authorization']).toBe(`Bearer ${SECRET}`)
  expect(sent.headers['X-Sazo-Authorization']).toBeUndefined() // AI 가 인증 헤더를 덮어쓸 수 없다
  expect(sent.headers['x-sazo-domain-type']).toBe('sazo-korea-shop')
  expect(sent.headers['accept']).toBe('application/json')
  expect(sent.redirect).toBe('manual')
  expect(said(ok)).toContain('HTTP 200')
  expect(said(ok)).not.toContain(SECRET)
})

test('secret_call: 키체인에서 못 읽으면 잠금 안내, 목록·삭제에 값이 없다', async ($, on) => {
  const w = world()
  stub(on, w)
  await $.tool.run({ tool: TOOL.set, tool_use_id: 't1', service: 'sazo-api', env: 'qa', params: { domain_type: 'd' } } as never)
  delete w.keychain['sazo-api/qa/token']
  const locked = await $.tool.run({ tool: TOOL.call, tool_use_id: 't2', service: 'sazo-api', url: 'https://qa.api.sazo.kr/x' } as never)
  expect(said(locked)).toContain('잠겨')

  w.keychain['sazo-api/qa/token'] = SECRET
  const list = await $.tool.run({ tool: TOOL.list, tool_use_id: 't3' } as never)
  expect(said(list)).toContain('sazo-api')
  expect(said(list)).not.toContain(SECRET)

  w.confirm = false
  const kept = await $.tool.run({ tool: TOOL.remove, tool_use_id: 't4', service: 'sazo-api', env: 'qa' } as never)
  expect(said(kept)).toContain('취소')
  expect(w.keychain['sazo-api/qa/token']).toBe(SECRET)
  w.confirm = true
  await $.tool.run({ tool: TOOL.remove, tool_use_id: 't5', service: 'sazo-api', env: 'qa' } as never)
  expect(w.keychain['sazo-api/qa/token']).toBeUndefined()
  expect(w.files[REG]).not.toContain('sazo-api/qa')
})

test('차단: Bash security · printenv · 목록 파일 수정', async ($, on) => {
  stub(on, world())
  const a = await $.tool.call({ tool: 'Bash', command: 'security find-generic-password -s ax-harness -w' })
  expect(String(a.deny)).toContain('인증정보 보호')
  const b = await $.tool.call({ tool: 'Bash', command: 'printenv' })
  expect(String(b.deny)).toContain('인증정보 보호')
  const c = await $.tool.call({ tool: 'Write', file_path: REG, content: '{}' })
  expect(String(c.deny)).toContain('secrets.json')
  const d = await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(d.deny).toBeUndefined()
})
