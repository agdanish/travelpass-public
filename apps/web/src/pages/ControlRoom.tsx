import type { CSSProperties } from "react";
import { DEMO, STATIC, useJson } from "../api";
import { useI18n } from "../i18n";
import { href, useRoute } from "../router";
import { scrollToId } from "../scene/motion";
import { Continuation, SectionHead } from "../scene/Scene";
import { Badge, Card, Inline, KpiTile, LinkButton, Loading, Panel, type Tone } from "../ui";
import { ConsoleView, useConsoleState } from "./control-room/Console";
import { CyberScene } from "./control-room/CyberScene";
import { CR } from "./control-room/copy";
import { PR } from "./proof/copy";

/**
 * Control Room (/app). Template "Cyber Layer" on top, full height (`--scene-h`, default 100svh); the working console is
 * the Continuation below it (`#console`). Static build: the same scene over the recorded snapshot (proof.json, with its own mode).
 */
export default function ControlRoom() {
  return STATIC ? <RecordedRoom /> : <LiveRoom />;
}

const goConsole = () => scrollToId("console");

const SCENE_VARS = { "--scene-h": "100svh" } as CSSProperties;

function LiveRoom() {
  const { lang } = useI18n();
  const c = CR[lang];
  const { fragment } = useRoute();
  const room = useConsoleState();
  const w = room.world.data;
  // `run` keeps a refusal in the console's state (it shows it there), so the scene's button always ends by showing the console.
  const runTrip = () => room.run("S1").then(goConsole);
  return (
    <div style={SCENE_VARS}>
      <CyberScene
        institutions={w?.institutions.length}
        agents={w?.agents.length}
        canRun={Boolean(w)}
        busy={room.busy}
        onRun={() => void runTrip()}
        onConsole={goConsole}
        skipIntro={fragment === "console"}
        recorded={false}
        live={w?.mode === "live"}
      />
      <Continuation id="console" skin="cyber" wide>
        <SectionHead
          eyebrow={c.consoleEyebrow}
          title={c.consoleTitle}
          lead={w?.mode === "live" ? c.consoleLeadLive : DEMO ? c.consoleLeadDemo : c.consoleLead}
        />
        <div className="mt-8">
          <ConsoleView c={room} />
        </div>
      </Continuation>
    </div>
  );
}

type Recorded = {
  generatedAt: string;
  mode: string;
  counters: Record<string, number>;
  payments: { flowId: string; scenario: string; status?: string }[];
};

function RecordedRoom() {
  const { lang } = useI18n();
  const c = CR[lang];
  const { fragment } = useRoute();
  const proof = useJson<Recorded>("./proof.json");
  const p = proof.data;
  const rail: Tone = p?.mode.startsWith("live") ? "real" : "simulated";
  return (
    <div style={SCENE_VARS}>
      <CyberScene
        canRun={false}
        busy={false}
        onRun={() => undefined}
        onConsole={goConsole}
        skipIntro={fragment === "console"}
        recorded
      />
      <Continuation id="console" skin="cyber" wide>
        <SectionHead eyebrow={c.staticEyebrow} title={c.staticTitle} lead={c.staticLead} />
        <div className="mt-8 space-y-4">
          {!p ? (
            proof.error ? (
              <Inline tone="warning">{c.staticMissing}</Inline>
            ) : (
              <Loading rows={3} />
            )
          ) : (
            <>
              <Card title={c.staticCounters} right={<Badge tone={rail}>{p.mode}</Badge>}>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {Object.entries(p.counters).map(([k, v]) => (
                    <KpiTile key={k} value={v} label={PR[lang].counterLabels[k] ?? k} />
                  ))}
                </div>
              </Card>
              <Card title={c.staticPayments}>
                {!p.payments.length ? (
                  <p className="text-body-sm text-fg-muted">{c.staticNone}</p>
                ) : (
                  <ul className="grid gap-3 md:grid-cols-2">
                    {p.payments.map((x) => (
                      <li key={x.flowId}>
                        <Panel className="flex items-center justify-between gap-3">
                          <span className="font-mono text-code text-fg-muted">
                            {x.scenario} · {x.flowId.slice(-8)}
                          </span>
                          <Badge tone={rail}>{x.status ?? "unavailable"}</Badge>
                        </Panel>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </>
          )}
          <LinkButton variant="primary" href={href("/proof")}>
            {c.staticProof}
          </LinkButton>
        </div>
      </Continuation>
    </div>
  );
}
