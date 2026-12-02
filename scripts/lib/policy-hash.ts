import { canonicalHash } from "@travelpass/core";

/** Same binding as services/node institutionPolicyHash: the canonical hash of the exact policy version. */
export const institutionPolicyHashOf = (policy: unknown) => canonicalHash(policy);
