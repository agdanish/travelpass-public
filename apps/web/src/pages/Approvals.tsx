import { useMemo, useState } from "react";
import { type Approval, STATIC, tokens, useJson } from "../api";
import { useI18n } from "../i18n";
import { href } from "../router";
import { Continuation, SectionHead } from "../scene/Scene";
import { useTheme } from "../theme-provider";
import { Inline, LinkButton, Loading } from "../ui";
import { AP, type Kind } from "./approvals/copy";
import { InboxScene, KINDS } from "./approvals/InboxScene";
import { History, Meaning, RequestList } from "./approvals/Queue";

/**
 * Approval inbox (/approvals). Template "Contact Cybernetic" on top; the Continuation is the working queue: every request
 * waiting for a person, with exactly what will be signed or submitted and the checks that ran, answered by a click; then the
 * history of answers and what each kind of approval means. The static build shows the scene and the explanation only.
 */
export default function ApprovalsPage() {
  return STATIC ? <RecordedApprovals /> : <LiveApprovals />;
}

/** The scene's own ground, so the seam below it has no edge: the clip's pale backdrop in light, the page ground in dark. */
const useSeam = () => (useTheme().theme === "light" ? "#f2f1fa" : "var(--tp-bg)");

function Title({ parts }: { parts: readonly string[] }) {
  return (
    <>
      <span className="tp-dim">{parts[0]}</span> {parts[1]}
    </>
  );
}

const countKinds = (list: Approval[]) =>
  Object.fromEntries(KINDS.map((k) => [k, list.filter((a) => a.kind === k).length])) as Record<Kind, number>;

function LiveApprovals() {
  const { lang } = useI18n();
  const c = AP[lang];
  const seam = useSeam();
  const pending = useJson<Approval[]>("/api/approvals?status=pending", 1_000);
  const everything = useJson<Approval[]>("/api/approvals", 4_000);
  const health = useJson<{ approvalMode?: string }>("/health", 15_000);
  const [kinds, setKinds] = useState<Kind[]>([]);
  const [token, setToken] = useState(tokens.get("approver"));
  const [note, setNote] = useState("");

  const list = pending.data;
  const counts = useMemo(() => (list ? countKinds(list) : null), [list]);
  const shown = useMemo(
    () => (list ? list.filter((a) => !kinds.length || kinds.includes(a.kind)) : null),
    [list, kinds],
  );
  const decided = useMemo(
    () =>
      everything.data
        ? everything.data
            .filter((a) => a.status !== "pending")
            .sort((a, b) => Date.parse(b.decidedAt ?? b.createdAt) - Date.parse(a.decidedAt ?? a.createdAt))
        : null,
    [everything.data],
  );
  const status = list ? "live" : pending.error ? "offline" : "checking";
  const answered = (a: Approval, action: "approve" | "decline") => {
    setNote(`${c.kinds[a.kind]}: ${c.decisions[action === "approve" ? "approved" : "declined"]}`);
    void pending.reload();
    void everything.reload();
  };

  return (
    <div className="ix-page">
      <InboxScene kinds={kinds} onKinds={setKinds} counts={counts} status={status} />
      <Continuation id="console" skin="paper" seamFrom={seam} wide>
        <SectionHead eyebrow={c.eyebrow} title={<Title parts={c.title} />} lead={c.lead2} />
        <div className="mt-8 space-y-16">
          <div id="queue">
            {health.data?.approvalMode === "auto" ? <Inline tone="warning">{c.autoNote}</Inline> : null}
            {shown && list ? (
              <RequestList
                pending={shown}
                hidden={list.length - shown.length}
                token={token}
                onToken={setToken}
                onDone={answered}
                onClear={() => setKinds([])}
              />
            ) : pending.error ? (
              <Inline tone="refused">{`${c.loadError} (${pending.error}).`}</Inline>
            ) : (
              <Loading rows={3} />
            )}
            <p role="status" className="sr-only">
              {note}
            </p>
          </div>
          <div id="history">
            <SectionHead eyebrow={c.histEyebrow} title={<Title parts={c.histTitle} />} lead={c.histLead} />
            <div className="mt-8">
              {decided ? (
                <History decided={decided} />
              ) : everything.error ? (
                <Inline tone="refused">{`${c.loadError} (${everything.error}).`}</Inline>
              ) : (
                <Loading rows={3} />
              )}
            </div>
          </div>
          <div id="why">
            <SectionHead eyebrow={c.gateEyebrow} title={<Title parts={c.gateTitle} />} lead={c.gateLead} />
            <div className="mt-8">
              <Meaning />
            </div>
          </div>
        </div>
      </Continuation>
    </div>
  );
}

function RecordedApprovals() {
  const { lang } = useI18n();
  const c = AP[lang];
  const seam = useSeam();
  return (
    <div className="ix-page">
      <InboxScene kinds={[]} onKinds={() => {}} counts={null} status="recorded" />
      <Continuation id="console" skin="paper" seamFrom={seam} wide>
        <SectionHead eyebrow={c.staticEyebrow} title={c.staticTitle} lead={c.staticLead} />
        <div className="mt-8 space-y-16">
          <div id="why">
            <SectionHead eyebrow={c.gateEyebrow} title={<Title parts={c.gateTitle} />} lead={c.gateLead} />
            <div className="mt-8 space-y-6">
              <Meaning />
              <LinkButton variant="primary" pill href={href("/proof")}>
                {c.proofLink}
              </LinkButton>
            </div>
          </div>
        </div>
      </Continuation>
    </div>
  );
}
