// 파세오 쪽 화면 데이터 계약.
// 형식은 Claude Code 플러그인의 plugins/ax-harness/types/index.d.ts 와 같다. 바꾸면 둘 다 고친다.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

const bar = z.object({ label: z.string(), value: z.number() });

export const widgetSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.string(),
  line: z.string(),
  bars: z.array(bar),
  error: z.string().optional(),
  collectedAt: z.number(),
  collector: z.string(),
});

export const viewSchema = z.object({
  memory: z.string(),
  widgets: z.array(widgetSchema),
  /** snapshot.json 을 Claude Code 가 마지막으로 쓴 시각. 없으면 null */
  snapshotAt: z.number().nullable(),
  /** 이 응답을 만든 시각 */
  servedAt: z.number(),
});

export type View = z.infer<typeof viewSchema>;
export type Widget = z.infer<typeof widgetSchema>;

export const viewRpc = defineRpc({
  name: "ax.view.get",
  input: z.object({ refresh: z.boolean() }),
  output: viewSchema,
});
