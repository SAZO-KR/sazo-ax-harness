import type { EngineInterface, Register } from 'claude-code'

import type { IssueState } from '../types'

// 이슈 모드 (선택 기능): /ax-harness:linear-pickup 이 만든 상태 파일에 세션이 묶여 있을 때만 돈다.
//   상태 파일: ~/.claude/ax-harness/issues/<이슈 ID>.json, session_id 로 세션 하나에 묶인다.
//   묶인 파일이 없으면 아래 훅은 아무것도 하지 않는다.
// 1. 지시마다 현재 이슈·완료 기준을 넣는다 (막지 않음, 주제 이탈은 모델이 CLASSIFY)
// 2. 수정 범위(allowed_paths) 밖 편집을 거부한다. 한계: Bash 로 파일을 바꾸는 건 못 잡는다
// 3. 편집했는데 검증 기록(verify)이 비었으면 멈춤을 한 번 막는다
// 원형: space-harness 의 issue-context · issue-scope-guard · issue-verify-gate (settings 훅) 를 모드로 옮김.

const ISSUES_DIR = '.claude/ax-harness/issues'
const EDIT_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])

async function issuesDir($: EngineInterface): Promise<string> {
  return `${await $.env.get('HOME')}/${ISSUES_DIR}`
}

/** 이 세션에 묶인 상태와 파일 경로. 없으면 null */
export async function loadIssue($: EngineInterface, sessionId: string): Promise<{ state: IssueState; path: string } | null> {
  const dir = await issuesDir($)
  if (!sessionId || !(await $.fs.exists(dir))) return null
  for (const entry of await $.fs.list(dir)) {
    if (entry.kind !== 'file' || !entry.name.endsWith('.json')) continue
    const path = `${dir}/${entry.name}`
    try {
      const state = JSON.parse(await $.fs.read(path)) as IssueState
      if (state.session_id === sessionId) return { state, path }
    } catch {
      // 깨진 파일은 건너뛴다
    }
  }
  return null
}

/** glob 한 개를 정규식으로: ** 는 경로 구분자 포함, * · ? 는 한 마디 안 */
export function globToRegExp(glob: string): RegExp {
  let out = ''
  for (let i = 0; i < glob.length; i++) {
    const c = glob.charAt(i)
    if (c === '*' && glob[i + 1] === '*') {
      out += '.*'
      i++
      if (glob[i + 1] === '/') i++ // a/**/b 가 a/b 도 맞게
    } else if (c === '*') out += '[^/]*'
    else if (c === '?') out += '[^/]'
    else out += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`)
}

/** 패턴을 절대경로로: ~ 는 HOME, 상대경로는 세션 작업 폴더 기준 */
export function resolvePattern(pattern: string, home: string, cwd: string): string {
  if (pattern === '~' || pattern.startsWith('~/')) return home + pattern.slice(1)
  return pattern.startsWith('/') ? pattern : `${cwd.replace(/\/$/, '')}/${pattern}`
}

export function isAllowed(path: string, patterns: string[], home: string, cwd: string): boolean {
  return patterns.some(p => globToRegExp(resolvePattern(p, home, cwd)).test(path))
}

export function issueContext(state: IssueState, path: string): string {
  const criteria = state.acceptance.length > 0 ? state.acceptance.join('; ') : '(미정 — BOUND 먼저)'
  return [
    `[이슈 모드] 현재 이슈 ${state.issue} ${state.title ?? ''} (상태 파일 ${path}). 완료 기준: ${criteria}.`,
    '이번 지시가 이 이슈 밖의 새 작업이면 CLASSIFY: 작업하지 말고 상태 파일 notes 에 한 줄 기록만 한 뒤,',
    '"현재 이슈와 무관 — 기록만 했다, 진행하려면 다른 세션에서" 라고 알린다. 현재 이슈에 필요한 질문·후속이면 그대로 진행한다.',
  ].join(' ')
}

export const registerIssueMode: Register = on => {
  on('prompt.submit', async ($, e, next) => {
    if (e.command || e.isMeta) return next(e)
    const bound = await loadIssue($, await $.session.id())
    if (!bound) return next(e)
    return next({ ...e, context: [...(e.context ?? []), issueContext(bound.state, bound.path)] })
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    if (!EDIT_TOOLS.has(e.tool)) return next(e)
    const bound = await loadIssue($, await $.session.id())
    if (!bound) return next(e)
    const args = e as unknown as { file_path?: string; notebook_path?: string }
    const target = args.file_path ?? args.notebook_path ?? ''
    const home = await $.env.get('HOME') ?? ''
    const dir = await issuesDir($)
    if (target.startsWith(`${dir}/`)) return next(e) // 상태 파일 자체(notes · verify 기록)는 항상 허용
    const { state, path } = bound
    if (!isAllowed(target, state.allowed_paths, home, await $.session.cwd())) {
      return {
        deny: `[${state.issue}] 수정 범위 밖: ${target}. CLASSIFY — 이 이슈 완료에 꼭 필요하면 사용자에게 범위 확장을 묻고, `
          + `승인되면 상태 파일(${path})의 allowed_paths 에 추가한다. 아니면 notes 에 기록만 하고 손대지 않는다.`,
      }
    }
    if (!state.edited) await $.fs.write(path, JSON.stringify({ ...state, edited: true }, null, 2))
    return next(e)
  }).catch(($, e, next) => next(e)) // 판정이 실패하면 막지 않는다 (선택 기능)

  on('classic.Stop', async ($, e, next) => {
    const result = await next(e)
    if (e.stop_hook_active || result.block) return result
    const bound = await loadIssue($, e.session_id)
    if (!bound || !bound.state.edited || bound.state.verify.length > 0) return result
    return {
      ...result,
      block: `[${bound.state.issue}] VERIFY 미완: 파일을 고쳤는데 검증 기록이 없다. 구현이 끝났으면 완료 기준마다 검증을 실행하고 `
        + `명령과 결과를 상태 파일(${bound.path})의 verify 에 적는다. 아직 구현 중이거나 사용자 답을 기다리는 중이면 그렇다고 말하고 멈춘다.`,
    }
  }).catch(($, e, next) => next(e))
}
