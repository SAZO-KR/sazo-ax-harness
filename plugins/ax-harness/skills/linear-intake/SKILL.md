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
2. 같은 폴더의 `orgs/<linear.org>.json` 을 읽는다. 여기에 팀 · 필수 필드 · 라벨 그룹 · 분류 결정권 · 결정 게이트가 있다.
   - 조직 설정이 없으면: 팀의 라벨 그룹을 `list_issue_labels(team, includeGroups: true)` 로 보여 주고, 필수로 볼 그룹을 사용자에게 고르게 한다. 이번 이슈에만 쓴다.
3. 팀은 `profile.linear.team` 이 기본. 이슈 성격상 다른 팀이면(조직 설정 `teams` 안에서) 추천과 함께 묻는다.

## 1. 입력

- `$ARGUMENTS` 가 이슈 ID(예: BE-1234) → **보강 모드**: 이슈를 읽고 빈 필수 필드만 3 에서 묻는다. 2 는 제목으로 돌린다.
- 그 외 → **생성 모드**: 제목 후보 한 줄과 "무엇을 · 왜" 두세 줄을 제시하고 확인받는다.
- 비어 있으면 무엇을 이슈로 만들지 묻는다.

## 2. 유사 이슈 검색

- 범위: 고른 팀, **상태 필터 없음**(Done · Canceled 포함).
- 제목에서 키워드를 조직 설정 `search.keywords` 대로 뽑아, 키워드마다 `list_issues(team, query, limit 20)`.
  - Linear 는 LiteLLM 커넥터로 쓴다. 이 스킬에서 `list_issues` · `save_issue` 라고 쓴 도구는 Sazo MCP 의 `search_tools` 에 `linear-list_issues` · `linear-save_issue` 를 넣어 받은 `tool_id` 로 `call_tool` 한다.
- 본문을 통째로 읽지 않는다. ID · 상태 · 수정일 · 제목만 본다.
- 후보를 최대 `search.max_candidates` 개 표로 보이고 하나씩 관계를 묻는다: **중복 / 선행(이 일을 막음) / 후속 / 부모 / 무관**.
  - 열린 중복 → 새로 만들지 않는다. 그 이슈로 보강 모드 전환할지 묻는다.
  - 닫힌 중복 → 재오픈할지, 새 이슈로 만들고 관계를 걸지 묻는다.
- 후보가 0건이면 검색한 키워드를 보이고 넘어간다.

## 3. 필수 필드 인터뷰

조직 설정 `required_fields` 순서대로 묻는다. `required: false` 는 기본값을 보이기만 하고 넘어간다.

| kind | 묻는 법 |
|---|---|
| `label_group` | `list_issue_labels(team, includeGroups: true)` 로 받아 **이름 + 부모 그룹 이름**으로 고른다. 라벨 ID 를 적어 두지 않는다. 그룹당 1개. `extra_labels` 는 요청자가 해당될 때 **추가로** 붙일지 따로 묻는다 |
| `estimate` | `options` 에서. 결정권은 `decider` (보통 assignee) |
| `assignee` | 기본 = 나(`whoami`). 다른 사람이면 `list_users` 로 확인 |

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

- 생성 모드: `save_issue` 한 번 (team · title · description · labels · estimate · assignee, 상태는 넣지 않는다). 부모는 `parentId`, 그 밖의 관계는 관계 필드로.
- 보강 모드: 라벨은 **`addLabels`** 로 추가한다. `labels` 는 기존 라벨을 통째로 바꾸므로 쓰지 않는다. Estimate · Assignee 는 그 필드만 넘긴다.
- 쓴 뒤 `get_issue` 로 다시 읽어 라벨 · Estimate · Assignee 가 요약과 같은지 대조해 보인다.

## 6. STOP

이슈 ID · URL 을 한 줄로 보이고 멈춘다. 구현 이슈면 "착수는 새 세션에서 `/ax-harness:linear-pickup <ID>`" 라고 안내한다. 이어서 착수하지 않는다.
