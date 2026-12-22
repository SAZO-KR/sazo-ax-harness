---
name: linear-pickup
description: Linear 구현 이슈 하나를 PICK → BOUND → INVESTIGATE → CLASSIFY → IMPLEMENT → VERIFY → CLOSE → STOP 순서로 처리한다. 이슈 모드를 켜서 수정 범위 밖 편집 차단 · 지시마다 이슈 주입 · 검증 게이트를 건다.
disable-model-invocation: true
argument-hint: "[이슈 ID, 예: BE-1234]"
---

# /linear-pickup $ARGUMENTS

구현 이슈 전용. 설계 논의 · 분석 · 회의록에는 쓰지 않는다. 선택 기능이다 — 이 명령을 부르지 않으면 이슈 모드는 아무것도 하지 않는다.

- 이슈 모드 상태 = `~/.claude/ax-harness/issues/<이슈 ID>.json`. 파일 안의 `session_id` 로 세션 하나에 묶인다.
- 모드(ax-harness 훅)가 이 파일을 보고 세 가지를 한다: 지시마다 현재 이슈 주입, `allowed_paths` 밖 편집 거부(Edit · Write · NotebookEdit — **Bash 로 바꾸는 건 못 잡는다**), 편집 후 `verify` 가 비었으면 멈춤 한 번 막기.
- 세션당 한 이슈, 열린 이슈(상태 파일) 상한 3개.
- 이 세션의 ID = Bash `echo $CLAUDE_CODE_SESSION_ID` (`/clear` 하면 바뀐다).
- 팀 · 필수 필드 · 결정 게이트 · 검증 예시는 조직 설정(`${CLAUDE_SKILL_DIR}/../linear-intake/orgs/<profile.linear.org>.json`)을 따른다. 거기에 `policy_skill` 이 있고 설치돼 있으면 그 스킬을 `Skill` 로 불러 읽고, 시작 · 끝에 남길 기록과 상태를 옮기는 기준은 정책을 따른다. 조직 설정과 다르면 정책이 우선이다.

진행 체크리스트를 응답에 복사해 단계마다 갱신한다:

```
- [ ] PICK  - [ ] BOUND  - [ ] INVESTIGATE  - [ ] IMPLEMENT  - [ ] VERIFY  - [ ] CLOSE
```

## 1. PICK

- 이 세션 ID 가 `session_id` 인 상태 파일이 이미 있으면 멈춘다. 그 이슈를 닫을지 묻는다(세션당 한 이슈).
- `issues/$ARGUMENTS.json` 이 이미 있으면 넘겨받기다(`/clear` 뒤 재개, 다른 세션에서 이어받기). 이슈 · 완료 기준 · `session_id` 를 보이고 넘겨받을지 묻는다. 승인되면 `session_id` 만 이 세션 ID 로 바꾸고 BOUND 를 건너뛴다.
- 새 이슈인데 상태 파일이 이미 3개면 멈춘다. 목록을 보이고 하나를 먼저 닫을지 묻는다.
- 이슈를 Linear 에서 읽는다(`RetrieveEntities`, 부르는 법은 `linear-intake` 의 "Linear 도구 부르는 법"). 없으면 사용자에게 고르게 한다.
- 정책 스킬(없으면 조직 설정)의 필수 필드 중 빈 것이 있으면 멈추고 `linear-intake` 보강 모드(`/ax-harness:linear-intake <ID>`)로 먼저 채운다.
- 개인 기억에서 이 이슈 · 관련 결정을 `recall` 한다(이슈 ID · 제목 키워드). 나온 것이 있으면 BOUND 에 참고로 보인다.
- 필드가 다 차면 상태를 조직 설정 `start_status`(보통 In Progress)로 바꾼다.

## 2. BOUND

사용자와 아래를 확정하기 전에는 다음 단계로 가지 않는다.

- **완료 기준**: 확인 가능한 문장으로. 숫자 · 응답 · 테스트 이름 등.
- **수정 가능 범위**: 파일 경로 glob 목록. 절대경로, `~/...`, 또는 세션 작업 폴더 기준 상대경로. `**` 는 하위 전부, `*` 는 한 마디 안.
- **검증 방법**: 완료 기준마다 무엇을 실행해 확인할지 (조직 설정 `verify_examples` 참고).

확정되면 상태 파일을 만든다(`session_id` = 이 세션 ID):

```json
{
  "issue": "BE-1234",
  "session_id": "<echo $CLAUDE_CODE_SESSION_ID 결과>",
  "title": "이슈 제목",
  "acceptance": ["완료 기준 1", "완료 기준 2"],
  "allowed_paths": ["~/sazo-workspace/teams/<팀>/repos/<레포>/src/<모듈>/**"],
  "verify": [],
  "notes": []
}
```

## 3. INVESTIGATE

필요한 코드 · 데이터만 본다. 넓은 탐색이 필요하면 서브에이전트에 맡긴다.

## 4. CLASSIFY

새 문제를 발견하면(편집 거부 메시지가 왔을 때 포함):

- 현재 완료 기준을 채우는 데 필수 → 사용자에게 범위 확장을 묻고, 승인되면 `allowed_paths` · `acceptance` 를 고친다.
- 아니면 → `notes` 에 한 줄 기록만 하고 손대지 않는다.

## 5. IMPLEMENT

최소 diff. 요청에 없는 정리 · 리팩터링 금지. 조직 설정 `gates` 에 걸리는 일(PROD 변경 · 배포 · 외부 발송 등)은 하기 전에 사용자 승인을 받는다.

## 6. VERIFY

완료 기준마다 검증을 실행하고, 명령과 결과를 `verify` 에 한 줄씩 적는다. 실패하면 5 로 돌아간다.

## 7. CLOSE

- Linear 이슈 코멘트에 완료 기준별 검증 증거를 남긴다(`PostComment`, 부르는 법은 `linear-intake` 와 같다). 코멘트 문안을 먼저 보이고 OK 를 받는다.
  - 정책 스킬에 끝 기록 양식이 있으면 그 양식으로 쓰고, 검증 증거는 확인 결과 칸에 넣는다.
  - 실제 공수처럼 사람만 아는 값은 담당자에게 묻는다. 세션 시간이나 Linear 시각으로 추측해 채우지 않는다. 답이 없으면 비었다고 알리고 Done 을 제안하지 않는다.
  - 남긴 뒤 이슈를 다시 읽어 코멘트가 들어갔는지 확인한다.
- **기억 남기기** (`memory` 스킬 규칙대로):
  - 이번에 정한 것 · 알게 된 것 중 다시 쓸 만한 것 → 개인 기억에 `retain` (`tags: ["<이슈 ID>"]`). 쓰기 자유지만 남길 문장은 보인다.
  - 챕터가 알아야 할 결정 · 규약 · 장애 원인 → 부서 bank 후보로 문장을 보이고, **명시적 승인**을 받은 뒤에만 `retain`. 내 챕터 bank 만.
- 끝 기록이 남은 뒤에 Done 을 제안한다. 전환은 사용자가 한다.
- `notes` 가 있으면 각 항목을 Backlog 이슈로 만들지 묻는다(만들면 `linear-intake` 순서로).
- 사용자가 닫는다고 하면 이 이슈의 상태 파일만 지운다. 다른 이슈 파일은 건드리지 않는다.

## 8. STOP

"이슈 종료. 다음 작업은 `/clear` 후 새로 시작" 이라고 말하고 멈춘다. 다음 작업을 이어서 시작하지 않는다.
