import type { PluginServerContext } from "@getpaseo/plugin/server";
import { viewRpc } from "./shared/view";
import { getView } from "./server/view";
import { appendEvent, isMemoryWrite } from "./server/events";

// ax-paseo: 파세오 껍데기. 규칙은 Claude Code 플러그인(ax-harness)에만 있다.
// 파세오에서 띄운 Claude Code 에 그 플러그인이 그대로 실리므로(실측 03-paseo) 여기선 다시 쓰지 않는다.
// 하는 일 셋:
//   1. 화면: Claude Code 가 쓴 snapshot.json 과 command 위젯을 대시보드 화면으로 (ax.view.get)
//   2. 알림: 기억 쓰기 도구의 승인 요청을 폰으로 (승인 자체는 사람이 앱에서)
//   3. 원장: 승인·턴 결과를 events.jsonl 에 메타데이터만

export default function contribute(server: PluginServerContext) {
  server.handle(viewRpc, getView);

  const offAsked = server.addHook("agent.permission.before", async ({ agent, request }) => {
    const memoryWrite = isMemoryWrite(request.name);
    await appendEvent({
      ts: Date.now(), kind: "permission.asked", agentId: agent.id, provider: agent.provider,
      cwd: agent.cwd, tool: request.name, memoryWrite,
    });
    if (memoryWrite) {
      await server.notifications.send({
        title: "기억 쓰기 승인 요청",
        body: `${agent.title ?? agent.id.slice(0, 8)}: ${request.title ?? request.name}`,
        key: `ax-perm-${request.id}`,
        open: { type: "agent", agentId: agent.id },
      });
    }
  });

  const offResolved = server.addHook("agent.permission.after", async ({ agent, resolution }) => {
    await appendEvent({
      ts: Date.now(), kind: "permission.resolved", agentId: agent.id, provider: agent.provider,
      cwd: agent.cwd, behavior: resolution.behavior,
    });
  });

  const offTurn = server.addHook("agent.turn.after", async ({ agent, outcome }) => {
    if (agent.background) return;
    const kind = outcome.kind === "completed" ? "turn.completed" : outcome.kind === "failed" ? "turn.failed" : "turn.canceled";
    await appendEvent({ ts: Date.now(), kind, agentId: agent.id, provider: agent.provider, cwd: agent.cwd });
  });

  console.log("[ax-paseo] loaded");
  return () => {
    offAsked();
    offResolved();
    offTurn();
  };
}
