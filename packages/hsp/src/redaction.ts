import { keccak256, stringToBytes } from "viem";
import type { HspCallRecord } from "./types";

/** Redacts a COPY for publishable fixtures; never use the result as gateway instructions. */
export function publicHspRecord(record: HspCallRecord) {
  const fields: string[] = [];
  const redact = (v: unknown, path: string): unknown => {
    if (Array.isArray(v)) return v.map((item, n) => redact(item, `${path}[${n}]`));
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(
      Object.entries(v).map(([key, value]) => {
        if (
          /^(signature|user_authorization|authorization|payment_mandate_json|paymentMandateJson)$/i.test(key) &&
          value
        ) {
          fields.push(`${path}.${key}`);
          return [key, "[REDACTED: reusable payment authorization]"];
        }
        return [key, redact(value, `${path}.${key}`)];
      }),
    );
  };
  const copy = redact(record, "call") as HspCallRecord;
  return {
    ...copy,
    redaction: {
      fields,
      sourceJsonHash: keccak256(stringToBytes(JSON.stringify(record))),
      scope: "Publishable recording copy only; opaque gateway payloads were passed unchanged on the payment path.",
    },
  };
}
