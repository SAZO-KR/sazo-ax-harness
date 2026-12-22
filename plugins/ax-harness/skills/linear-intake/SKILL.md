---
name: linear-intake
description: Linear 이슈를 새로 만들거나 기존 이슈의 필수 필드를 채우기 전에 쓴다. 유사 이슈를 찾아 중복·선행·후속을 사용자와 판정하고, 조직 설정의 필수 필드를 하나씩 묻고, 요약 확인 뒤 한 번에 쓴다. "이슈 만들어", "Linear 에 올려", 작업 중 발견한 문제의 이슈화, linear-pickup 에서 필수 필드가 비었을 때.
argument-hint: "[만들 일 한 줄 설명 | 기존 이슈 ID]"
---

# /linear-intake $ARGUMENTS

이슈를 만드는(또는 필드를 채우는) 것까지만 한다. 착수·구현은 `linear-pickup` 몫이다.
질문은 한 번에 하나. 질문마다 추천값과 근거(유사 이슈의 실제 값)를 붙인다. 정의를 지어내지 않는다.

진행 체크리스트를 응답에 복사해 단계마다 갱신한다:

```
- [ ] 준비  - [ ] 입력  - [ ] 유사 검색  - [ ] 필드 인터뷰  - [ ] 요약 확인  - [ ] 쓰기
```

## 0. 준비 — 조직 설정

1. `~/.claude/ax-harness/profile.json` 의 `linear.org` · `linear.team` 을 읽는다. 없으면 `profile` 스킬로 먼저 만들자고 한다(이번만 쓸 팀을 물어 진행해도 된다).
2. `${CLAUDE_SKILL_DIR}/orgs/<linear.org>.json` 을 읽는다(이 스킬 폴더 안이다. `profile.json` 이 있는 `~/.claude/ax-harness/` 에는 없다). 여기에 팀 · 필수 필드 · 라벨 그룹 · 분류 결정권 · 결정 게이트가 있다.
   - 조직 설정이 없으면: 팀의 라벨 그룹을 `ListIssueLabels(view: {type: Team, team: {key}}, includeGroups: true)` 로 보여 주고, 필수로 볼 그룹을 사용자에게 고르게 한다. 이번 이슈에만 쓴다.
   - 조직 설정에 `policy_skill` 이 있으면 그 이름의 스킬을 `Skill` 로 불러 먼저 읽는다(스킬 목록에 `<이름>` 또는 `<이름>:<이름>` 으로 보인다). 팀 · 필수 필드 · 값 고르는 법은 정책을 따르고, 조직 설정과 다르면 정책이 우선이다.
   - 정책 스킬이 설치돼 있지 않으면 조직 설정만으로 진행하고, `skill-hub` 스킬로 설치할 수 있다고 한 줄 알린다.

**Linear 도구 부르는 법.** Linear 는 LiteLLM 커넥터(Sazo MCP)로 쓴다. 이 스킬에 적은 도구 이름 앞에 `linear-` 를 붙여 `search_tools` 로 `tool_id` 를 받고, `get_tool_schema` 로 인자를 확인한 뒤 `call_tool` 한다. 이름으로 안 나오면 "이름 + 하는 일"(예: `linear-ListIssues list issues from a view`)로 다시 찾는다.

| 하는 일 | 도구 | 요점 |
|---|---|---|
| 유사 이슈 찾기 | `SearchEntities` | `entityType: Issue`, `queries` 는 배열(1~5개, 각 1~5단어). 의미 검색 |
| 이슈 읽기 | `RetrieveEntities` | 이슈 키(BE-1234)나 URL 로. 라벨 · Estimate · 담당자는 `selectByType` 으로 |
| 라벨 · 그룹 | `ListIssueLabels` | 팀 보기 `view: {type: Team, team: {key}}`, `includeGroups: true` |
| 나 · 사람 | `GetCurrentUser` · `ListUsers` | 담당자는 UUID 로 넘긴다 |
| 만들기 | `CreateIssue` | `team: {key}` · `labels: [{name}]` · `estimate: {points}` · `assignee: {id}` · `parent: {id}` · `relationships` |
| 코멘트 | `PostComment` | 이슈 코멘트. 인자는 스키마로 확인 |
| 고치기 | `UpdateIssue` | `issue: {id}` 필수. 라벨은 `labels: [{type: add, labels: [{name}]}]` 처럼 더하기·빼기로 |
3. 팀은 `profile.linear.team` 이 기본. 이슈 성격상 다른 팀이면(조직 설정 `teams` 안에서) 추천과 함께 묻는다.

## 1. 입력

- `$ARGUMENTS` 가 이슈 ID(예: BE-1234) → **보강 모드**: 이슈를 읽고 빈 필수 필드만 3 에서 묻는다. 2 는 제목으로 돌린다.
- 그 외 → **생성 모드**: 제목 후보 한 줄과 "무엇을 · 왜" 두세 줄을 제시하고 확인받는다.
- 이미 끝난 일을 올리는 경우 → 생성 모드로 하되, 정책 스킬에 사후 기록 규칙이 있으면 그 항목도 3 에서 함께 묻고 5 에서 코멘트로 남긴다.
- 비어 있으면 무엇을 이슈로 만들지 묻는다.

## 2. 유사 이슈 검색

- 범위: 고른 팀, **상태 필터 없음**(Done · Canceled 포함).
- 제목에서 키워드를 조직 설정 `search.keywords` 대로 뽑아 `SearchEntities(entityType: Issue, queries: [키워드…])` 로 찾는다. 닫힌 이슈도 보도록 `includeArchived: true`. 결과에서 고른 팀 것만 남긴다.
- 본문을 통째로 읽지 않는다. ID · 상태 · 수정일 · 제목만 본다.
- 후보를 최대 `search.max_candidates` 개 표로 보이고 하나씩 관계를 묻는다: **중복 / 선행(이 일을 막음) / 후속 / 부모 / 무관**.
  - 열린 중복 → 새로 만들지 않는다. 그 이슈로 보강 모드 전환할지 묻는다.
  - 닫힌 중복 → 재오픈할지, 새 이슈로 만들고 관계를 걸지 묻는다.
- 후보가 0건이면 검색한 키워드를 보이고 넘어간다.

## 3. 필수 필드 인터뷰

조직 설정 `required_fields` 순서대로 묻는다. `required: false` 는 기본값을 보이기만 하고 넘어간다. 단, 정책 스킬이 필수로 정한 필드는 묻는다.

| kind | 묻는 법 |
|---|---|
| `label_group` | `ListIssueLabels(view: {type: Team, team: {key}}, includeGroups: true)` 로 받아 **이름 + 부모 그룹 이름**으로 고른다. 라벨 ID 를 적어 두지 않는다. 그룹당 1개. `extra_labels` 는 요청자가 해당될 때 **추가로** 붙일지 따로 묻는다 |
| `estimate` | `options` 에서. 결정권은 `decider` (보통 assignee) |
| `assignee` | 기본 = 나(`GetCurrentUser`). 다른 사람이면 `ListUsers` 로 확인 |

- 분류(라벨 그룹)의 최종 결정권은 `classification_authority` 다. 사용자 답은 제안값이며 재분류될 수 있다고 요약에 한 줄 적는다.
- 조직 설정에 없는 라벨 · Project · Priority 는 묻지 않는다. 사용자가 먼저 말하면 반영한다.

## 4. 요약 확인

쓰기 전에 한 블록으로 보이고 OK 를 받는다. **OK 전에는 Linear 에 아무것도 쓰지 않는다.**

```
팀: BE
제목: ...
본문: 무엇·왜 + 유사 이슈 링크(관계 포함)
Work Type: ... / From: ... (+ From: Maro)
Estimate: ... / Assignee: ...
관계: BE-xxxx 선행, BE-yyyy 부모
상태: 지정 안 함(팀 기본값)
분류는 Chapter Lead 가 다시 정할 수 있음
```

## 5. 쓰기

- 생성 모드: `CreateIssue` 한 번 (team · title · description · labels · estimate · assignee, 상태는 넣지 않는다). 부모는 `parent`, 그 밖의 관계는 `relationships` 로. 관계 대상은 이슈 키가 아니라 UUID 라 2 에서 받은 `id` 를 쓴다.
- 보강 모드: `UpdateIssue` 로, 라벨은 **`{type: add}`** 로 더한다. 기존 라벨을 지우지 않는다. Estimate · Assignee 는 그 필드만 넘긴다.
- 쓴 뒤 `RetrieveEntities` 로 다시 읽어 라벨 · Estimate · Assignee 가 요약과 같은지 대조해 보인다.

## 6. STOP

이슈 ID · URL 을 한 줄로 보이고 멈춘다. 구현 이슈면 "착수는 새 세션에서 `/ax-harness:linear-pickup <ID>`" 라고 안내한다. 이어서 착수하지 않는다.
