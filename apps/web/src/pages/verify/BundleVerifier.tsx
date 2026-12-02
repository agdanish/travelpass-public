import { useState } from "react";
import { verifyProofBundle } from "../../../../../packages/core/src/proof";
import { useI18n } from "../../i18n";
import { Card, Inline, Tick } from "../../ui";

export function BundleVerifier() {
  const { lang } = useI18n();
  const ko = lang === "ko";
  const [result, setResult] = useState<Awaited<ReturnType<typeof verifyProofBundle>> | null>(null);
  const [error, setError] = useState(false);
  return (
    <Card title={ko ? "증빙 파일 검증" : "Verify Proof Bundle"}>
      <p className="mb-4 text-body-sm text-fg-muted">
        {ko
          ? "파일은 브라우저에서 검사합니다. 서명과 거래 일관성을 확인하며, 기관 신원과 정산 영수증은 독립 RPC 검증이 필요합니다."
          : "Check signatures and transaction consistency locally in your browser. Institution identities and settlement receipts require the independent RPC verifier. No file is uploaded."}
      </p>
      <label className="block text-body-sm">
        {ko ? "증빙 JSON 파일 선택" : "Choose Proof JSON"}
        <input
          className="mt-2 block w-full"
          type="file"
          accept="application/json,.json"
          onChange={async (e) => {
            setError(false);
            setResult(null);
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              if (file.size > 1_000_000) throw new Error("too large");
              setResult(await verifyProofBundle(JSON.parse(await file.text())));
            } catch {
              setError(true);
            }
          }}
        />
      </label>
      <a
        className="mt-4 inline-block underline"
        href={`${import.meta.env.BASE_URL}proof-bundles/sandbox.json`}
        download
      >
        {ko ? "모의 증빙 다운로드" : "Download Simulated Example"}
      </a>
      <p className="mt-2 text-body-sm text-fg-muted">
        {ko
          ? "가상 기관 · 모의 결제망. 실제 HSP 증빙이 아닙니다."
          : "Fictional institutions; simulated payment rail. This example is not live HSP evidence."}
      </p>
      <div className="mt-4" aria-live="polite">
        {error && (
          <Inline tone="warning">
            {ko ? "파일을 검사할 수 없습니다." : "Unable to check this file (JSON only, up to 1 MB)."}
          </Inline>
        )}
        {result && (
          <>
            <Inline tone={result.ok ? "pending" : "warning"}>
              {result.ok
                ? ko
                  ? "서명과 내용이 일치합니다. 온체인 증빙은 아직 확인되지 않았습니다."
                  : "Signatures and contents are consistent. Chain evidence remains unverified."
                : ko
                  ? "증빙 검사가 실패했습니다."
                  : "Proof checks failed."}
            </Inline>
            <p className="mt-3 text-body-sm" data-assurance={result.assurance}>
              {ko ? "보증 수준: " : "Assurance: "}
              <strong>
                {result.assurance === "failed"
                  ? ko
                    ? "실패"
                    : "failed"
                  : ko
                    ? "부분 (오프라인 검사는 신원과 승인자를 독립적으로 고정하지 않습니다)"
                    : "partial (an offline check never independently anchors identities or the approver)"}
              </strong>
            </p>
            {result.ownerApproval && (
              <p className="mt-2 text-body-sm text-fg-muted">
                {result.ownerApproval.source === "principal-signed-mandate"
                  ? ko
                    ? `소유자 사전 서명 승인: 위임자가 서명한 위임장이 ${result.ownerApproval.approver}의 승인을 요구합니다${result.ownerApproval.present ? "." : " — 파일에 승인이 없습니다."}`
                    : `Owner pre-sign approval: the principal-signed mandate requires approval by ${result.ownerApproval.approver}${result.ownerApproval.present ? "." : ", but this file carries none."}`
                  : ko
                    ? "소유자 사전 서명 승인: 서명된 약정이 승인 필요 여부를 밝히지 않아, 누락된 승인을 이 파일만으로는 탐지할 수 없습니다. RPC 검증기에 승인자 주소를 독립적으로 지정해야 합니다."
                    : "Owner pre-sign approval: no signed commitment states whether one was required, so an omitted approval cannot be detected from this file alone. The RPC verifier needs the approver address as an independent anchor."}
              </p>
            )}
            <p className="mt-3 text-body-sm text-fg-muted">
              {ko
                ? "전체 위임 권한은 검증되지 않았습니다. 누적 예산과 추가 승인은 별도 증빙이 필요하며, 관할권은 독립 RPC 확인이 필요합니다."
                : "Full delegated authority is not verified. Cumulative budget and step-up approval need separate evidence; jurisdiction requires an independent registry check."}
              {result.bundle?.v === 2 &&
                (ko
                  ? " 이 v2 증빙은 목적도 독립적으로 확인하지 못합니다."
                  : " This v2 bundle also does not bind purpose.")}
            </p>
            <ul className="mt-3 space-y-2">
              {result.checks.map((c) => (
                <li key={c.id}>
                  <Tick ok={c.ok}>
                    {c.id}: {c.detail}
                  </Tick>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Card>
  );
}
