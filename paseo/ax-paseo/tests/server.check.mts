// 데몬 없이 서버 로직 검증: contribute() 에 가짜 server 를 주고 훅을 직접 불러 본다.
// 실행: npx tsx tests/server.check.mts   (HOME 을 임시 폴더로 바꿔 실제 파일을 건드리지 않음)
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const home = mkdtempSync(join(tmpdir(), "ax-paseo-"));
process.env.HOME = home;
const dir = join(home, ".claude", "ax-harness");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "view.json"), JSON.stringify({ widgets: [
  { id: "memory", kind: "memory" },
  { id: "cmd", title: "샘플", kind: "bars", command: ["sh", "-c", "echo '[{\"label\":\"a\",\"value\":3},{\"label\":\"b\",\"value\":1}]'"] },
  { id: "bad", kind: "bars", command: ["sh", "-c", "exit 3"] },
] }));
writeFileSync(join(dir, "snapshot.json"), JSON.stringify({ memory: "기억: 2단계 · 조직 그룹 필요", updatedAt: 1, widgets: [
  { id: "memory", title: "사내 기억", kind: "memory", line: "기억: 2단계 · 조직 그룹 필요", bars: [], collectedAt: 1, collector: "claude-code" },
  { id: "linear", title: "Linear", kind: "mcp", line: "Linear 3", bars: [{ label: "Todo", value: 3 }], collectedAt: 1, collector: "claude-code" },
] }));

const { default: contribute } = await import("../index.server.ts");
const hooks: Record<string, (p: any, c: any) => Promise<unknown>> = {};
const sent: any[] = [];
let rpc: ((i: any) => Promise<any>) | undefined;
const server: any = {
  handle: (_c: unknown, h: any) => { rpc = h; },
  addHook: (name: string, h: any) => { hooks[name] = h; return () => {}; },
  notifications: { send: async (i: any) => { sent.push(i); return { status: "sent", notificationId: "n1" }; } },
};
contribute(server);

const agent = { id: "agent-1234567890", provider: "claude", cwd: "/w", title: "T", background: false, metadata: {}, workspaceId: null, parentAgentId: null };
await hooks["agent.permission.before"]!({ agent, request: { id: "r1", provider: "claude", name: "mcp__litellm-mcp__hindsight_department-retain", kind: "tool", title: "retain" } }, {});
await hooks["agent.permission.before"]!({ agent, request: { id: "r2", provider: "claude", name: "Bash", kind: "tool" } }, {});
await hooks["agent.permission.after"]!({ agent, requestId: "r1", resolution: { behavior: "deny" } }, {});
await hooks["agent.turn.after"]!({ agent, turnId: "t1", outcome: { kind: "completed" } }, {});
await hooks["agent.turn.after"]!({ agent: { ...agent, background: true }, turnId: "t2", outcome: { kind: "completed" } }, {});

// 1. 알림은 기억 쓰기 요청에만
assert.equal(sent.length, 1);
assert.equal(sent[0].title, "기억 쓰기 승인 요청");
assert.deepEqual(sent[0].open, { type: "agent", agentId: agent.id });

// 2. 원장: 4줄, 도구 입력·본문 없음, 백그라운드 턴 제외
const lines = readFileSync(join(dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
assert.deepEqual(lines.map((l) => l.kind), ["permission.asked", "permission.asked", "permission.resolved", "turn.completed"]);
assert.equal(lines[0].memoryWrite, true);
assert.equal(lines[1].memoryWrite, false);
assert.ok(lines.every((l) => !("input" in l)));

// 3. 화면 데이터: view.json 순서 + 스냅샷 + command 재수집 + 활동 위젯
const view = await rpc!({ refresh: true });
assert.deepEqual(view.widgets.map((w: any) => w.id), ["memory", "cmd", "bad", "linear", "paseo-activity"]);
assert.equal(view.widgets[1].collector, "paseo");
assert.deepEqual(view.widgets[1].bars, [{ label: "a", value: 3 }, { label: "b", value: 1 }]);
assert.match(view.widgets[2].error, /Command failed|exit/i);
assert.equal(view.widgets[4].line, "턴 1 · 승인 요청 2");
assert.equal(view.memory, "기억: 2단계 · 조직 그룹 필요");

// 4. refresh 없으면 command 를 돌리지 않는다 (스냅샷에 없는 cmd 는 빠짐)
const cached = await rpc!({ refresh: false });
assert.deepEqual(cached.widgets.map((w: any) => w.id), ["memory", "linear", "paseo-activity"]);

console.log("ax-paseo server check: 모두 통과");
