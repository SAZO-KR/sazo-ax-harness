import { appendFile, mkdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// 원장 최소형: 파세오 에이전트의 승인·턴 결과를 한 줄씩 남긴다.
// 위치 ~/.claude/ax-harness/events.jsonl (개인 로컬, 레포에 올리지 않음).
// 남기는 것은 메타데이터뿐: 도구 이름·결정·결과. 도구 입력·대화 본문은 남기지 않는다 (위키 감사 원칙: 질의어·본문 미기록).

const DIR = join(homedir(), ".claude", "ax-harness");
const FILE = join(DIR, "events.jsonl");
const MAX_READ = 2000;

export type AxEvent = {
  ts: number;
  kind: "permission.asked" | "permission.resolved" | "turn.completed" | "turn.failed" | "turn.canceled";
  agentId: string;
  provider: string;
  cwd: string;
  tool?: string;
  behavior?: "allow" | "deny";
  memoryWrite?: boolean;
};

export async function appendEvent(event: AxEvent): Promise<void> {
  await mkdir(DIR, { recursive: true });
  await appendFile(FILE, JSON.stringify(event) + "\n", "utf8");
}

export async function readEvents(): Promise<AxEvent[]> {
  try {
    const lines = (await readFile(FILE, "utf8")).trim().split("\n").slice(-MAX_READ);
    return lines.flatMap((l) => {
      try {
        return [JSON.parse(l) as AxEvent];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

/** 기억 쓰기 도구인가 — 승인 요청을 폰으로 알릴지 가른다 */
export function isMemoryWrite(toolName: string): boolean {
  return /hindsight/i.test(toolName) && /(retain|ingest|delete|invalidate|update_bank|create_bank)/i.test(toolName);
}
