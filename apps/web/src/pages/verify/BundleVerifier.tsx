import { useState } from "react";
import { verifyProofBundle } from "../../../../../packages/core/src/proof";
import { useI18n } from "../../i18n";
import { Card, Inline, Tick } from "../../ui";

export function BundleVerifier() {
  const { lang } = useI18n();
  const ko = lang === "ko";
  const [result, setResult] = useState<Awaited<ReturnType<typeof verifyProofBundle>> | null>(null);
  const [error, setError] = useState(false);
  const failed = result?.checks.filter((c) => !c.ok) ?? [];
  return (
    <Card title={ko ? "증빙 파일 검증" : "Verify Proof Bundle"}>
      <p className="mb-4 text-body-sm text-fg-muted">
        {ko
          ? "서명과 거래 일관성을 브라우저에서 오프라인으로 검사하며, 파일은 업로드되지 않습니다. 기관 신원과 정산 영수증은 체인을 읽는 독립 RPC 검증기(pnpm proof:verify)로 확인해야 합니다."
          : "Check signatures and transaction consistency offline, in your browser. No file is uploaded. Institution identities and settlement receipts need the independent RPC verifier (pnpm proof:verify), which reads both chains."}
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
            {ko
              ? "파일을 검사할 수 없습니다(JSON 파일, 최대 1 MB)."
              : "Unable to check this file (JSON only, up to 1 MB)."}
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
                  ? `검증 실패: 검사 ${result.checks.length}개 중 ${failed.length}개가 통과하지 못했습니다(${failed.map((c) => c.id).join(", ")}). 이 증빙을 신뢰하지 마세요.`
                  : `Verification FAILED: ${failed.length} of ${result.checks.length} checks did not pass (${failed.map((c) => c.id).join(", ")}). Do not rely on this bundle.`}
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
                    ? `소유자 사전 서명 승인: 본인 서명 위임이 ${result.ownerApproval.approver}의 승인을 요구합니다${result.ownerApproval.present ? "." : "만, 이 파일에는 승인이 없습니다."}`
                    : `Owner pre-sign approval: the principal-signed mandate requires approval by ${result.ownerApproval.approver}${result.ownerApproval.present ? "." : ", but this file carries none."}`
                  : ko
                    ? "소유자 사전 서명 승인: 서명된 약정이 승인 필요 여부를 밝히지 않아, 누락된 승인을 이 파일만으로는 탐지할 수 없습니다. RPC 검증기에 승인자 주소를 독립적으로 지정해야 합니다."
                    : "Owner pre-sign approval: no signed commitment states whether one was required, so an omitted approval cannot be detected from this file alone. The RPC verifier needs the approver address as an independent anchor."}
              </p>
            )}
            <p className="mt-3 text-body-sm text-fg-muted">
              {ko
                ? "전체 위임 권한은 검증되지 않았습니다. 누적 예산과 추가 승인은 별도 증빙이 필요하며, 관할권은 독립적인 레지스트리 확인이 필요합니다."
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
