import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { View, Widget } from "../shared/view";
import { readEvents } from "./events";

// 파세오 화면이 보는 데이터.
// 1. snapshot.json (Claude Code 세션이 쓴 파생) 을 그대로 쓴다 — memory · servers · mcp 위젯은 거기서만 온다.
// 2. view.json 의 bars/text(command) 위젯은 refresh 때 파세오가 직접 다시 돈다 — Claude Code 세션 없이도 갱신.
// 3. 파세오만 아는 것(에이전트 활동)은 events.jsonl 에서 위젯 하나로 만든다.

const run = promisify(execFile);
export const AX_DIR = join(homedir(), ".claude", "ax-harness");
const COMMAND_TIMEOUT_MS = 30_000;

type Spec = { widgets?: { id: string; title?: string; kind: string; command?: string[] }[] };
type Snapshot = { memory?: string; widgets?: Widget[]; updatedAt?: number };

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

async function collectCommand(spec: NonNullable<Spec["widgets"]>[number]): Promise<Widget> {
  const base: Widget = {
    id: spec.id, title: spec.title ?? spec.id, kind: spec.kind,
    line: "", bars: [], collectedAt: Date.now(), collector: "paseo",
  };
  const [cmd, ...args] = spec.command ?? [];
  if (!cmd) return { ...base, error: "command 없음" };
  try {
    const { stdout } = await run(cmd, args, { timeout: COMMAND_TIMEOUT_MS });
    if (spec.kind === "text") return { ...base, line: stdout.trim().split("\n")[0] ?? "" };
    const rows = (JSON.parse(stdout) as { label: string; value: number }[])
      .filter((r) => typeof r.label === "string" && Number.isFinite(r.value));
    return { ...base, line: `${base.title} ${rows.reduce((s, r) => s + r.value, 0)}`, bars: rows };
  } catch (err) {
    return { ...base, error: err instanceof Error ? err.message.split("\n")[0] : String(err) };
  }
}

async function activityWidget(): Promise<Widget> {
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const events = (await readEvents()).filter((e) => e.ts >= since);
  const counts = new Map<string, number>();
  for (const e of events) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  const bars = [...counts].map(([label, value]) => ({ label, value }));
  const asked = counts.get("permission.asked") ?? 0;
  const turns = counts.get("turn.completed") ?? 0;
  return {
    id: "paseo-activity", title: "파세오 에이전트 (24시간)", kind: "activity",
    line: `턴 ${turns} · 승인 요청 ${asked}`, bars, collectedAt: Date.now(), collector: "paseo",
  };
}

export async function getView({ refresh }: { refresh: boolean }): Promise<View> {
  const snapshot = await readJson<Snapshot>(join(AX_DIR, "snapshot.json"));
  const spec = await readJson<Spec>(join(AX_DIR, "view.json"));
  const byId = new Map<string, Widget>((snapshot?.widgets ?? []).map((w) => [w.id, w]));

  if (refresh) {
    const commandSpecs = (spec?.widgets ?? []).filter((w) => w.kind === "bars" || w.kind === "text");
    for (const w of await Promise.all(commandSpecs.map(collectCommand))) byId.set(w.id, w);
  }

  // view.json 순서를 따르고, 거기 없는 스냅샷 위젯은 뒤에 붙인다
  const order = (spec?.widgets ?? []).map((w) => w.id);
  const widgets = [
    ...order.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
    ...[...byId.values()].filter((w) => !order.includes(w.id)),
    await activityWidget(),
  ];
  return {
    memory: snapshot?.memory ?? "기억: 아직 수집 안 됨 (Claude Code 세션을 한 번 열어 주세요)",
    widgets,
    snapshotAt: snapshot?.updatedAt ?? null,
    servedAt: Date.now(),
  };
}
