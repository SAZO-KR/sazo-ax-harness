# ax-harness 설계

이 문서는 이 레포가 맡는 부분과 만드는 순서를 적습니다.
기억 플랫폼의 구성·판정 근거는 워크스페이스 `.scratch/wiki-to-hindsight/` 에 있습니다.

## 1. 큰 그림 요약

- **기억은 공통 클러스터의 Hindsight.** 회사(`sazo`) · 부서(`dev` 등 6개) · 개인(1인 1개) 세 계층, 권한은 Keycloak 그룹.
- **에이전트 입구는 LiteLLM 하나.** `https://litellm.internal.sazo.kr/mcp/proxy` 가 세 계층을 묶는다. Hindsight 주소 셋은 사람이 보는 웹 화면용.
  - 이 주소는 하위 서버 도구를 이름으로 내놓지 않고 `search_tools` · `get_tool_schema` · `call_tool` 세 개만 준다. 하네스는 판정 · 위젯에 쓸 이름(`linear-list_issues` 등)을 세션 시작 때 `search_tools` 로 찾아 `tool_id` 를 모아 두고(`hooks/gateway.ts`), 부를 때 `call_tool` 로 부른다. 실행 전 확인은 `call_tool` 의 `tool_id` 를 모아 둔 이름으로 되짚어 판정하고, 모르는 id 는 확인 쪽으로 기운다.
- **코어는 하나, 껍데기가 둘.** 규칙은 이 플러그인에만 쓴다.
  - 빠른 길: Claude Code + 이 플러그인 + 모드(상태 표시).
  - 전문가 길: 파세오 데몬이 Claude Code 를 띄우면 같은 플러그인이 그대로 실린다. 파세오 쪽은 수명주기·승인만 얇게.
- **지금 비어 있는 것은 플러그인이 임시로 메운다.** 합치기·고르기 안내·쓰기 규칙. 서버(합치는 입구)가 생기면 플러그인에서 빼기만 하도록 쓴다.
- **화면은 데이터와 그리기를 나눈다.** `view.json`(사용자) → 수집 → `snapshot.json`(파생) → 모드 · 파세오 화면 · 이후 웹 대시보드. 운영 지침은 [best-practices.md](best-practices.md).
- **항목 하나에 정본 하나.** 대화·작업 기억 = Hindsight, 규정·매뉴얼 같은 문서 = git·노션(지식 bank 는 거기서 만든 사본).

## 2. 이 레포의 범위

**다룬다**: Claude Code 플러그인 코어(연결, 스킬, 모드), 파세오 플러그인(알림 · 원장 · 대시보드 화면), 화면 데이터 계약.

**다루지 않는다**: Hindsight·LiteLLM·Keycloak 운영(인프라 레포 `SAZO-KR/sazo-k8s-infra`), 합치는 입구 서버.

## 3. 구성 (v0.7)

```
.claude-plugin/marketplace.json     마켓플레이스 sazo
plugins/
  ax-harness/                       코어 (Claude Code 플러그인)
    skills/memory/                  기억 쓰는 법 + banks.json (서버 이관 대상)
    skills/connection-status/       연결 3단계 점검 + connections.json
    skills/view/                    내 화면 바꾸기 + view.example.json
    skills/profile/                 내 정보(profile.json) + 일하는 방식(개인 기억)
    skills/linear-intake/           이슈 만들기·필드 채우기 + orgs/<조직>.json (조직별 팀·필수 필드·게이트)
    skills/linear-pickup/           이슈 하나 처리 (선택 기능, 직접 호출만)
    skills/secret/                  인증정보 등록·사용 + services/<서비스>.json (서비스별 레시피)
    hooks/register.tsx              모드: 지시문 조립(기억·프로필) · 수집 · 상태줄 · 띠 · /ax-view 패널
    hooks/issue-mode.ts             이슈 모드: 지시마다 이슈 주입 · 범위 밖 편집 거부 · 검증 게이트
    hooks/secret.ts                 인증정보 모드: secret_set/call/list/remove 도구 · 키체인 · 값 꺼내기 차단
    hooks/settings.tsx              설정 패널 탭 · 커넥터 카탈로그(회사 기본 + 내 추가) · 규칙 주입 · 실행 전 확인
    types/index.d.ts                데이터 계약 (WidgetSpec · Snapshot · IssueState · Profile · Secret*)
    tests/                          표면 4종 · 이슈 모드 · 인증정보 테스트 (claude plugin test)
paseo/ax-paseo/                     파세오 플러그인: 기억 쓰기 승인 알림 · events.jsonl · 대시보드 화면
scripts/pack.sh                     Claude 앱 업로드용 zip
docs/                               설계 · 베스트 프랙티스 · 가이드 · 인증정보 정책 · 실측 기록
```

사용자 로컬 (레포 밖, `~/.claude/ax-harness/`): `profile.json`(내 정보) · `issues/<ID>.json`(이슈 모드 상태) · `secrets.json`(인증정보 이름·사용처, 값 없음 — 값은 키체인 `ax-harness`) · `view.json`(내 위젯) · `widgets/*.sh` · `snapshot.json`(파생) · `events.jsonl`(파세오 원장).

## 4. 설계 규칙

1. **연결은 들고 있지 않고 가리킨다.** 기억 · Linear · Slack · Notion 모두 사용자가 Claude 앱에 추가하는 LiteLLM 커스텀 커넥터 하나로 들어온다 (플러그인에 MCP 서버를 넣지 않는다 — Desktop Code 탭엔 플러그인 MCP 로그인 경로가 없다). 플러그인은 카탈로그와 점검만 가진다.
2. **입구는 하나만 등록한다.** Hindsight 주소를 직접 넣지 않는다 (Keycloak 이 Claude Code 의 자동 등록을 거부하고, 에이전트 입구는 LiteLLM 으로 의도된 구조).
3. **모든 표면에서 돌게 만든다.** 원격 MCP 만 쓰고, 최상위 `bin/` 을 두지 않는다. `${user_config}` 에 기대지 않는다.
4. **스킬이 읽는 파일은 스킬 폴더 안에 둔다.** 채팅 표면에서도 함께 실리게.
5. **서버로 옮길 규칙은 데이터로 쓴다.** bank 안내는 `banks.json` 에, 스킬 본문은 그걸 읽는 법만. 합치는 입구가 생기면 파일을 서버 쪽으로 옮기고 스킬은 그대로 둔다.
6. **쓰기는 범위가 넓을수록 확인을 강하게.** 개인 bank 는 자유, 부서 bank 는 사용자 확인 후, 회사 bank 는 쓰지 않음(관리자 전용), 지식 bank 업로드는 하지 않음(문서는 원천에).
7. **실측용은 본체와 분리한다.**
8. **화면 데이터는 계약 하나.** `types/index.d.ts` 와 `paseo/ax-paseo/shared/view.ts` 가 같은 형식. 바꾸면 둘 다.
9. **위젯은 읽기만.** 모드의 MCP 호출은 권한 확인 없이 돈다. 쓰기 도구를 위젯에 넣지 않는다.

## 5. 연결 3단계 (실측 06)

| 단계 | 무엇 | 성공 신호 | 막히는 원인 |
|---|---|---|---|
| 1 | Claude 앱에 LiteLLM 커스텀 커넥터 추가 · 로그인 | LiteLLM 서버 목록 화면 열림 | — |
| 2 | LiteLLM 팀 가입 | LiteLLM UI Your Teams 에 팀 표시 | Keycloak 3단계 그룹(예: `/COMPANY/SAZO/DEV`) 미소속 → 팀 없음 → MCP 서버 0개 |
| 3 | LiteLLM → 하위 서버별 연결 | 연결 화면에서 hindsight_personal · hindsight_org (권한 있으면 hindsight_sensitive) · linear · notion · slack Connect 후 Finish, 도구 `hindsight_org-recall` 등 표시 | 서버별 승인 안 함 |

단계 판정 전에 그 폴더에 플러그인이 실려 있는지(`claude mcp list` 에 litellm 줄)부터 본다. 폴더별 설치면 다른 폴더에선 입구가 통째로 없어 2단계 실패처럼 보인다.

## 6. 단계

| 버전 | 내용 | 완료 기준 |
|---|---|---|
| v0.1 (완료) | 마켓플레이스 + 연결 점검 + 위키 발행 + 훅 실측 도구 | validate 통과, Claude Code 실행 확인 |
| v0.2 | 위키 제거, LiteLLM 입구, `memory` 스킬, 연결 3단계 점검 | 3단계 연결 · 개인 retain/recall · 한일영 교차 검색 확인(실측 06). 회사·부서 bank 가 비어 있어 그쪽 품질과 부서 쓰기 흐름은 남음 |
| v0.3 | 모드(지시문 조립 · 상태줄 · 띠 · 패널), 화면 데이터 계약, view 스킬, 파세오 플러그인 | 파세오에서 띄운 Claude Code 가 같은 규칙으로 동작(완료) · Desktop 띠/패널 실화면 · 파세오 대시보드 실화면 |
| v0.4 | 업무 체계: `profile` · `linear-intake`(조직 설정) · `linear-pickup` + 이슈 모드 훅 | 이슈 모드 세 훅 헤드리스 실측(완료, 실측 07) · dev 조직 설정 값 확정 · 실제 이슈 1건 intake→pickup→CLOSE |
| v0.5 | 인증정보: `secret` 모드(키체인 · 사용처 바인딩 · 응답 가림 · 차단 훅) · 서비스 레시피 · 정책 문서(`docs/security-policy.md`) | 단위 테스트(완료, 실측 08) · Desktop Code 탭에서 도구 노출 · 입력창 · 예약 실행 실측 · `.user-secret` 이관 · 기존 스킬 2개 전환 |
| v0.6 | 설정 패널: `/ax-view` 탭(현황 · 연결 · 기억 · 인증정보 · 내 정보), 회사 기본 + 내 추가 두 층, 연결된 커넥터 규칙 주입, `confirm_tools` 실행 전 확인 | 단위 테스트 · 헤드리스 규칙 주입·확인 차단(완료, 실측 09) · Desktop Code 탭 실화면(패널 · 확인 창 · 링크) |
| **v0.7 (지금)** | 연결을 LiteLLM 커스텀 커넥터 하나로 (플러그인 MCP 제거), 게이트웨이 도구 이름(`slack-slack_send_message`) 판정 · 실행 전 확인, 경로 표시 · 중복 경고, 카드형 패널(요약 타일 · 확인 필요 · 접는 위젯) | Desktop Code 탭: 기억 3계층 읽기 · 게이트웨이 경로 확인 창 취소(완료, 실측 09) |
| 다음 후보 | 아티팩트 만들기·관리·기억 반영, 인증정보 토큰 교환(OAuth · 리프레시 · JWT), 웹 대시보드, Hindsight 위젯, 다른 provider 기억 규칙 주입 | |
| 공통 이관 | `SAZO-KR/sazo-harness` 로 이전 | 다른 사람 1명이 가이드만 보고 설치 |

## 7. 열린 질문

- 아티팩트를 어디에 저장·공유할지 (위키 발행 제거 후 빈자리).
- 합치는 입구를 어디에 둘지 — 인프라 담당과 결정. 정해지면 `banks.json` 과 기본 찾기 규칙을 옮긴다.
- 파세오 외부 플러그인 전역 스위치(`pluginsEnabled`)를 켤지 — 보안 결정. 켜야 ax-paseo 실화면 · 폰 알림 검증 가능.
- 폰 연결 방식: 파세오 relay vs Tailscale.
