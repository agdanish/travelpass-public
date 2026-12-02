/** Money is never a float: USD is held as bigint micro-dollars ("usd6"), tokens as raw bigint units. */
export const USD_DECIMALS = 6;
const USD_SCALE = 10n ** 6n;

export function parseUsd(value: string): bigint {
  const s = value.trim();
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(s);
  if (!m) throw new Error(`Invalid USD amount "${value}" (expected a non-negative decimal with ≤ 6 decimals)`);
  const whole = BigInt(m[1] ?? "0");
  const frac = BigInt((m[2] ?? "").padEnd(6, "0"));
  return whole * USD_SCALE + frac;
}

export function formatUsd(usd6: bigint, minDecimals = 2): string {
  const neg = usd6 < 0n;
  const v = neg ? -usd6 : usd6;
  const whole = v / USD_SCALE;
  let frac = (v % USD_SCALE).toString().padStart(6, "0").replace(/0+$/, "");
  if (frac.length < minDecimals) frac = frac.padEnd(minDecimals, "0");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export function formatUnitsExact(raw: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = raw / scale;
  const frac = decimals > 0 ? (raw % scale).toString().padStart(decimals, "0") : "";
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function formatTokenRaw(raw: bigint | string, decimals: number, symbol?: string): string {
  const s = formatUnitsExact(BigInt(raw), decimals);
  return symbol ? `${s} ${symbol}` : s;
}

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;

/**
 * VBS-4 band (SDD §6.7): base = orderUsd × 10^decimals;
 * floor(base × (1 − s)) ≤ token_total_raw ≤ ceil(base × (1 + s)) + feeCeilingRaw.
 */
export function tokenRawBounds(input: {
  orderUsd6: bigint;
  decimals: number;
  slippageBps: number;
  feeCeilingRaw: bigint;
}): { min: bigint; max: bigint; base: bigint } {
  const bps = BigInt(input.slippageBps);
  const num = input.orderUsd6 * 10n ** BigInt(input.decimals);
  const den = USD_SCALE * 10_000n;
  const min = (num * (10_000n - bps)) / den;
  const max = ceilDiv(num * (10_000n + bps), den) + input.feeCeilingRaw;
  return { min, max, base: ceilDiv(num, USD_SCALE) };
}

export function usdToTokenRaw(usd6: bigint, decimals: number): bigint {
  return ceilDiv(usd6 * 10n ** BigInt(decimals), USD_SCALE);
}

/** Indicative KRW only (never a settlement amount). `rate` = KRW per USD as a decimal string. */
export function krwIndicative(usd6: bigint, rate: string | undefined): string | undefined {
  if (!rate || !/^\d+(\.\d+)?$/.test(rate)) return undefined;
  const [w = "0", f = ""] = rate.split(".");
  const rateScaled = BigInt(w) * 10n ** BigInt(f.length) + BigInt(f || "0");
  const won = (usd6 * rateScaled + (USD_SCALE * 10n ** BigInt(f.length)) / 2n) / (USD_SCALE * 10n ** BigInt(f.length));
  return `≈ ₩${won.toLocaleString("en-US")}`;
}
