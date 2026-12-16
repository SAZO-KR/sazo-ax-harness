import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { DashboardScreen } from "./client/dashboard";

function DashboardItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon="LayoutDashboard"
      active={currentScreen?.screenId === "ax-dashboard"}
      onPress={() => openScreen({ screenId: "ax-dashboard" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "ax-dashboard", title: "AX 하네스", Component: DashboardScreen });
  client.addSidebarHeaderItem({ id: "ax-dashboard", title: "AX 하네스", Component: DashboardItem });
  return () => {};
}
