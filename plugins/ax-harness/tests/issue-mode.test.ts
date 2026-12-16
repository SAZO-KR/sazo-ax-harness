import { expect, test } from 'claude-code/testing'

import { globToRegExp, isAllowed } from '../hooks/issue-mode'

// 이슈 모드: 상태 파일이 이 세션에 묶였을 때만 범위 밖 편집 거부 · 지시 주입 · 검증 게이트.
const HOME = '/h'
const DIR = `${HOME}/.claude/ax-harness/issues`

function issue(sessionId: string, extra: object = {}) {
  return JSON.stringify({
    issue: 'BE-1', session_id: sessionId, title: '테스트 이슈',
    acceptance: ['API 가 200'], allowed_paths: ['src/**', '~/notes/*.md'], verify: [], notes: [], ...extra,
  })
}

function stubEngine(on: Parameters<Parameters<typeof test>[1]>[1], files: Record<string, string>) {
  on('env.get', () => ({ value: HOME }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('fs.exists', (_, e) => ({ value: String(e.path) === DIR || String(e.path) in files }))
  on('fs.list', () => ({
    value: Object.keys(files).filter(p => p.startsWith(`${DIR}/`)).map(p => ({ name: p.slice(DIR.length + 1), kind: 'file' as const, size: 1, modifiedAt: 0 })),
  }))
  on('fs.read', (_, e) => {
    const text = files[String(e.path)]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('fs.write', (_, e) => {
    files[String(e.path)] = String(e.text)
    return { value: undefined }
  })
  on('tool.call', () => ({ result: { ok: true } as never }))
  on('classic.Stop', () => ({}))
}

test('glob: ** 는 하위 전부, * 는 한 마디', () => {
  expect(globToRegExp('/repo/src/**').test('/repo/src/a/b.ts')).toBe(true)
  expect(globToRegExp('/repo/src/**/x.ts').test('/repo/src/x.ts')).toBe(true)
  expect(globToRegExp('/repo/*.md').test('/repo/a/b.md')).toBe(false)
  expect(isAllowed('/h/notes/a.md', ['~/notes/*.md'], HOME, '/repo')).toBe(true)
  expect(isAllowed('/repo/src/a.ts', ['src/**'], HOME, '/repo')).toBe(true)
})

test('묶인 이슈가 없으면 아무것도 막지 않는다', async ($, on) => {
  const files: Record<string, string> = { [`${DIR}/BE-1.json`]: issue('other') }
  stubEngine(on, files)
  const ran = await $.tool.call({ tool: 'Write', file_path: '/etc/x', content: '' })
  expect(ran.deny).toBeUndefined()
  const stop = await $.classic.Stop({ stop_hook_active: false })
  expect(stop.block).toBeUndefined()
})

test('범위 밖 편집은 거부, 범위 안은 통과하고 edited 를 남긴다', async ($, on) => {
  const files: Record<string, string> = { [`${DIR}/BE-1.json`]: issue('s1') }
  stubEngine(on, files)

  const denied = await $.tool.call({ tool: 'Edit', file_path: '/repo/README.md', old_string: 'a', new_string: 'b' })
  expect(String(denied.deny)).toContain('수정 범위 밖')

  const ok = await $.tool.call({ tool: 'Edit', file_path: '/repo/src/a.ts', old_string: 'a', new_string: 'b' })
  expect(ok.deny).toBeUndefined()
  expect(JSON.parse(files[`${DIR}/BE-1.json`] ?? '{}').edited).toBe(true)

  const own = await $.tool.call({ tool: 'Write', file_path: `${DIR}/BE-1.json`, content: '{}' })
  expect(own.deny).toBeUndefined()
})

test('편집 후 검증 기록이 없으면 멈춤을 한 번 막는다', async ($, on) => {
  const files: Record<string, string> = { [`${DIR}/BE-1.json`]: issue('s1', { edited: true }) }
  stubEngine(on, files)

  const first = await $.classic.Stop({ stop_hook_active: false, session_id: 's1' })
  expect(String(first.block)).toContain('VERIFY 미완')
  const again = await $.classic.Stop({ stop_hook_active: true, session_id: 's1' })
  expect(again.block).toBeUndefined()

  files[`${DIR}/BE-1.json`] = issue('s1', { edited: true, verify: ['curl → 200'] })
  const done = await $.classic.Stop({ stop_hook_active: false, session_id: 's1' })
  expect(done.block).toBeUndefined()
})

test('지시마다 현재 이슈를 넣고, 슬래시 명령엔 넣지 않는다', async ($, on) => {
  const files: Record<string, string> = { [`${DIR}/BE-1.json`]: issue('s1') }
  stubEngine(on, files)
  const seen: (readonly string[] | undefined)[] = []
  on('prompt.submit', (_, e) => {
    seen.push(e.context)
    return { text: e.text, context: e.context }
  })

  await $.prompt.submit({ text: '로그인 API 고쳐줘' })
  expect(seen[0]?.join('\n')).toContain('[이슈 모드] 현재 이슈 BE-1')

  await $.prompt.submit({ text: '/compact', command: { name: 'compact', args: '' } })
  expect(seen[1]?.join('\n') ?? '').not.toContain('[이슈 모드]')
})
