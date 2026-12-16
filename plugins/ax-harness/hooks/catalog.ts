import type { Catalog } from '../types'

// 회사 위젯 목록. 데이터만 둔다: 읽기 도구만 부르고 command 는 없다 (tests/widgets.test.ts 가 검사).
// 위젯은 서버 이름 대신 connector(skills/connection-status/connections.json 의 id)로 커넥터를 가리킨다.
export const CATALOG: Catalog = {
  "version": 1,
  "widgets": [
    {
      "id": "linear-now",
      "title": "내 Linear · 지금",
      "summary": "진행 · 리뷰 · 이번 주 마감 · 지연을 한눈에, 급한 것 3개",
      "audience": "all",
      "default": true,
      "kind": "linear-now",
      "connector": "linear",
      "params": {
        "stale_started_days": 5,
        "stale_review_days": 3,
        "review_states": [
          "In Review"
        ],
        "list": 3
      },
      "place": [
        "pane",
        "band"
      ]
    },
    {
      "id": "linear-inbox",
      "title": "내 Linear · 알림",
      "summary": "안 읽은 멘션 · 할당 알림, 우선 먼저 최근 5개",
      "audience": "all",
      "default": true,
      "kind": "linear-inbox",
      "connector": "linear",
      "params": {
        "list": 5
      },
      "place": [
        "pane"
      ]
    },
    {
      "id": "linear-cycle",
      "title": "이번 사이클",
      "summary": "현재 사이클의 완료 / 전체와 남은 날",
      "audience": "all",
      "default": true,
      "kind": "linear-cycle",
      "connector": "linear",
      "place": [
        "pane"
      ]
    },
    {
      "id": "linear-team",
      "title": "팀 Linear · 지금",
      "summary": "팀 진행 · 지연 · 멈춤과 사람별 진행 수 (리드용)",
      "audience": "lead",
      "kind": "linear-team",
      "connector": "linear",
      "params": {
        "stale_started_days": 5,
        "stale_review_days": 3,
        "review_states": [
          "In Review"
        ],
        "list": 5
      },
      "place": [
        "pane"
      ]
    },
    {
      "id": "memory",
      "title": "사내 기억",
      "summary": "사내 기억 연결 상태",
      "audience": "all",
      "default": true,
      "kind": "memory",
      "place": [
        "pane"
      ],
      "collapsed": true
    },
    {
      "id": "servers",
      "title": "MCP 연결",
      "summary": "연결된 커넥터 수 (개발자용)",
      "audience": "dev",
      "kind": "servers",
      "place": [
        "pane"
      ],
      "collapsed": true
    }
  ]
}
