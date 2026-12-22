---
name: profile
description: 내 정보(이름·역할·챕터·Linear 팀)와 일하는 방식을 하네스에 넣는다. "내 프로필 만들어", "내 정보 바꿔", "챕터 바뀌었어", 처음 설치했을 때, 다른 스킬이 챕터·Linear 팀을 몰라 멈췄을 때 쓴다.
---

# 내 프로필

두 곳에 나눠 둔다.

| 무엇 | 어디 | 왜 |
|---|---|---|
| 고정값: 이름 · 역할 · 부서 기억 bank · Linear 조직 설정 · Linear 팀 | `~/.claude/ax-harness/profile.json` | 모드가 세션마다 지시문에 넣고, 기억·Linear 스킬이 기본값으로 쓴다 |
| 일하는 방식 · 선호 · 지난 결정 | 개인 기억(Hindsight), 태그 `profile` | 문장이라 파일보다 기억이 맞고, 다른 표면에서도 찾힌다 |

레포에는 아무것도 쓰지 않는다. 토큰·비밀번호·연락처는 어디에도 남기지 않는다.

## 1. 지금 값 보기

`~/.claude/ax-harness/profile.json` 이 있으면 읽어 보이고, 바꿀 것만 묻는다. 없으면 2로.

## 2. 고정값 묻기 (한 번에 하나, 추천값과 근거를 붙여)

| 필드 | 묻는 법 · 추천 근거 |
|---|---|
| `name` · `role` | 워크스페이스에 `.user-meta` 가 있으면 그 값을 추천 |
| `chapter_bank` | 부서 `list_banks` 결과에서 고른다 (dev, operations, product, ...) |
| `linear.org` | `skills/linear-intake/orgs/` 의 파일 이름 중 하나. 맞는 게 없으면 비워 두고 "조직 설정 없음 — linear-intake 가 팀 라벨을 그때그때 조회" 라고 알린다 |
| `linear.team` | Linear `ListIssues(view: {type: All}, filter: {assignee: {$is: current}, updatedAt: {$after: -P30D}}, select: {team: true})` 에서 가장 많이 나온 팀 키를 추천. 조직 설정의 `teams` 에 있는지 대조 |

요약을 한 블록으로 보이고 OK 를 받은 뒤 쓴다.

```json
{ "version": 1, "name": "...", "role": "...", "chapter_bank": "dev", "linear": { "org": "dev", "team": "BE" } }
```

쓴 뒤 다시 읽어 보인다. 모드는 다음 세션부터 이 값을 지시문에 넣는다.

## 3. 일하는 방식 (선택)

사용자가 원하면 아래를 하나씩 묻고, 답마다 개인 기억에 `retain` 한다(`tags: ["profile"]`, 개인은 쓰기 자유).

- 보고 형식 (표 · 문장, 길이)
- 확인받아야 하는 일 (커밋 · 배포 · 외부 발송 등)
- 자주 쓰는 레포 · 작업 폴더
- 피하고 싶은 것

이미 같은 내용이 있으면(`recall` 로 먼저 확인) 새로 남기지 않는다. 바뀐 내용이면 `update_memory` 를 쓴다.
