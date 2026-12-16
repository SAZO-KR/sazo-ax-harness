import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { viewRpc } from "../shared/view";
import type { Widget } from "../shared/view";

// AX 대시보드 화면: 위젯마다 제목 · 요약 · 막대. Claude Code 패널과 같은 데이터(snapshot.json).

function age(ms: number | null): string {
  if (ms === null) return "없음";
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  return `${Math.round(min / 60)}시간 전`;
}

export function DashboardScreen({ theme, layout }: PluginScreenProps) {
  const getView = useRpc(viewRpc);
  const [refresh, setRefresh] = useState(0);
  const view = useQuery({
    queryKey: ["ax-view", refresh],
    queryFn: () => getView({ refresh: refresh > 0 }),
    refetchInterval: 60_000,
  });
  const s = useMemo(
    () => ({
      screen: { flex: 1, padding: layout.compact ? 16 : 24, backgroundColor: theme.colors.surface0 },
      title: { color: theme.colors.foreground, fontSize: 16, fontWeight: "600" as const, marginBottom: 4 },
      text: { color: theme.colors.foreground },
      dim: { color: theme.colors.foregroundMuted },
      error: { color: theme.colors.statusDanger },
      card: { padding: 12, marginBottom: 12, borderRadius: 8, backgroundColor: theme.colors.surface1 },
      track: { flex: 1, height: 8, borderRadius: 4, backgroundColor: theme.colors.surface2, overflow: "hidden" as const },
      fill: { height: 8, backgroundColor: theme.colors.accent },
      row: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, marginTop: 4 },
      label: { color: theme.colors.foreground, width: 120 },
      button: { padding: 10, borderRadius: 6, backgroundColor: theme.colors.accent, alignSelf: "flex-start" as const },
      buttonText: { color: theme.colors.accentForeground },
    }),
    [theme, layout.compact],
  );

  const data = view.data;
  return (
    <ScrollView style={s.screen}>
      <Text style={[s.title, { fontSize: 20 }]}>AX 하네스</Text>
      <Text style={s.dim}>{data ? data.memory : view.isLoading ? "불러오는 중…" : "불러오지 못함"}</Text>
      <Text style={[s.dim, { marginBottom: 16 }]}>Claude Code 수집 {age(data?.snapshotAt ?? null)}</Text>
      {data?.widgets.map((w) => <WidgetCard key={w.id} widget={w} styles={s} />)}
      <Pressable accessibilityRole="button" accessibilityLabel="새로고침" style={s.button} onPress={() => setRefresh((n) => n + 1)}>
        <Text style={s.buttonText}>새로고침</Text>
      </Pressable>
    </ScrollView>
  );
}

type Styles = Record<string, object>;

function WidgetCard({ widget: w, styles: s }: { widget: Widget; styles: Styles }) {
  const max = Math.max(0, ...w.bars.map((b) => b.value));
  return (
    <View style={s.card}>
      <Text style={s.title}>{w.title}</Text>
      {w.error ? <Text style={s.error}>{w.error}</Text> : <Text style={s.text}>{w.line}</Text>}
      {w.bars.map((b, i) => (
        <View key={`${b.label}-${i}`} style={s.row}>
          <Text style={s.label} numberOfLines={1}>{b.label}</Text>
          <View style={s.track}>
            <View style={[s.fill, { width: `${max > 0 ? (b.value / max) * 100 : 0}%` }]} />
          </View>
          <Text style={s.text}>{b.value}</Text>
        </View>
      ))}
      <Text style={[s.dim, { marginTop: 4, fontSize: 12 }]}>{w.collector} · {new Date(w.collectedAt).toLocaleTimeString()}</Text>
    </View>
  );
}
