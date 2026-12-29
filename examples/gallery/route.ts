/** Keeps the open screen in the URL on web, so a reload or a shared link returns to it. */
import { Platform } from "react-native";
import { workbenchFlowMachine } from "@workbench/design-system";
import { subjectNames, type SubjectName } from "./subjects";

const onWeb = Platform.OS === "web" && typeof window !== "undefined";
const screens = Object.keys(workbenchFlowMachine.config.states ?? {});

export type Route = { screen: string; subject: SubjectName; flow: string | undefined };

export function readRoute(): Route {
  const url = onWeb ? new URL(window.location.href) : undefined;
  const screen = url?.pathname.slice(1) ?? "";
  return {
    screen: screens.includes(screen) ? screen : String(workbenchFlowMachine.config.initial),
    subject: url?.searchParams.get("inspect") === "tool" ? "This tool" : subjectNames[0]!,
    flow: url?.searchParams.get("flow") ?? undefined,
  };
}

export function writeRoute({ screen, subject, flow }: Route) {
  if (!onWeb) return;
  const query = new URLSearchParams();
  if (subject === "This tool") query.set("inspect", "tool");
  if (screen === "player" && flow) query.set("flow", flow);
  const next = `/${screen}${query.size ? `?${query}` : ""}`;
  if (next !== window.location.pathname + window.location.search) window.history.replaceState(null, "", next);
}
