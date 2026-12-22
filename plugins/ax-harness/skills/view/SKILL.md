---
name: view
description: AX 하네스 화면(상태줄 · 입력창 위 띠 · /ax-view 패널)에 무엇을 보일지 사용자별로 바꾼다. "이런 차트 보고 싶어", "패널에 ○○ 추가해줘", "띠 꺼줘", "위젯 지워줘" 같은 요청에 쓴다.
---

# 내 화면 바꾸기

화면 내용은 사용자 파일 `~/.claude/ax-harness/view.json` 하나가 정한다. 플러그인 코드는 그리기만 한다.
이 파일은 사람마다 다르고 레포에 올리지 않는다. 형식 예시는 같은 폴더의 `view.example.json`.

## 회사 위젯 먼저

회사가 준비한 위젯(내 Linear · 지금, 이번 사이클, 팀 Linear · 지금, 사내 기억, MCP 연결)은 패널에서 클릭으로 고른다. 대화로 만들지 않는다.

- 더하기: 현황 탭 아래 **+ 위젯 추가**. 순서: 카드의 **↑ ↓**. 띠 표시 · 빼기: 카드의 **⋯**. 접기: 카드 제목.
- 사용자가 이런 걸 말로 부탁하면 위 버튼을 안내한다. 대신 고쳐 줄 때는 `{ "id": "<회사 위젯 id>", "use": "<같은 id>", "kind": "<그 kind>" }` 한 줄만 더한다(정의를 복사하지 않는다).
- `view.json` 이 없으면 회사 기본 배치(내 Linear · 지금, 이번 사이클, 사내 기억)가 보인다. 파일이 있으면 파일에 적힌 것만 보인다.

`view.json` 버전 2 의 위젯 항목은 `order`(순서) · `place`(`pane` · `band` · `status` 중 보일 곳) · `collapsed`(접힌 채 시작)를 가질 수 있다. 버전 1 파일은 그대로 읽히고, 패널에서 처음 편집할 때 버전 2 로 바뀐다.

## 위젯 종류

| kind | 보이는 것 | 필요한 것 |
|---|---|---|
| `memory` | 사내 기억 연결 단계 한 줄 | 없음 |
| `servers` | MCP 서버 상태별 개수 막대 | 없음 |
| `mcp` | MCP 읽기 도구 결과를 필드 값별로 센 막대 (예: Linear 내 이슈 상태별) | `server`(/mcp 에 보이는 이름. LiteLLM 커넥터면 `claude.ai Sazo MCP`) · `tool`(LiteLLM 커넥터면 `linear-ListIssues` 처럼 하위 서버 이름을 붙인 읽기 도구. 하네스가 찾아서 부른다. 인자는 `get_tool_schema` 로 확인하고 한 번 실행해 본 뒤 넣는다. 예: 내 Linear 이슈는 `args: {view: {type: All}, filter: {assignee: {$is: current}}, limit: 50}`) · `args` · `items`(목록 키) · `groupBy`(셀 필드). Claude Code 세션에서만 수집 |
| `bars` | 막대 차트 | `command` 가 `[{"label": "...", "value": 숫자}]` JSON 을 출력 |
| `text` | 한 줄 | `command` 출력의 첫 줄 |
| `linear-now` · `linear-team` · `linear-cycle` · `linear-inbox` | 숫자 칸 · 급한 목록 · 사이클 진행 · 안 읽은 알림 | 회사 위젯으로만 쓴다(`use`) |

`display` 의 `status` · `band` · `pane` 으로 채널을 켜고 끈다. 빠지면 켜짐.

## 직접 만든 위젯을 더할 때

회사 위젯에 없는 것만 직접 만든다. 먼저 고른다: 데이터가 이미 연결된 MCP(Linear · Notion · Slack 등)에 있으면 `mcp`, 셸 도구(`git`·`gh`)로 얻으면 `bars`.

### mcp 위젯

1. 대상 도구를 한 번 직접 불러 결과 모양을 본다(`items` 로 쓸 목록 키, `groupBy` 로 쓸 필드). `fields` 같은 인자로 필요한 필드만 받는다.
2. 읽기 도구만 쓴다(`list_*`·`get_*`·`search_*`). `save_*`·`create_*`·`delete_*`·`send_*` 는 절대 넣지 않는다 — 모드의 MCP 호출은 권한 확인 없이 돈다.
3. `view.json` 에 위젯을 더하고 `/ax-view` 로 확인을 안내한다.

### bars 위젯

1. 사용자가 보고 싶은 것을 한 문장으로 확인한다: 무엇을, 어떤 단위로 나눠서(레포별 · 상태별 · 날짜별), 어느 기간.
2. 데이터를 만드는 스크립트를 `~/.claude/ax-harness/widgets/<id>.sh` 에 쓴다.
   - 출력은 `[{"label": "...", "value": 숫자}]` JSON 하나. 행은 12개 이하.
   - 읽기만 한다. 쓰기 · 삭제 · 외부 전송 명령 금지. 토큰은 스크립트에 적지 않는다(이미 로그인된 CLI 를 쓴다: `gh`, `git` 등).
   - 30초 안에 끝나야 한다. 턴이 끝날 때 최대 1분에 한 번 다시 돈다.
3. 스크립트를 한 번 직접 실행해 출력이 위 형식인지 확인한다. 확인 결과를 사용자에게 보여 준다.
4. `view.json` 의 `widgets` 에 `{ "id", "title", "kind": "bars", "command": ["sh", "-c", "~/.claude/ax-harness/widgets/<id>.sh"] }` 를 더한다. 파일이 없으면 회사 기본 배치(`use` 항목 셋)를 먼저 넣고 그 뒤에 더해 새로 만든다. `"version": 2` 로 쓴다.
5. "`/ax-view` 를 실행하거나 패널의 새로고침을 누르면 보입니다" 라고 안내한다.

## 하지 않는 것

- 레포의 `view.example.json` 이나 플러그인 코드를 고치지 않는다. 바꾸는 건 사용자 파일뿐.
- 다른 사람의 `view.json` 을 만들거나 고치지 않는다.
