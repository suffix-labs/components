import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ScrollView, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { useMachine } from "@xstate/react";
import { BuildStatusOverlay, useBuildStatus, type BuildStatus } from "@components/preview";

// The workbench's own chrome is generated from design/tool.json. The tool is
// its own first customer: every visual element on screen below comes out of
// the same compiler it exists to demonstrate. `pnpm design:self` rebuilds it
// on every edit.
import {
  EntryRow,
  Panel,
  WbButton,
  WbChart,
  WbInput,
  WbSheet,
  WbState,
  WbTabs,
  WbText,
  useTheme,
  workbenchFlowMachine,
} from "@workbench/design-system";
import { readRoute, writeRoute } from "./route";
import { componentDetail, flowDetail, subjectNames, subjects, tokenEntries, tokenTabs, type Subject, type SubjectName, type TokenTab } from "./subjects";

function Page({ title, caption, onBack, children }: { title: string; caption?: string; onBack: () => void; children: ReactNode }) {
  return (
    <View style={{ gap: 12 }}>
      <WbText role="title">{title}</WbText>
      {caption && <WbText role="caption">{caption}</WbText>}
      {children}
      <WbButton variant="ghost" label="Back" onPress={onBack} />
    </View>
  );
}

function TokensScreen({ subject, onBack }: { subject: Subject; onBack: () => void }) {
  const [tab, setTab] = useState<TokenTab>("Colors");
  const [query, setQuery] = useState("");
  const all = useMemo(() => tokenEntries(subject.doc, tab), [subject, tab]);
  const entries = all.filter((e) => e.title.toLowerCase().includes(query.toLowerCase()));
  return (
    <Page title="Tokens" caption={subject.doc.metadata.name} onBack={onBack}>
      <WbTabs options={[...tokenTabs]} value={tab} onChange={(v) => setTab(v as TokenTab)} />
      <WbInput placeholder="Filter tokens" value={query} onChangeText={setQuery} />
      {(tab === "Spacing" || tab === "Radius") && <WbChart data={all.map((e) => parseFloat(e.value))} tinted />}
      <Panel>
        {entries.length === 0 ? (
          <WbState glyph="∅" title="No matches" description={`No ${tab.toLowerCase()} token matches "${query}".`} />
        ) : (
          entries.map((e) => <EntryRow key={e.title} title={e.title} value={e.value} />)
        )}
      </Panel>
    </Page>
  );
}

function CheckResult({ status }: { status: BuildStatus | null }) {
  if (!status) {
    return <WbState glyph="?" title="No live checks" description="Start the workbench with `pnpm design:self` to check and rebuild on every edit." />;
  }
  if (status.state === "building") return <WbState glyph="…" title="Building" description="Checking the design sources." />;
  if (status.state === "error") {
    return <WbState glyph="!" title="Build failed" description={`${status.error ?? "Unknown error"}\n\nThe last good build is still shown.`} />;
  }
  return (
    <WbState
      glyph="✓"
      title="Both designs are valid"
      description={`design/tool.json and design/system.json passed and built in ${status.durationMs ?? 0} ms, at ${new Date(status.ts).toLocaleTimeString()}.`}
    />
  );
}

export default function App() {
  const theme = useTheme();
  const status = useBuildStatus();
  const [initial] = useState(readRoute);
  const [state, send] = useMachine(workbenchFlowMachine, {
    snapshot: workbenchFlowMachine.resolveState({ value: initial.screen, context: {} } as Parameters<typeof workbenchFlowMachine.resolveState>[0]),
  });
  const [subjectName, setSubjectName] = useState<SubjectName>(initial.subject);
  const [flowName, setFlowName] = useState(initial.flow);
  const screen = String(state.value);
  const subject: Subject = subjects[subjectName];
  const { doc } = subject;
  const flow = doc.flows.find((f) => f.name === flowName) ?? doc.flows[0];
  const Flow = flow && subject.flow(flow.name);
  const back = () => send({ type: "BACK" });

  useEffect(() => writeRoute({ screen, subject: subjectName, flow: flow?.name }), [screen, subjectName, flow?.name]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingTop: 64, gap: 12, maxWidth: 720, width: "100%", alignSelf: "center" }}
      >
        <StatusBar style="auto" />

        {(screen === "overview" || screen === "confirmSheet") && (
          <View style={{ gap: 12 }}>
            <WbText role="headline">Design system</WbText>
            <WbText role="caption">
              This workbench is generated from design/tool.json by the same compiler it inspects.
            </WbText>
            <WbTabs options={subjectNames} value={subjectName} onChange={(v) => setSubjectName(v as SubjectName)} />
            <Panel>
              <WbText role="title">{doc.metadata.name}</WbText>
              <WbText role="caption">{`${subject.source}, version ${doc.metadata.version}`}</WbText>
              <WbButton label="Tokens" onPress={() => send({ type: "TOKENS" })} />
              <WbButton variant="soft" label="Components" onPress={() => send({ type: "COMPONENTS" })} />
              <WbButton variant="soft" label="Flows" onPress={() => send({ type: "FLOWS" })} />
              <WbButton variant="ghost" label="Checks" onPress={() => send({ type: "CHECKS" })} />
              <WbButton variant="ghost" label="Sheet demo" onPress={() => send({ type: "SHEET" })} />
            </Panel>
            <WbSheet onClose={() => send({ type: "CLOSE" })} title="Sheets work" visible={screen === "confirmSheet"}>
              <WbText role="caption">This screen is a statechart state presented as a bottom sheet.</WbText>
              <WbButton label="Close" onPress={() => send({ type: "CLOSE" })} />
            </WbSheet>
          </View>
        )}

        {screen === "tokens" && <TokensScreen subject={subject} onBack={back} />}

        {screen === "components" && (
          <Page title="Components" caption={doc.metadata.name} onBack={back}>
            <Panel>
              {doc.components.map((c) => (
                <EntryRow key={c.name} title={c.name} subtitle={c.archetype} value={componentDetail(c)} onPress={() => send({ type: "OPEN_GALLERY" })} />
              ))}
            </Panel>
          </Page>
        )}

        {screen === "gallery" && (
          <Page title="Gallery" caption={`Live render of every ${doc.metadata.name} component in every variant.`} onBack={back}>
            <Panel>
              <subject.Gallery />
            </Panel>
          </Page>
        )}

        {screen === "flows" && (
          <Page title="Flows" caption={doc.metadata.name} onBack={back}>
            <Panel>
              {doc.flows.map((f) => (
                <EntryRow
                  key={f.name}
                  title={f.name}
                  subtitle={flowDetail(f)}
                  value="play"
                  onPress={() => {
                    setFlowName(f.name);
                    send({ type: "PLAY" });
                  }}
                />
              ))}
            </Panel>
          </Page>
        )}

        {screen === "player" && (
          <Page title="Flow player" caption={flow && `${flow.name}, running live from its generated statechart.`} onBack={back}>
            <Panel>{Flow ? <Flow /> : <WbState glyph="∅" title="No flows" description={`${doc.metadata.name} has no flows.`} />}</Panel>
          </Page>
        )}

        {screen === "checks" && (
          <Page title="Checks" onBack={back}>
            <Panel>
              <CheckResult status={status} />
            </Panel>
          </Page>
        )}
      </ScrollView>
      {status && <BuildStatusOverlay status={status} />}
    </View>
  );
}
