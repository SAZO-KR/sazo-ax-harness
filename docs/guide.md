# ax-harness 설치 · 사용 가이드

10분이면 끝납니다. Claude Code 와 Claude 앱(Cowork · 채팅) 중 쓰는 쪽만 따라 하면 됩니다.
Claude 앱 계정에 설치한 플러그인은 다음 세션부터 Claude Code 에도 자동으로 따라옵니다 (Claude Code 2.1.273 이상, 계정 로그인).

이미 다른 AI 나 Claude Code 를 쓰고 있었다면, 설치한 뒤 [switching.md](switching.md) 를 이어서 보세요.

## 준비물

- Claude Code: `gh auth login` 으로 GitHub 로그인이 되어 있을 것 (`gh auth status` 로 확인)
- 회사 Google 계정 (sazo.shop)
- Keycloak 3단계 조직 그룹 소속 (예: `/COMPANY/SAZO/DEV`). 없으면 기억 도구가 안 보입니다 — 아래 "사내 기억 연결 3단계" 참고

---

## A. Claude Code 에 설치

```sh
claude plugin marketplace add SAZO-KR/sazo-ax-harness
claude plugin install ax-harness@sazo
```

확인:

```sh
claude plugin list          # ax-harness@sazo  ✔ enabled
```

세션을 새로 열고 `/ax-harness:connection-status` 를 실행합니다. 연결 상태표가 나오면 끝입니다.

### 사내 기억 연결 3단계

기억(Hindsight)과 Linear · Slack · Notion 은 **LiteLLM 커넥터 하나**로 붙습니다. Claude 앱에서 한 번 추가하면 같은 계정의 Claude Code · Desktop Code 탭 · 채팅 · Cowork 에 모두 보입니다. 세션의 도구 목록에는 `search_tools` · `get_tool_schema` · `call_tool` 세 개만 보이고, Claude 가 이걸로 Linear · 기억 같은 실제 도구를 찾아 부릅니다. 세 단계를 차례로 통과해야 도구가 보이고, `connection-status` 가 어느 단계에서 막혔는지 알려 줍니다.

| 단계 | 할 일 | 성공 신호 |
|---|---|---|
| 1. 커넥터 추가 · 로그인 | Claude 앱 **Customize > Connectors > 커스텀 커넥터 추가** → URL `https://litellm.internal.sazo.kr/mcp/proxy` → 연결 → 회사 Google 계정 | LiteLLM 의 서버 목록 화면이 열림 |
| 2. 팀 가입 | Keycloak 3단계 그룹(예: `/COMPANY/SAZO/DEV`)에 들어가 있어야 합니다. 없으면 DevOps 담당에게 요청한 뒤 [LiteLLM](https://litellm.internal.sazo.kr/ui/) 에 다시 로그인 | LiteLLM 화면 Teams 에 내 팀이 보임 |
| 3. 서버별 연결 | 그 화면(또는 [LiteLLM](https://litellm.internal.sazo.kr/ui/) 의 MCP Servers)에서 hindsight_personal · hindsight_org(전사·부서) · linear · notion · slack 을 각각 **Connect** → **Finish connecting**. hindsight_sensitive 는 권한이 있는 사람만 | 패널 현황에 사내 기억 "연결됨" |

Linear · Slack · Notion 을 claude.ai 기본 커넥터로도 켜 두면 같은 도구가 두 벌이 됩니다. 기본 커넥터는 끕니다 (패널 연결 탭에 "두 경로 중복" 으로 표시).

## B. Claude 앱 (Cowork · 채팅) 에 설치

1. Claude 데스크톱 또는 claude.ai 에서 **Customize > Plugins** 를 엽니다.
2. 둘 중 하나:
   - **마켓플레이스로 추가**: Add marketplace → GitHub 레포 `SAZO-KR/sazo-ax-harness` → `ax-harness` 설치.
   - **zip 업로드**: 레포에서 `sh scripts/pack.sh ax-harness` 로 `dist/ax-harness.zip` 을 만들고 **Add > Upload plugin** 으로 올립니다.
3. 위 "사내 기억 연결 3단계" 대로 LiteLLM 커넥터를 추가합니다. Linear · Slack · Notion 도 이 커넥터로 씁니다.
4. 새 대화나 Cowork 작업에서 "연결 상태 확인해줘" 라고 하면 `connection-status` 가 돕니다.

---

## 쓰는 법

### 연결 상태 점검 — `connection-status`

- Claude Code: `/ax-harness:connection-status`
- Claude 앱: "연결 상태 확인해줘", "뭐가 연결돼 있어?"

결과: 필수 원천 연결 수 요약 + 원천별 상태표(연결됨 · 인증 필요 · 미설정 · 이 표면에서 확인 불가) + 안 된 것의 연결 방법.
읽기 호출만 하고, 아무것도 바꾸지 않습니다.

### 기억 찾기 · 남기기 — `memory`

- Claude Code: `/ax-harness:memory` 또는 그냥 "지난번에 정한 배송비 규칙 뭐였지?", "이거 기억해 둬"
- Claude 앱: 같은 말로 요청

알아 둘 것:

- **찾기**: 질문이 한 계층에 분명하면 그 bank 만, 아니면 개인 · 회사 · 내 부서를 함께 찾아 합칩니다. 답에 출처 bank 가 붙습니다.
- **남기기**: 대화에서는 개인 메모리에만 남깁니다. 부서·회사·지식 bank 는 회사 노션 워크스페이스 동기화로 채워집니다(준비 중). 페이지에 지식 태그를 붙이면 지식 bank, 부서 태그를 붙이면 그 챕터 bank 로 갑니다.
- **질문 요령**: 서비스 이름 · 테이블명 같은 고유명사는 원문 그대로 넣으세요. 지금 키워드 검색이 한국어 · 일본어에 약합니다.

#### 개인 메모리에는 무엇이 쌓이나

개인 메모리는 **다음 대화의 Claude 가 나와 일하려면 알아야 하는데, 다른 어디에도 적혀 있지 않은 것**을 두는 곳입니다. 모든 화면(Desktop · 채팅 · Cowork · 다른 PC)에서 같이 보입니다.

| 쌓이는 것 | 예 |
|---|---|
| 나에 대한 사실 | 역할, 소속 챕터, 담당 도메인 |
| 일하는 방식 · 교정 | "보고는 결론부터", "커밋은 내가 말할 때만" |
| 결정과 이유 | "B 안으로 가기로 함, A 는 비용 때문에 기각" |
| 진행 상태 | 어디까지 했고 무엇이 남았는지 |
| 함정 · 노하우 | 겪어서 알게 된 것 |
| 위치 | 그 분석 문서 · 아티팩트 · 대시보드가 어디 있는지 |

쌓이지 않는 것: 문서 · 초안 · 코드 · 로그 같은 **본문**, 레포에 이미 있는 내용, 오늘만 쓰는 임시 값, 비밀번호 · 토큰, 다른 사람의 개인정보.

**스크래치 · 문서와의 관계**: 초안과 분석은 지금처럼 파일(스크래치)이나 문서 · 아티팩트에 둡니다. 메모리에는 그 결론과 위치만 남습니다. 스크래치는 내 맥에만 있으니, 다른 화면이나 동료가 봐야 하는 완성본은 아티팩트 · 문서로 올리세요.

Claude 는 내가 교정하거나 결정이 나거나 작업이 끝날 때 "이걸 남길게요" 하고 한 줄을 보여 준 뒤 남깁니다. 원하지 않으면 그렇게 말하면 됩니다. 팀이 같이 알아야 할 내용이면 원문을 노션(부서 태그)이나 git 문서로 올리자고 제안합니다.

기억은 이 컴퓨터가 아니라 사내 기억에 남으므로, 다른 화면이나 다른 기기에서도 그대로 이어집니다. Claude Code 의 기본 파일 메모리는 하네스가 "이 컴퓨터에서만 쓰는 것(로컬 경로 등)" 용도로 줄여 둡니다. 사내 기억에 연결되지 않은 동안에만 파일 메모리에 남기고 그렇다고 알려 줍니다.

하루 작업을 따라가며 무엇이 어디에 남는지 보여 주는 예시: [memory-examples.md](memory-examples.md)

### 내 현황 보기 · 바꾸기 — `/ax-view`, `view`

- Claude Code: `/ax-view` 로 패널을 엽니다. 터미널은 상태줄에도 기억 상태가 한 줄 뜹니다.
- 보이는 것은 `~/.claude/ax-harness/view.json` 이 정합니다. "내 Linear 이슈 상태별 차트 보고 싶어" 처럼 말하면 `view` 스킬이 위젯을 더합니다.
- 위젯은 읽기만 합니다. 수집 결과는 `~/.claude/ax-harness/snapshot.json` 에 남고, 파세오 대시보드도 이걸 읽습니다.

---

## C. 파세오 (선택, 전문가 길)

어느 쪽을 언제 쓸지는 [best-practices.md](best-practices.md) 참고.

```sh
npm install -g @getpaseo/cli
paseo start                                   # 이 Mac 에만 듣는 데몬 (127.0.0.1:6767)
paseo run --provider claude "작업 내용"        # 우리 플러그인이 그대로 실린 Claude Code
paseo permit ls                               # 승인 대기 목록 (승인은 사람이)
```

ax-paseo 플러그인(기억 쓰기 승인 폰 알림 · 원장 · 대시보드 화면)은 파세오의 외부 플러그인 스위치를 켜야 돕니다. 플러그인 서버 코드는 샌드박스 없이 돌기 때문에 켜기 전에 팀 보안 기준을 확인하세요.

```sh
paseo plugin install <레포>/paseo/ax-paseo
```

---

## 제거

```sh
claude plugin uninstall ax-harness@sazo
claude plugin marketplace remove sazo      # 마켓플레이스째 지우기
```

Claude 앱: Customize > Plugins > 해당 플러그인 > Uninstall.

## 문제가 생기면

| 증상 | 확인 |
|---|---|
| 마켓플레이스 추가 실패 (Claude Code) | 네트워크 · 레포 주소(`SAZO-KR/sazo-ax-harness`) 확인 |
| 기억 도구가 안 보임 | `connection-status` 로 막힌 단계 확인. 로그인은 됐는데 도구가 0개면 2단계(조직 그룹) 문제 |
| 기억 도구 호출이 인증 오류 | 3단계: Customize > Connectors 에서 LiteLLM 커넥터를 다시 연결 → hindsight 서버 Connect → Finish connecting |
| 스킬이 안 뜸 | Claude Code `/reload-plugins` 또는 새 세션. `claude plugin list` 로 enabled 확인 |
