import { z } from "zod";

/** Exact credential-file schemas of each role. The serve commands and `ops:check` share them so they cannot drift. */
export const institutionSecretsSchema = z
  .object({
    SIGNING_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    ENCRYPTION_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    COORDINATOR_TOKEN: z.string().min(16),
    /** Institution operator credential (administrative routes). Optional only so that older profiles still load. */
    OPERATOR_TOKEN: z.string().min(32).optional(),
    POLICY_BASE64: z.base64(),
    LEDGER_RPC_URL: z.string().url().optional(),
    SETTLEMENT_RPC_URL: z.string().url().optional(),
    SETTLEMENT_RPC_FALLBACK_URLS: z.string().optional(),
  })
  .strict();

const addr = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const uint = z.string().regex(/^\d+$/);
export const signerSecretsSchema = z
  .object({
    PAYER_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    TRANSPORT_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    COORDINATOR_IDENTITY_ADDRESS: addr,
    OWNER_APPROVER_ADDRESS: addr,
    PRINCIPAL_SIGNER_ADDRESS: addr,
    LEDGER_CHAIN_ID: uint,
    REGISTRY_ADDRESS: addr,
    LEDGER_ADDRESS: addr,
    SETTLEMENT_CHAIN_ID: uint,
    SETTLEMENT_TOKEN: addr,
    TOKEN_DECIMALS: uint,
    MAX_PER_PAYMENT_RAW: uint,
    DAILY_BUDGET_RAW: uint,
    MAX_WINDOW_SECONDS: uint,
    LEDGER_RPC_URL: z.url(),
    SETTLEMENT_RPC_URL: z.url(),
    SETTLEMENT_RPC_FALLBACK_URLS: z.string().optional(),
  })
  .strict();

const pk = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
/** Vendor signing process (F7): the registered vendor agents' keys live only here. */
export const vendorSecretsSchema = z
  .object({
    AGENT_KOWLOON_PK: pk,
    AGENT_SHADOW_PK: pk,
    AGENT_BUSAN_PK: pk,
    TRANSPORT_KEY: pk,
    COORDINATOR_IDENTITY_ADDRESS: addr,
    OPERATOR_TOKEN: z.string().min(32),
    LEDGER_CHAIN_ID: uint,
    REGISTRY_ADDRESS: addr,
    LEDGER_RPC_URL: z.url(),
  })
  .strict();

export const ownerApproverSchema = z.object({ OWNER_APPROVER_KEY: z.string().regex(/^0x[0-9a-fA-F]{64}$/) }).strict();
