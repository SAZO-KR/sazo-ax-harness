# sazo-ax-harness

SAZO AX 하네스: Claude Code · Claude Desktop 에서 쓰는 사내 플러그인입니다.
사내 기억(Hindsight) · Linear · Slack · Notion 을 회사 커넥터(LiteLLM) 하나로 연결하고, 업무 스킬과 화면(상태줄 · 띠 · `/ax-view` 패널)을 제공합니다.

> [!WARNING]
> **공개 레포입니다. 누구나 볼 수 있습니다.**
> 회사의 중요정보가 노출되지 않도록 커밋 전에 꼭 확인해 주세요.
> - 토큰 · API 키 · 비밀번호 · 인증서 (예시 값 · `.env.example` 포함)
> - 고객 · 주문 · 매출 · 정산 등 업무 데이터와 그 캡처
> - 내부 문서 · 대화 · 회의 내용, 사람 이름 · 연락처
> - 사내 주소 · 계정 · 인프라 구성은 연결 안내에 꼭 필요한 것만
>
> 실수로 올렸다면 커밋을 지워도 이미 노출된 것으로 봅니다. 바로 개발 챕터에 알리고 해당 값을 폐기 · 교체하세요.

- **큰 그림**: [docs/design.md](docs/design.md)
- **설치 · 사용 가이드**: [docs/guide.md](docs/guide.md)
- **이미 AI 를 쓰던 분**: [docs/switching.md](docs/switching.md) (쓰던 메모리 · 지침 · 스킬 · 연결 옮기기)
- **인증정보 정책**: [docs/security-policy.md](docs/security-policy.md)

## 들어 있는 것

이 레포 자체가 Claude 플러그인 마켓플레이스(`sazo`)입니다.

| 플러그인 | 무엇 |
|---|---|
| `ax-harness` | 본체. 기억 찾기 · 남기기(`memory`), 연결 점검(`connection-status`), 내 화면 바꾸기(`view`), 내 정보(`profile`), Linear 업무 체계(`linear-intake` · `linear-pickup` + 이슈 모드), 인증정보(`secret` + 키체인 모드), 회사 스킬 허브(`skill-hub`), `/ax-view` 패널(현황 · 연결 · 기억 · 인증 · 나) |
| `paseo/ax-paseo` (파세오 플러그인) | 기억 쓰기 승인 폰 알림 · 승인/턴 원장 · 대시보드 화면 (시험 중) |

스킬은 두 곳에 나눠 둡니다.

- **이 레포 (공개)**: 하네스와 기억을 쓰는 데 필요한 기본 스킬만.
- **회사 스킬 허브 (LiteLLM)**: 조직 · 업무 스킬처럼 중앙에서 관리하고 공개 범위(그룹 권한)를 거는 스킬. Claude Code 에는 플러그인 마켓플레이스 `litellm` 으로 들어오고, `skill-hub` 스킬이 찾기 · 설치 · 업데이트를 안내합니다. 조직 정책이나 내부 값이 든 스킬은 이 레포가 아니라 허브에 올립니다.

## 빠른 시작

```sh
# Claude Code
claude plugin marketplace add SAZO-KR/sazo-ax-harness
claude plugin install ax-harness@sazo
```

Claude Desktop: Customize > Plugins > Add marketplace → `SAZO-KR/sazo-ax-harness` → `ax-harness` 설치. 자세한 순서는 [가이드](docs/guide.md)를 보세요.

Claude Code · ChatGPT 등을 이미 쓰고 있었다면, 설치한 뒤 [옮기기 가이드](docs/switching.md)로 쌓아 둔 메모리와 지침을 가져오세요.

## 같이 작업하기

- `main` 에는 PR 로만 반영합니다. 리뷰 1명 이상, 아래 검증 통과가 필요합니다.
- 기능을 바꾸면 `plugins/ax-harness/.claude-plugin/plugin.json` 의 `version` 을 올립니다. 설치된 곳은 이 버전을 보고 업데이트합니다.
- 문서는 지금 상태만 적습니다. 변경 이력은 커밋 · PR 에 남깁니다.

## 검증

```sh
claude plugin validate .                      # 마켓플레이스
claude plugin validate plugins/ax-harness     # 본체
claude plugin test plugins/ax-harness         # 테스트
claude -p "/ax-harness:connection-status" --plugin-dir plugins/ax-harness   # 실제 실행
```
