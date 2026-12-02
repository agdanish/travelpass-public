import { z } from "zod";
import { DeploymentSchema } from "./deployments";
import { EVM_ROLES } from "./keys";

export const InstitutionPolicySchema = z
  .object({
    v: z.literal(1),
    version: z.string().min(1),
    maxPaymentUsd: z.string().regex(/^\d+\.\d{2}$/),
    slippageBps: z.number().int().min(0).max(10000),
    maxFeeUsd: z.string().regex(/^\d+\.\d{2}$/),
    allowedJurisdictions: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
    /** Versioning: this version applies from effectiveFrom (inclusive) until effectiveUntil (exclusive). */
    effectiveFrom: z.iso.datetime().optional(),
    effectiveUntil: z.iso.datetime().optional(),
    /** Institution type this commercial policy is written for (descriptive; not a licensing claim). */
    institutionType: z.enum(["kr-registered-vasp", "hk-licensed-stablecoin-issuer", "custodian", "other"]).optional(),
    /** Transaction characteristic: the purposes this institution accepts. Absent = no purpose restriction. */
    allowedPurposes: z.array(z.string().min(1)).min(1).optional(),
  })
  .strict()
  .refine((p) => !p.effectiveFrom || !p.effectiveUntil || p.effectiveFrom < p.effectiveUntil, "empty effective window");
export type InstitutionPolicyVersion = z.infer<typeof InstitutionPolicySchema>;
/** A versioned policy profile: at any instant exactly one version may be in force. */
export const InstitutionPolicySetSchema = z
  .array(InstitutionPolicySchema)
  .min(1)
  .max(32)
  .refine((set) => new Set(set.map((p) => p.version)).size === set.length, "policy versions must be unique");
/**
 * Selects the single policy version in force at `at`. Refuses (throws) when none applies, or when windows overlap,
 * so a gap or an ambiguous schedule fails closed instead of silently applying a stale or wrong version.
 */
export function selectEffectivePolicy<T extends InstitutionPolicyVersion>(set: readonly T[], at: Date): T {
  const t = at.getTime();
  const active = set.filter(
    (p) =>
      (!p.effectiveFrom || Date.parse(p.effectiveFrom) <= t) && (!p.effectiveUntil || t < Date.parse(p.effectiveUntil)),
  );
  if (active.length === 0) throw new Error(`no institution policy version is in force at ${at.toISOString()}`);
  if (active.length > 1)
    throw new Error(
      `overlapping institution policy versions at ${at.toISOString()}: ${active.map((p) => p.version).join(", ")}`,
    );
  return active[0] as T;
}
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const institution = z
  .object({ endpoint: z.url(), policy: z.union([InstitutionPolicySchema, InstitutionPolicySetSchema]) })
  .strict();
/** Isolated prototype services bind IPv4 loopback only; plaintext bearer tokens must never leave it. */
export function isIsolatedLoopbackUrl(value: string, path: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "http:" &&
      url.hostname === "127.0.0.1" &&
      url.port !== "" &&
      url.pathname === path &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}
/**
 * Payer signer endpoint: exact loopback HTTP (default), or an exact HTTPS origin for a remote signer host.
 * The remote form is accepted only because the signer transport is mutually authenticated by pinned keys
 * (request and response signatures), never by a bearer credential.
 */
export function isPayerSignerEndpointUrl(value: string): boolean {
  if (isIsolatedLoopbackUrl(value, "/")) return true;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname !== "" &&
      url.pathname === "/" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}
/** Public metadata only. Every address and network identifier is supplied by config/deployment artifacts. */
export const IsolatedDeploymentSchema = z
  .object({
    deployment: DeploymentSchema,
    coordinatorUrl: z.url(),
    ledgerRpcUrl: z.url(),
    settlement: z.object({ chainId: z.number().int().positive(), rpcUrl: z.url(), token: address }).strict(),
    addresses: z
      .record(z.string(), address)
      .refine((map) => Object.keys(EVM_ROLES).every((role) => role in map), "public role addresses missing"),
    institutions: z.object({ "HANGANG-KR": institution, "HARBOUR-HK": institution }).strict(),
    /** Separately administered payer-signing process. When present, the coordinator holds no payer key. */
    payerSigner: z.object({ endpoint: z.url() }).strict().optional(),
    /**
     * Separately administered vendor signing process (F7): it holds the registered vendor agents' keys and signs
     * their orders under its own policy. When present, the coordinator holds no vendor agent key. Loopback only.
     */
    vendorSigner: z.object({ endpoint: z.url() }).strict().optional(),
  })
  .strict()
  .superRefine((config, ctx) => {
    const urls = [
      [config.coordinatorUrl, "/", ["coordinatorUrl"]],
      [
        config.institutions["HANGANG-KR"].endpoint,
        "/a2a/institutions/HANGANG-KR",
        ["institutions", "HANGANG-KR", "endpoint"],
      ],
      [
        config.institutions["HARBOUR-HK"].endpoint,
        "/a2a/institutions/HARBOUR-HK",
        ["institutions", "HARBOUR-HK", "endpoint"],
      ],
    ] as readonly (readonly [string, string, readonly string[]])[];
    const signerUrl = config.payerSigner?.endpoint;
    if (signerUrl !== undefined && !isPayerSignerEndpointUrl(signerUrl))
      ctx.addIssue({
        code: "custom",
        path: ["payerSigner", "endpoint"],
        message: "payer signer requires an exact loopback HTTP or HTTPS origin",
      });
    const withSigner =
      signerUrl !== undefined && isIsolatedLoopbackUrl(signerUrl, "/")
        ? [...urls, [signerUrl, "/", ["payerSigner", "endpoint"]] as const]
        : urls;
    const all =
      config.vendorSigner !== undefined
        ? [...withSigner, [config.vendorSigner.endpoint, "/", ["vendorSigner", "endpoint"]] as const]
        : withSigner;
    for (const [url, path, field] of all)
      if (!isIsolatedLoopbackUrl(url, path))
        ctx.addIssue({
          code: "custom",
          path: [...field],
          message: "isolated prototype requires exact loopback HTTP endpoint",
        });
    const origins = all.filter(([url, path]) => isIsolatedLoopbackUrl(url, path)).map(([url]) => new URL(url).origin);
    if (new Set(origins).size !== origins.length)
      ctx.addIssue({
        code: "custom",
        path: ["institutions"],
        message: "coordinator and institutions require distinct ports",
      });
  });
export type IsolatedDeployment = z.infer<typeof IsolatedDeploymentSchema>;
