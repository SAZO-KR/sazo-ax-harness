// ax-harness 화면 계층의 데이터 형식.
// view.json(사용자 정의) → 수집 → snapshot.json(파생) → 그리기(Claude Code 모드 · 파세오 화면).
// 파세오 플러그인(paseo/ax-paseo/shared/view.ts)이 같은 형식을 쓴다. 바꾸면 둘 다 고친다.

/** view.json 의 위젯 하나 */
export type WidgetSpec = {
  id: string
  title?: string
  /** 회사 위젯 목록(hooks/catalog.ts)의 id 를 가리킨다. 있으면 정의는 목록에서 가져온다 */
  use?: string
  /** 패널 안 순서. 없으면 목록 순서 */
  order?: number
  /** 어디에 보일지. 없으면 켜진 채널 전부 */
  place?: Place[]
  /** 패널에서 접힌 채로 시작 */
  collapsed?: boolean
  /** linear-*: 커넥터 id (connections.json) */
  connector?: string
  /** linear-*: 판정 값 */
  params?: LinearParams
  /**
   * memory: 사내 기억 연결 단계 · servers: MCP 서버 상태별 개수
   * mcp: MCP 도구 결과를 세어 막대로 (Linear 등, Claude Code 세션에서만 수집)
   * bars/text: command 출력 (Claude Code · 파세오 둘 다 수집)
   */
  kind: 'memory' | 'servers' | 'mcp' | 'bars' | 'text' | 'linear-now' | 'linear-team' | 'linear-cycle' | 'linear-inbox'
  /** mcp: /mcp 에 보이는 서버 이름 (예: "claude.ai Linear") */
  server?: string
  /** mcp: 도구 이름 (예: "linear-ListIssues"). 읽기 도구만 */
  tool?: string
  /** mcp: 도구 인자 */
  args?: Record<string, unknown>
  /** mcp: 결과 JSON 에서 목록이 있는 키 (예: "issues"). 없으면 결과 자체가 목록 */
  items?: string
  /** mcp: 이 필드 값별로 센다 (예: "status"). 없으면 총 개수 한 줄 */
  groupBy?: string
  /** bars/text: argv. bars 는 [{"label","value"}] JSON 을 출력 */
  command?: string[]
}

export type Place = 'pane' | 'band' | 'status'

export type LinearParams = {
  /** linear-team · linear-cycle: Linear 팀 키. 없으면 내 프로필의 팀 */
  team?: string
  /** 진행 중 이 일수 이상이면 멈춤 */
  stale_started_days?: number
  /** 리뷰 대기 이 일수 이상이면 멈춤 */
  stale_review_days?: number
  /** 리뷰 대기로 볼 상태 이름 */
  review_states?: string[]
  /** 목록 줄 수 */
  list?: number
}

/** 회사 위젯 목록(hooks/catalog.ts)의 위젯 하나. 읽기 도구만, command 없음 */
export type CatalogWidget = WidgetSpec & {
  summary: string
  audience: 'all' | 'dev' | 'lead'
  /** 고르지 않아도 처음부터 보이는 기본 배치 */
  default?: boolean
}

export type Catalog = { version: 1; widgets: CatalogWidget[] }

export type ViewSpec = {
  /** 2: 위젯마다 use · order · place. 없거나 1이면 목록 순서 · 켜진 채널 전부로 읽는다 */
  version?: number
  display?: Partial<Display>
  widgets?: WidgetSpec[]
}

export type Display = { status: boolean; band: boolean; pane: boolean }

export type Bar = { label: string; value: number }

/** 숫자 칸 하나 */
export type Tile = { label: string; value: number; tone?: 'warning' | 'error' }

/** 짧은 목록 한 줄 */
export type Item = { mark: string; key: string; title: string; note: string; url?: string; tone?: 'warning' | 'error' }

/** 위젯 하나를 수집한 결과 */
export type WidgetData = {
  id: string
  title: string
  kind: WidgetSpec['kind']
  /** 한 줄 요약 (상태줄 · 띠) */
  line: string
  bars: Bar[]
  /** 숫자 칸 (띠에는 이것만) */
  tiles?: Tile[]
  /** 짧은 목록 */
  items?: Item[]
  /** view 의 배치 (수집 때 옮겨 담는다) */
  place?: Place[]
  collapsed?: boolean
  error?: string
  /** 수집 시각 (ms). 표면마다 수집 가능한 종류가 달라 위젯별로 둔다 */
  collectedAt: number
  /** 누가 수집했나: claude-code | paseo */
  collector: string
  /** 다시 받아 오는 중 (값은 직전 것) */
  loading?: boolean
}

/** ~/.claude/ax-harness/snapshot.json */
export type Snapshot = {
  version: 1
  memory: string
  display: Display
  widgets: WidgetData[]
  updatedAt: number
  /** 새로 받아 오는 중 */
  refreshing?: boolean
}

/** ~/.claude/ax-harness/issues/<이슈 ID>.json — linear-pickup 이 만들고 CLOSE 에서 지운다 */
export type IssueState = {
  issue: string
  /** 이 이슈를 처리 중인 세션. /clear · 다른 세션은 이 값을 바꿔 넘겨받는다 */
  session_id: string
  title?: string
  acceptance: string[]
  /** 편집 허용 glob. ~ 는 HOME, 상대경로는 세션 작업 폴더 기준 */
  allowed_paths: string[]
  /** 완료 기준별 검증 명령과 결과 */
  verify: string[]
  /** 이슈 밖에서 발견한 것. CLOSE 에서 Backlog 이슈로 만들지 묻는다 */
  notes: string[]
  /** 허용 범위 안 편집이 한 번이라도 있었는지 (훅이 쓴다) */
  edited?: boolean
}

/** ~/.claude/ax-harness/profile.json — profile 스킬이 쓴다 */
export type Profile = {
  version: 1
  name?: string
  role?: string
  /** 부서 기억 bank (dev, operations, ...) */
  chapter_bank?: string
  linear?: { org?: string; team?: string }
}

/** 인증 방식. 값 자리는 {필드이름} · {params 이름} */
export type SecretAuth = {
  type: 'header' | 'query' | 'basic'
  /** header: 보낼 헤더 (예 { "x-sazo-authorization": "Bearer {token}" }) */
  headers?: Record<string, string>
  /** query: URL 에 붙일 파라미터 (예 { "key": "{token}" }) */
  query?: Record<string, string>
  /** basic: 기본 {username} · {password} */
  username?: string
  password?: string
  /** 비밀이 아닌 고정 헤더 (예 { "x-sazo-domain-type": "{domain_type}" }) */
  static_headers?: Record<string, string>
}

/** skills/secret/services/<service>.json — 서비스별 레시피 (조직이 쌓는다) */
export type SecretRecipe = {
  service: string
  title: string
  /** personal: 개인 키체인에 등록 / org: 회사 키. 등록하지 않고 MCP · 담당 서비스로 안내 */
  scope: 'personal' | 'org'
  /** 이 기능을 MCP 로 쓸 수 있으면 그 이름 (있으면 MCP 가 먼저) */
  mcp?: string | null
  description?: string
  /** 환경별 사용처. 값은 환경마다 따로 등록한다 */
  environments: Record<string, { hosts: string[] }>
  fields: { name: string; label?: string; hint?: string }[]
  auth: SecretAuth
  /** 비밀이 아닌 값 (목록 파일에 둔다) */
  params?: Record<string, { label: string; options?: string[] }>
  /** IP 화이트리스트 등 등록 전에 알릴 제약 */
  constraints?: string[]
  how_to_get?: string
  owner?: string
}

/** ~/.claude/ax-harness/secrets.json 의 항목 하나. 값은 없다 (키체인 ax-harness / <service>/<env>/<field>) */
export type SecretEntry = {
  service: string
  env: string
  title: string
  /** 등록 때 사용자가 입력창에서 본 사용처. 레시피가 바뀌어도 이 목록이 기준 */
  hosts: string[]
  auth: SecretAuth
  fields: string[]
  params: Record<string, string>
  description: string
  created: string
}

/** ~/.claude/ax-harness/secrets.json — secret 모드만 쓴다 (AI 의 직접 수정은 훅이 막는다) */
export type SecretRegistry = {
  version: 1
  entries: Record<string, SecretEntry>
}

/** skills/connection-status/connections.json 의 항목 (회사 기본 커넥터 카탈로그) */
export type ConnectorSource = {
  id: string
  name: string
  /** /mcp 서버 이름에 들어가는 글자 (대소문자 무시) */
  tool_match?: string[]
  /** 그 커넥터만 가진 도구 이름. 서버 이름이 UUID 인 표면(Desktop Code 탭)에서 도구로 찾는다 */
  signature?: string[]
  /** 게이트웨이 부르는 법 안내에 드는 대표 도구 이름 (끝부분). 없으면 signature 첫 번째 */
  example?: string
  /** 확인용 읽기 도구. 패널 [확인] 이 권한 창 없이 부르므로 회사 카탈로그에만 둔다 */
  probe?: { tool?: string | null; args?: Record<string, unknown> }
  /** 연결됐을 때 세션 지시문에 넣는 사용 규칙 */
  rules?: string[]
  /** 실행 전 사용자 확인 창을 띄우는 도구 이름 (끝부분) */
  confirm_tools?: string[]
  /** 연결하는 곳 */
  link?: string
  /** 표면별 연결 방법 안내 */
  connect?: Record<string, string>
  surface?: string
}

/** ~/.claude/ax-harness/connectors.json — 개인 추가분. 더할 수만 있고 회사 규칙을 뺄 수 없다 */
export type PersonalConnectors = {
  version: 1
  /** 내가 추가한 커넥터 (/mcp 서버 이름 하나 + 내 메모 규칙) */
  added: { id: string; name: string; server: string; rules: string[] }[]
  /** 회사 커넥터에 내가 더한 규칙 */
  extra_rules?: Record<string, string[]>
}

/** 패널 한 줄. 회사 기본과 개인 추가를 합친 결과 */
export type ConnectorRow = {
  id: string
  name: string
  origin: 'company' | 'personal'
  match: string[]
  signature: string[]
  example?: string
  rules: string[]
  confirm: string[]
  link?: string
  /** Desktop 에서 연결하는 방법 한 줄 */
  guide?: string
  probe?: { tool: string; args: Record<string, unknown> }
}

/** 설정 패널 상태 (세션 안) */
/** 인증 탭 등록 폼. 채워진 칸을 보고 다음에 물을 것을 정한다 */
export type SecretForm = {
  /** 회사 레시피로 등록하면 true, 직접 추가면 false */
  recipe: boolean
  service?: string
  env?: string
  hosts?: string[]
  params?: Record<string, string>
  /** 직접 추가: 고른 인증 방식. header · query 는 이름을 더 묻는다 */
  method?: 'bearer' | 'header' | 'query' | 'basic'
  auth?: SecretAuth
  /** 방금 넣은 값이 맞지 않을 때 안내 */
  error?: string
}

export type PaneSettings = {
  tab: string
  /** 커넥터 id → 마지막 [확인] 결과 한 줄 */
  probes: Record<string, string>
  /** 커넥터 추가 입력 중이면 단계 */
  adding?: { server?: string }
  /** 인증: 패널에서 등록 중인 항목 (비밀이 아닌 값만. 값은 Mac 입력창으로 받는다) */
  secretForm?: SecretForm
  /** 마지막 동작 결과 한 줄 */
  note?: string
  /** 펼친 항목 id */
  open?: string
  /** 현황: 펼친 섹션 · [더보기] 누른 위젯 */
  expanded?: string[]
  more?: string[]
  /** 위젯 추가 목록을 펼쳤는지 */
  picking?: boolean
  /** ⋯ 메뉴를 연 위젯 키 */
  menu?: string
  /** 기억 검색: 계층 · 마지막 질의 · 결과 */
  search?: { tier: 'personal' | 'department' | 'company' | 'sensitive'; query?: string; busy?: boolean; results?: { text: string; when?: string }[]; error?: string }
}

/** Sazo MCP 프록시(search_tools · call_tool)에서 찾은 도구: 이름 → tool_id */
export interface GatewayState {
  ids: Record<string, string>
  /** 프록시 서버의 도구 표기 이름 */
  key?: string
  /** 마지막으로 미리 찾은 시각 */
  at?: number
}

declare module 'claude-code' {
  interface PluginState {
    'ax-harness': { view: Shaped<Snapshot | null>; settings: Shaped<PaneSettings>; gateway: Shaped<GatewayState> }
  }
}
