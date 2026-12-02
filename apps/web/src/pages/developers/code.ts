/**
 * Code samples for the Developers page. Every sample is taken from this repository: the README quickstart, `buildAgentCard` in
 * packages/a2a and the demo agent in services/node (Kowloon Data Labs, fictional), `HSP_TOOLS` and `HspClient` in packages/hsp,
 * `AUTHORITY_DOMAIN`, `AUTHORITY_TYPES`, `signAuthority` and `checkAuthority` in packages/core, and the demo mandate in
 * services/node/src/runtime.ts. Values that differ per deployment (addresses, hashes, signatures) are shown as <placeholders>:
 * nothing here is an invented address, chain id or field name.
 */

export const QUICKSTART = `pnpm install
pnpm demo            # anvil + deploy + seed + node + web on http://localhost:4000
pnpm scenario S1     # or S2 S3 S4 S5 S5b S6, headless timeline`;

export const CHECKS = `pnpm lint && pnpm typecheck && pnpm test   # unit tests
pnpm contracts:test                          # Foundry
pnpm test:int                                # parity and every scenario on anvil
pnpm test:e2e                                # Playwright`;

export const LIVE = `bash scripts/server-setup.sh   # once, on the allowlisted server
pnpm hsp:discover              # tool schemas, chain config and a 0.01 USD order; never signs
pnpm hsp:smoke                 # 0.01 USD end to end; a human types "yes" twice`;

export const CARD_FETCH = `curl http://localhost:4000/a2a/agents/kowloon/.well-known/agent-card.json`;

export const CARD_CODE = `import { A2AClient } from "@travelpass/a2a";

const a2a = new A2AClient();
const card = await a2a.card("http://localhost:4000/a2a/agents/kowloon");
console.log(card.name, card.capabilities?.extensions?.map((e) => e.uri));`;

export const CARD_JSON = `{
  "name": "Kowloon Data Labs agent (fictional)",
  "description": "Kowloon Data Labs Ltd. (fictional) - sells data products; customer of Harbourline Securities (fictional)",
  "supportedInterfaces": [
    {
      "url": "http://localhost:4000/a2a/agents/kowloon",
      "protocolBinding": "JSONRPC",
      "tenant": "",
      "protocolVersion": "1.0"
    }
  ],
  "provider": {
    "organization": "TravelPass demo (fictional entities)",
    "url": "http://localhost:4000/a2a/agents/kowloon"
  },
  "version": "1.0.0",
  "capabilities": {
    "streaming": false,
    "pushNotifications": false,
    "extensions": [
      {
        "uri": "https://github.com/agdanish/travelpass-public/blob/main/docs/spec/a2a-travelpass-v1.md",
        "description": "TravelPass: Know-Your-Agent mandate inside the Travel Rule exchange; HSK registry + ledger",
        "required": true,
        "params": {
          "institutionId": "HARBOUR-HK",
          "agentAddress": "<the agent's address>",
          "registry": { "chainId": 31337, "address": "<TravelPassRegistry address>" },
          "travelRuleThresholdUsd": "0",
          "kya": true
        }
      },
      {
        "uri": "https://github.com/google-a2a/a2a-x402/v0.1",
        "description": "x402 v2 via HashKey HSP (payment data produced by HSP, never by the agent)",
        "required": true
      }
    ]
  },
  "securitySchemes": {},
  "securityRequirements": [],
  "defaultInputModes": ["application/json"],
  "defaultOutputModes": ["application/json"],
  "skills": [
    {
      "id": "ev-battery-q4-2026",
      "name": "Asia EV battery supply-chain dataset (Q4 2026)",
      "description": "Fictional sample dataset for the TravelPass demo - 0.50 USD",
      "tags": ["dataset", "HK"],
      "examples": [],
      "inputModes": ["application/json"],
      "outputModes": ["application/json"],
      "securityRequirements": []
    }
  ],
  "signatures": []
}`;

export const HSP_CLIENT = `// packages/hsp/src/types.ts (the adapter's surface; "mock" and "mcp" implement it)
export interface HspClient {
  readonly mode: "mock" | "mcp";
  health(): Promise<{ ok: boolean; detail?: string }>;
  listTools(): Promise<{ name: string; inputSchema: unknown }[]>;
  getChainConfig(): Promise<ChainConfig>;
  createOrder(i: { merchantName: string; payTo: Address; cart: CartInput }): Promise<CreatedOrder>;
  getOrder(flowId: string): Promise<HspOrder>;
  estimateFee(i: { flowId: string; network?: string }): Promise<unknown>;
  preparePayment(i: { flowId: string; payer: Address; protocol: "eip3009" | "permit2" }): Promise<PreparedPayment>;
  finalizePayment(i: {
    signature: Hex;
    paymentPayload: unknown;
    paymentMandateContents: unknown;
    cartHash: string;
  }): Promise<{ paymentMandateJson: unknown; raw: unknown }>;
  submitPayment(i: { paymentMandateJson: unknown }): Promise<{ status: string; raw: unknown }>;
  queryPayment(i: {
    flowId?: string;
    paymentRequestId?: string;
    expectedMerchantName: string;
  }): Promise<HspPaymentStatus>;
}`;

export const MANDATE_TYPES = `// packages/core/src/authority.ts
export const AUTHORITY_DOMAIN = { name: "TravelPass AgentAuthority", version: "1" } as const;

export const AUTHORITY_TYPES = {
  Asset: [
    { name: "chainId", type: "uint256" },
    { name: "token", type: "address" },
  ],
  AgentAuthority: [
    { name: "v", type: "uint8" },
    { name: "mandateId", type: "string" },
    { name: "principalRef", type: "bytes32" },
    { name: "principalSigner", type: "address" },
    { name: "agent", type: "address" },
    { name: "purposes", type: "string[]" },
    { name: "maxPerPaymentUsd", type: "string" },
    { name: "dailyBudgetUsd", type: "string" },
    { name: "assets", type: "Asset[]" },
    { name: "allowedJurisdictions", type: "string[]" },
    { name: "humanPresence", type: "string" },
    { name: "validFrom", type: "string" },
    { name: "expiresAt", type: "string" },
  ],
} as const;`;

export const MANDATE_JSON = `{
  "authority": {
    "v": 1,
    "mandateId": "MIRAE-PROC-2026-11",
    "principalRef": "<bytes32: hash of the customer reference>",
    "principalSigner": "<the principal's signing address>",
    "agent": "<the procurement agent's address>",
    "purposes": ["dataset", "data-feed"],
    "maxPerPaymentUsd": "1.00",
    "dailyBudgetUsd": "25.00",
    "assets": [{ "chainId": 31337, "token": "<settlement token address>" }],
    "allowedJurisdictions": ["KR", "HK"],
    "humanPresence": "required",
    "validFrom": "2026-11-20T00:00:00.000Z",
    "expiresAt": "2026-12-31T23:59:59.000Z"
  },
  "signature": "<EIP-712 signature by the principal>"
}`;

export const MANDATE_USE = `import { checkAuthority, signAuthority } from "@travelpass/core";

// Only the principal's account can sign: signAuthority throws for any other signer.
const signed = await signAuthority(principalAccount, authority);

const check = await checkAuthority(signed, {
  originatorAgent,                         // the agent's address
  purpose: "dataset",
  amountUsd6: 500000n,                     // 0.50 USD, in millionths
  asset: { chainId: 31337, token },        // the settlement token
  counterpartyJurisdictions: ["HK"],
  now: new Date(),
});
// check.ok === false carries code "AUTHORITY_INVALID" or "MANDATE_EXCEEDED" and a detail`;
