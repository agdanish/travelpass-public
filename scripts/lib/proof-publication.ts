import { containsSecret } from "@travelpass/config";
import { recordIdFor } from "@travelpass/core";

const allowed =
  /^(?:docs\/PROOF\.md|docs\/proof\/hsp-receipts\.json|deployments\/(?:133|177)\.json|apps\/web\/public\/proof\.json|apps\/web\/public\/proof-bundles\/[a-zA-Z0-9_-]+\.json)$/;
const dangerousKey =
  /^(?:private_?key|secret|password|access_?token|api_?key|user_?authorization|payment_?mandate_?json|payment_?payload|authorization)$/i;

export function assertCleanIndex(staged: string[]) {
  if (staged.length) throw new Error("refused: existing staged changes; leave them untouched and use a clean index");
}

/** A valid bundle can still belong to a different flow; never publish it under the requested name. */
export function assertBundleFlow(flowId: string, bundle: { attestation: { recordId: string } }) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(flowId)) throw new Error("invalid --flow-id");
  if (bundle.attestation.recordId.toLowerCase() !== recordIdFor(flowId).toLowerCase())
    throw new Error("proof bundle does not belong to the requested flow");
}

/** This guard supplements, not replaces, a human review of identity and opaque data. */
export function assertPublishable(path: string, content: string, secrets: string[]) {
  if (!allowed.test(path)) throw new Error(`refused: path is not a specifically allowed proof artifact: ${path}`);
  if (containsSecret(content, secrets) || /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/.test(content)) {
    throw new Error(`refused: a configured secret appears in ${path}`);
  }
  if (!path.endsWith(".json")) return;
  const inspect = (v: unknown): void => {
    if (typeof v === "string") {
      if (containsSecret(v, secrets)) throw new Error(`refused: a configured secret appears in ${path}`);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach(inspect);
      return;
    }
    if (!v || typeof v !== "object") return;
    for (const [key, value] of Object.entries(v)) {
      if (containsSecret(key, secrets)) throw new Error(`refused: a configured secret appears in ${path}`);
      if (dangerousKey.test(key) && value != null && value !== "[REDACTED: reusable payment authorization]") {
        throw new Error(`refused: sensitive field in ${path}`);
      }
      inspect(value);
    }
  };
  inspect(JSON.parse(content));
}
