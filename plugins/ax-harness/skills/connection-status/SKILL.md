---
name: connection-status
description: AX 하네스가 쓰는 원천(사내 기억 Hindsight · Linear · Slack · Notion · Gmail · GitHub)이 지금 이 표면에서 연결돼 있는지 점검하고, 안 된 것은 어디서 어떻게 연결하는지 안내한다. "연결 상태", "뭐가 연결돼 있어?", "세팅 확인", "처음 설치했어", "기억 도구가 안 보여" 같은 요청에 쓴다.
---

# 원천 연결 상태 점검

같은 폴더의 `connections.json` 이 원천 목록이다. 이 파일을 먼저 읽고, 항목마다 아래 순서로 판정한다.
연결은 이 스킬이 만들지 않는다. 점검하고 안내만 한다.

## 게이트웨이는 도구를 찾아서 부른다

LiteLLM 커넥터(`/mcp/proxy`)는 하위 서버 도구를 이름으로 내놓지 않고 `search_tools` · `get_tool_schema` · `call_tool` 세 개만 보인다.
- 찾기: `search_tools {query}` 에 `<하위서버>-<도구>`(예: `linear-ListTeams`, `hindsight_org-list_banks`)를 넣어 `tool_id` 를 받는다. 의미 검색이고 결과는 최대 5개라, 정확한 이름을 넣어도 안 나올 수 있다. 그때는 "이름 + 하는 일"(예: `linear-ListIssues list issues from a view`)로 한 번 더 찾는다.
- 하위 서버 연결 판정은 그 이름(`linear-` 등)으로 시작하는 도구가 하나라도 나오는지로 한다. 특정 도구 이름 하나가 안 나온다고 연결 안 됨으로 보지 않는다.
- 부르기: `call_tool {tool_id, arguments}`. 인자가 헷갈리면 `get_tool_schema {tool_id}`.
- 로그인 안 한 하위 서버의 도구는 검색에 안 나온다. 넣은 이름과 같은 이름이 결과에 없으면 그 하위 서버는 연결 안 됨이다.

아래 "도구가 보이는가" · "읽기 호출" 은 이 커넥터에서는 "search_tools 로 찾아지는가" · "call_tool 로 부르기" 로 읽는다.

## 판정 순서 (원천마다)

1. **도구가 보이는가** — 지금 쓸 수 있는 도구 이름에 `tool_match` 중 하나가 들어 있는지 본다.
   - 하나도 없으면 `not_configured` (미설정).
   - `surface` 가 지정된 항목(예: GitHub 은 `claude_code`)이 지금 표면에서 확인할 방법이 없으면 `unsupported`.
2. **읽기 호출 한 번** — `probe.tool` 이 있으면 그 도구를 `probe.args` 로 한 번만 호출한다.
   - 성공하면 `connected`.
   - 인증 · 권한 오류(401, unauthorized, authenticate, token 등)면 `auth_needed`.
   - 인자가 필요해 호출할 수 없거나 `probe.tool` 이 null 이면, 도구가 보인다는 사실만으로 `connected` 로 두고 비고에 "도구 확인만" 이라고 적는다.
   - `probe.command` 항목은 셸을 쓸 수 있는 표면에서만 실행한다.
3. **쓰기 호출은 절대 하지 않는다.** 점검은 읽기 전용이다.

같은 원천이 두 경로로 보일 수 있다. 회사 표준은 LiteLLM 커넥터 하나로 Linear · Slack · Notion · 기억을 모두 쓰는 것이다 (게이트웨이 안의 도구 이름은 `<하위서버>-<도구>`, 예: `slack-slack_send_message`). claude.ai 기본 커넥터도 켜져 있어 같은 도구가 두 벌이면 비고에 "중복 — 기본 커넥터 끄기 권장" 이라고 남긴다.

## 사내 기억은 3단계로 판정

`hindsight-via-litellm` 항목은 위 순서 대신 `stages` 를 1단계부터 차례로 본다. 처음 막힌 단계에서 멈추고, 그 단계 번호를 비고에 적는다.

주의: **연결은 됐지만 도구가 0개인 서버는 도구 목록에 아무 흔적도 남기지 않는다.** 그래서 "litellm 도구가 없다" 만으로는 1단계(로그인 안 함)와 2단계(팀 없음)를 가를 수 없다. 아래 신호로 가른다.

1. **LiteLLM 커넥터 추가 · 로그인** — LiteLLM 은 Claude 앱의 커스텀 커넥터로 붙는다 (플러그인에 들어 있지 않다). Desktop Code 탭은 이 서버 이름을 UUID 로 보이므로 이름 대신 도구로 판정한다.
   - hindsight 계열 도구가 보이거나, `search_tools` 에 `hindsight_personal-recall` 을 넣어 같은 이름이 나오면 1·2단계 통과 → 3단계로.
   - `search_tools` · `call_tool` 만 보이고 hindsight 이름이 하나도 안 찾아지면, 커넥터는 붙었으니 2단계(팀) 또는 3단계(hindsight Connect 안 함)다. LiteLLM 화면(https://litellm.internal.sazo.kr/ui/ 의 MCP Servers)에 hindsight 서버가 보이는지로 가른다: 안 보이면 2단계, Connect 버튼이 있으면 3단계.
   - 안 보이면 셸이 있는 표면(Claude Code)에서는 `claude mcp list` 의 `litellm.internal.sazo.kr/mcp/proxy` 줄을 읽는다. 줄이 없으면 1단계 실패(`미설정`) → 커넥터 추가 안내. `Needs authentication` 이면 1단계 실패(`인증 필요`) → Claude 앱 Customize > Connectors 에서 그 커넥터를 다시 연결.
   - 주소가 `/proxy` 없이 `litellm.internal.sazo.kr/mcp` 로 끝나면 예전 주소다. 도구 목록 받기가 시간 초과로 실패할 수 있으니, 그 커넥터를 지우고 `/mcp/proxy` 주소로 다시 추가하라고 안내한다.
   - 셸이 없는 표면(Claude 앱)은 "1단계 또는 2단계" 로 적고, Customize > Connectors 에 LiteLLM 커넥터가 있는지부터 보라고 안내한다.
2. **팀 가입** — 커넥터는 연결됐는데 `memory_tool_match`(hindsight·recall·list_banks) 도구가 **하나도 없으면** 2단계 실패 → 상태 `권한 필요`. 이건 로그인 문제가 아니라 Keycloak 그룹 문제다. `request_template` 으로 요청 문구를 만들어 준다(이메일은 아는 경우에만 채우고, 모르면 `<이메일>` 로 둔다).
3. **Hindsight 서버별 연결** — 회사·부서는 `list_banks`, 개인은 `recall`(bank_id 없이)을 한 번 부른다. 인증·연결 오류이거나 계층 일부 도구만 보이면 3단계 실패 → 상태 `인증 필요`. Customize > Connectors 에서 LiteLLM 커넥터를 다시 연결하면 열리는 서버 목록 화면에서 해당 hindsight 서버를 Connect → Finish connecting.

세 단계를 모두 통과하면 `연결됨` 이고, 비고에 계층별로 보이는 bank 이름을 적는다 (예: 개인 1 · 부서 dev · 회사 sazo).

Hindsight 주소(`hindsight*.internal.sazo.kr`)를 직접 등록한 서버가 보이면 판정에 쓰지 않는다. 비고에 "Hindsight 직접 연결은 표준 경로가 아님 (Keycloak 이 자동 등록을 막음), 제거 권장" 이라고만 적는다.

## 보고 형식

먼저 한 줄 요약: "필수 N개 중 M개 연결됨". 그다음 표 하나.

| 원천 | 상태 | 비고 |
|---|---|---|

상태는 한국어로 적는다: 연결됨 · 인증 필요 · 권한 필요 · 미설정 · 이 표면에서 확인 불가.

표 아래에는 **연결되지 않은 필수 원천만** 골라, `connect` 에서 지금 표면에 맞는 안내를 한 줄씩 준다.
지금 표면이 어디인지는 쓸 수 있는 도구로 판단한다: 셸 · 파일 도구가 있으면 Claude Code, 없으면 Claude 앱(Cowork · 채팅).
선택 원천(required: false)은 "필요할 때 연결" 로 한 줄에 묶는다.

## 하지 않는 것

- 토큰 · 키를 묻거나 대화에 적지 않는다. 연결은 각 앱의 커넥터 · OAuth 화면에서 한다.
- 설정 파일을 직접 고치지 않는다. 고칠 일이 있으면 무엇을 고치면 되는지만 안내한다.
