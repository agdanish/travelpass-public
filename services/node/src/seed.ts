import { mockUsdcAbi, publicClientFor, RegistryClient, TokenReader, walletFor, write } from "@travelpass/chain";
import { type Deployment, EVM_ROLES, type EvmRole, type KeySet } from "@travelpass/config";
import { x25519PublicKey } from "@travelpass/core";
import { type Address, createTestClient, http, parseEther } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";
import { AGENTS, agentUrl, DENY_REASON_SHADOW, INSTITUTIONS, institutionUrl, PRINCIPALS, principalRef } from "./world";

/**
 * Idempotent seeding of the demo world (SDD §5.6): institutions with signer + X25519 encryption key,
 * the regulator key, all agents, Shadow on the deny list; on anvil also gas + MockUSDC for the payer.
 */
export async function seedWorld(o: {
  chainId: number;
  rpcUrl?: string;
  keys: KeySet;
  deployment: Deployment;
  baseUrl: string;
  log?: (s: string) => void;
}): Promise<string[]> {
  const log = o.log ?? (() => {});
  const txs: string[] = [];
  const pub = publicClientFor(o.chainId, o.rpcUrl);
  const wallet = (role: EvmRole) => walletFor(o.chainId, o.keys.evm[role], o.rpcUrl);
  const addr = (role: EvmRole) => privateKeyToAccount(o.keys.evm[role]).address;
  const registry = new RegistryClient(pub, o.deployment.registry as Address);

  if (o.chainId === 31337) {
    const test = createTestClient({
      mode: "anvil",
      chain: foundry,
      transport: http(o.rpcUrl ?? "http://127.0.0.1:8545"),
    });
    for (const role of Object.keys(EVM_ROLES) as EvmRole[]) {
      const bal = await pub.getBalance({ address: addr(role) });
      if (bal < parseEther("10")) await test.setBalance({ address: addr(role), value: parseEther("100") });
    }
    log("anvil: funded role addresses with test ETH");
  }

  const deployer = wallet("deployer");
  for (const inst of Object.values(INSTITUTIONS)) {
    const encryptionKey = x25519PublicKey(o.keys.x25519[inst.kid]);
    const endpoint = institutionUrl(o.baseUrl, inst.id);
    const existing = await registry.getInstitution(inst.id);
    if (!existing) {
      const tx = await registry.registerInstitution(deployer, {
        id: inst.id,
        name: inst.name,
        jurisdiction: inst.jurisdiction,
        admin: addr(inst.keyRole),
        signer: addr(inst.keyRole),
        encryptionKey,
        endpoint,
      });
      txs.push(tx.hash);
      log(`registered ${inst.id} (${tx.hash})`);
    } else if (existing.encryptionKey !== encryptionKey || existing.endpoint !== endpoint) {
      const tx = await registry.updateInstitution(
        wallet(inst.keyRole),
        inst.id,
        addr(inst.keyRole),
        encryptionKey,
        endpoint,
      );
      txs.push(tx.hash);
      log(`updated ${inst.id} (${tx.hash})`);
    }
  }
  const regKey = x25519PublicKey(o.keys.x25519.REGULATOR);
  if ((await registry.regulatorEncryptionKey()) !== regKey) {
    const tx = await registry.setRegulatorEncryptionKey(wallet("regulator"), regKey);
    txs.push(tx.hash);
    log(`regulator encryption key set (${tx.hash})`);
  }
  for (const a of Object.values(AGENTS)) {
    const current = await registry.getAgent(addr(a.keyRole));
    if (current.status === "None") {
      const tx = await registry.registerAgent(
        wallet(INSTITUTIONS[a.institutionId].keyRole),
        addr(a.keyRole),
        a.institutionId,
        principalRef(PRINCIPALS[a.principalId]),
        agentUrl(o.baseUrl, a.id),
      );
      txs.push(tx.hash);
      log(`registered agent ${a.id} (${tx.hash})`);
    }
  }
  const shadow = addr(AGENTS.shadow.keyRole);
  if ((await registry.getAgent(shadow)).denyReason !== DENY_REASON_SHADOW) {
    const tx = await registry.setDenied(wallet("regulator"), shadow, DENY_REASON_SHADOW);
    txs.push(tx.hash);
    log(`regulator deny-listed the Shadow agent wallet (${tx.hash})`);
  }
  if (o.chainId === 31337 && o.deployment.mockUsdc) {
    const token = o.deployment.mockUsdc as Address;
    const payer = addr("agentProcurement");
    if ((await new TokenReader(pub, token).balanceOf(payer)) < 50_000_000n) {
      const tx = await write(pub, deployer, {
        address: token,
        abi: mockUsdcAbi,
        functionName: "mint",
        args: [payer, 100_000_000n],
      });
      txs.push(tx.hash);
      log("anvil: minted 100 MockUSDC to the procurement agent");
    }
  }
  return txs;
}
