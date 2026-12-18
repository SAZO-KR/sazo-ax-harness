import { expect, test } from 'claude-code/testing'
import { memorySection, narrowFileMemory, profileNotes, profileNotesSection } from '../hooks/register'

const BUILTIN = { id: 'memory', scope: 'session' as const, text: '# Memory\n\nYou have a persistent file-based memory at `/Users/u/.claude/projects/p/memory/`. This directory already exists — write to it directly with the Write tool.' }
const OTHER = { id: 'lean_body', scope: 'shared' as const, text: 'base' }
const ON = { file_memory: 'local_only' as const, tiers: {} }

test('local_only: 기본 메모리 안내를 사내 기억 기준으로 바꾼다', () => {
  const r = narrowFileMemory([OTHER, BUILTIN], ON)
  expect(r.missing).toBe(false)
  expect(r.sections.length).toBe(2)
  expect(r.sections[0]).toBe(OTHER)
  const m = r.sections[1]!
  expect(m.id).toBe('memory')
  expect(m.scope).toBe('session')
  expect(m.text).toMatch(/hindsight_personal 의 retain/)
  expect(m.text).toMatch(/`\/Users\/u\/\.claude\/projects\/p\/memory\/` 는 이 컴퓨터에서만 의미 있는 것/)
  expect(m.text).not.toMatch(/write to it directly/)
})

test('설정이 꺼져 있으면 그대로 둔다', () => {
  const list = [OTHER, BUILTIN]
  expect(narrowFileMemory(list, { tiers: {} }).sections).toBe(list)
  expect(narrowFileMemory(list, null).sections).toBe(list)
  expect(narrowFileMemory(list, null).missing).toBe(false)
})

test('사내 기억을 못 쓸 때만 파일 메모리로 물러난다고 안내한다', () => {
  const m = narrowFileMemory([BUILTIN], ON).sections[0]!
  expect(m.text).toMatch(/끝내 쓸 수 없을 때만 아래 파일 메모리에/)
  expect(m.text).toMatch(/ToolSearch 로 hindsight_personal/)
})

test('섹션이나 파일 위치를 못 찾으면 바꾸지 않고 missing', () => {
  const noSection = [OTHER]
  expect(narrowFileMemory(noSection, ON)).toEqual({ sections: noSection, missing: true })
  const changed = [{ ...BUILTIN, text: '# Memory\n\nsomething else' }]
  expect(narrowFileMemory(changed, ON)).toEqual({ sections: changed, missing: true })
})

test('기억 섹션: 연결 중으로 보여도 단정하지 않고 도구를 찾아본 뒤 규칙대로 쓴다', () => {
  const pending = memorySection('기억: 커넥터 추가 필요', { tiers: { company: { bank: 'sazo', write: 'never' } } })
  expect(pending).toMatch(/ToolSearch 로 hindsight 도구를 찾아보고/)
  expect(pending).toMatch(/끝내 없을 때만/)
  expect(pending).toMatch(/hindsight_personal 의 retain/)
  expect(pending).toMatch(/company: sazo/)
  expect(pending).not.toMatch(/기억 도구를 쓸 수 없다/)
  const ok = memorySection('기억: 연결됨 · 도구 105', null)
  expect(ok).not.toMatch(/ToolSearch 로 hindsight/)
  expect(ok).toMatch(/hindsight_personal 의 retain/)
})

test('profile 기억: 청크 원문을 겹치지 않게 뽑고, 없으면 요약 사실을 쓴다', () => {
  const withChunks = { results: [{ text: '요약 | Involving: X' }], chunks: { a: { chunk_text: '결론부터 말한다.' }, b: { chunk_text: '결론부터  말한다.' }, c: { chunk_text: '한국어로 답한다.' } } }
  expect(profileNotes(withChunks)).toEqual(['결론부터 말한다.', '한국어로 답한다.'])
  expect(profileNotes({ results: [{ text: '호칭은 생략한다. | Involving: 사용자' }] })).toEqual(['호칭은 생략한다.'])
  expect(profileNotes(null)).toEqual([])
  const many = { chunks: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`k${i}`, { chunk_text: `메모 ${i} ${'가'.repeat(150)}` }])) }
  const capped = profileNotes(many)
  expect(capped.length <= 40).toBe(true)
  expect(capped.join('').length <= 8000).toBe(true)
  const section = profileNotesSection(['결론부터 말한다.'])
  expect(section).toMatch(/^# 내 일하는 방식/)
  expect(section).toMatch(/- 결론부터 말한다\./)
})
