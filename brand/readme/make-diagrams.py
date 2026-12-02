#!/usr/bin/env python3
"""README diagrams for TravelPass (light + dark SVG). Regenerate: python3 brand/readme/make-diagrams.py

Every label states only what docs/proof/live-2026-12-02/README.md and docs/release/evidence/manifest.json record.
Vertical layouts keep text legible when GitHub scales the image to a phone width.
"""
from pathlib import Path
from xml.sax.saxutils import escape

OUT = Path(__file__).resolve().parent
FONT = "Inter, -apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"

THEMES = {
    "light": dict(bg="#FFFFFF", card="#F7F6FB", line="#DCD8E8", ink="#101012", muted="#51515C",
                  primary="#6D3BE0", primarySoft="#EFE8FF", teal="#0B7F73", tealSoft="#DFF6F2",
                  red="#B42318", redSoft="#FDECEA", grey="#6B6B76", greySoft="#EEEEF2"),
    "dark": dict(bg="#0D0D10", card="#17171C", line="#2C2C35", ink="#EDEDF0", muted="#A3A3AD",
                 primary="#B794FF", primarySoft="#2A1F45", teal="#2DD4BF", tealSoft="#11312D",
                 red="#F97066", redSoft="#3A1C1A", grey="#A3A3AD", greySoft="#24242B"),
}


def wrap(text, size, width, bold=False):
    """Greedy wrap with a conservative average glyph width (0.56 em, 0.6 em bold)."""
    per = size * (0.6 if bold else 0.56)
    limit = max(8, int(width / per))
    lines, cur = [], ""
    for word in text.split():
        trial = f"{cur} {word}".strip()
        if len(trial) <= limit:
            cur = trial
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines


def text(x, y, s, size, fill, weight=400, anchor="start", family=FONT):
    return (f'<text x="{x}" y="{y}" font-family="{family}" font-size="{size}" font-weight="{weight}" '
            f'fill="{fill}" text-anchor="{anchor}">{escape(s)}</text>')


def chip(x, y, w, label, sub, fg, bg, dashed=False):
    lines = wrap(sub, 15, w - 24)
    h = 34 + 20 * len(lines)
    dash = ' stroke-dasharray="6 4"' if dashed else ""
    out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{bg}" stroke="{fg}" stroke-width="1.5"{dash}/>',
           text(x + 12, y + 22, label, 13, fg, 700)]
    for i, ln in enumerate(lines):
        out.append(text(x + 12, y + 44 + 20 * i, ln, 15, fg if fg != "" else "#000", 500))
    return "\n".join(out), h


def lifecycle(t):
    c = THEMES[t]
    W = 760
    parts = []
    y = 44
    parts.append(text(32, y, "One agent payment, five accountable steps", 26, c["ink"], 700))
    y += 28
    parts.append(text(32, y, "What runs off-chain, what HSP settles, and what HSK Chain mainnet records", 15, c["muted"]))
    y += 34
    parts.append(text(32, y, "STEP", 12, c["muted"], 700))
    parts.append(text(508, y, "RECORD", 12, c["muted"], 700))
    y += 14
    steps = [
        ("1", "AI proposes", "Procurement agent (Gemini on the mainnet run)",
         "Turns an objective into six bounded request fields. It never sees or names a payee address and cannot sign, pay or approve.",
         [("OFF-CHAIN", "No record; the proposal is only advisory", "grey", False)]),
        ("2", "Institutions authorize", "Sending and receiving institutions",
         "Exchange encrypted Travel Rule data and screen both parties. Each then signs consent to the exact payee, amount, token, chain and nonce.",
         [("HSK MAINNET", "Clearance co-signed by both institutions", "primary", False),
          ("OR REFUSAL", "Stopped before the payer signs (S2 recorded on mainnet)", "red", True)]),
        ("3", "Wallet signs", "Separate payer-signer process",
         "Holds the payer key; the coordinator does not. Signs only when both consents, the on-chain clearance and the owner's approval of that exact payment verify.",
         [("OFF-CHAIN", "One authorization per clearance record", "grey", False)]),
        ("4", "HSP settles", "HashKey HSP Agentic Payment (MCP + Gateway)",
         "Executes the x402 v2, EIP-3009 payment after HSP's two human approvals.",
         [("ETHEREUM SEPOLIA", "Test USDC transfer through HSP QA", "teal", False)]),
        ("5", "TravelPass proves", "Ledger and portable proof bundle",
         "Re-reads the receipt over public RPC. The settlement is recorded only with the receiving institution's countersignature. Anyone can re-check the bundle against public chains.",
         [("HSK MAINNET", "Settlement countersigned by the receiving institution", "primary", False)]),
    ]
    for num, beat, actor, desc, records in steps:
        dl = wrap(desc, 15, 400)
        body_h = 30 + 24 + 22 * len(dl) + 18
        # record column height
        rec_parts, rec_h = [], 0
        ry = y + 14
        for label, sub, tone, dashed in records:
            fg = c[tone]
            bg = c[tone + "Soft"]
            s, h = chip(508, ry, 220, label, sub, fg, bg, dashed)
            rec_parts.append(s)
            ry += h + 10
            rec_h += h + 10
        h = max(body_h + 14, rec_h + 18)
        parts.append(f'<rect x="20" y="{y}" width="{W - 40}" height="{h}" rx="14" fill="{c["card"]}" stroke="{c["line"]}"/>')
        parts.append(f'<circle cx="54" cy="{y + 34}" r="16" fill="{c["primary"]}"/>')
        parts.append(text(54, y + 40, num, 16, c["bg"], 700, "middle"))
        parts.append(text(82, y + 40, beat, 21, c["ink"], 700))
        parts.append(text(82, y + 64, actor, 14, c["primary"], 600))
        for i, ln in enumerate(dl):
            parts.append(text(82, y + 90 + 22 * i, ln, 15, c["muted"]))
        parts.extend(rec_parts)
        y += h
        if num != "5":
            parts.append(f'<path d="M54 {y + 2} L54 {y + 16}" stroke="{c["primary"]}" stroke-width="2"/>'
                         f'<path d="M48 {y + 10} L54 {y + 18} L60 {y + 10}" fill="none" stroke="{c["primary"]}" stroke-width="2"/>')
        y += 20
    y += 6
    for ln in wrap("HSK Chain mainnet (chain 177) records clearance, countersigned settlement and refusals. "
                   "HSP moves test USDC on Ethereum Sepolia, as the organizers' QA setup requires.", 14, W - 64):
        parts.append(text(32, y, ln, 14, c["muted"]))
        y += 20
    y += 12
    H = y
    head = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" '
            f'aria-labelledby="t d"><title id="t">TravelPass payment lifecycle</title>'
            f'<desc id="d">Five steps: AI proposes, institutions authorize, wallet signs, HSP settles, TravelPass proves. '
            f'HSK mainnet records the co-signed clearance or a refusal, and the countersigned settlement; HSP settles test USDC on Ethereum Sepolia.</desc>'
            f'<rect width="{W}" height="{H}" rx="18" fill="{c["bg"]}"/>')
    return head + "\n".join(parts) + "</svg>\n"


def boundaries(t):
    c = THEMES[t]
    W = 760
    p = []
    p.append(text(32, 44, "Who holds which key", 26, c["ink"], 700))
    p.append(text(32, 72, "Trust boundaries in the isolated topology used for the live runs", 15, c["muted"]))

    def box(x, y, w, h, title, lines, tone="line", fill="card", dashed=False, title_fill=None):
        dash = ' stroke-dasharray="7 5"' if dashed else ""
        out = [f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="12" fill="{c[fill]}" stroke="{c[tone]}" stroke-width="1.5"{dash}/>',
               text(x + 14, y + 26, title, 16, title_fill or c["ink"], 700)]
        yy = y + 50
        for ln in lines:
            for sub in wrap(ln, 14, w - 28):
                out.append(text(x + 14, yy, sub, 14, c["muted"]))
                yy += 19
        return "\n".join(out)

    # Seoul side
    p.append(f'<rect x="20" y="96" width="350" height="372" rx="16" fill="none" stroke="{c["line"]}" stroke-dasharray="4 4"/>')
    p.append(text(36, 122, "SEOUL: HANGANG CUSTODY (FICTIONAL)", 12, c["muted"], 700))
    p.append(box(36, 136, 318, 92, "Procurement agent", ["Proposes only. Holds no payment key."]))
    p.append(box(36, 238, 318, 102, "Sending institution node", ["Own institution key. Verifies the principal's mandate, screens, co-signs, consents."], tone="primary"))
    p.append(box(36, 350, 318, 104, "Payer signer (separate process)", ["The only process that loads the payer key. Checks consents, clearance and owner approval."], tone="teal"))
    # HK side
    p.append(f'<rect x="390" y="96" width="350" height="268" rx="16" fill="none" stroke="{c["line"]}" stroke-dasharray="4 4"/>')
    p.append(text(406, 122, "HONG KONG: HARBOURLINE (FICTIONAL)", 12, c["muted"], 700))
    p.append(box(406, 136, 318, 92, "Vendor agent", ["Signs its own offer and order; sets the price."]))
    p.append(box(406, 238, 318, 112, "Receiving institution node", ["Own institution key. Screens the payer, can refuse, consents, countersigns settlement."], tone="primary"))
    # Networks
    p.append(box(406, 378, 318, 90, "HashKey HSP (QA)", ["MCP + Gateway; test USDC on Ethereum Sepolia"], tone="teal", fill="tealSoft", title_fill=c["teal"]))
    p.append(box(20, 488, 720, 86, "HSK Chain mainnet (chain 177)", ["TravelPassRegistry and ComplianceLedger: co-signed clearance, countersigned settlement, refusals"], tone="primary", fill="primarySoft", title_fill=c["primary"]))
    p.append(box(20, 590, 720, 108, "Anyone can re-check it", ["pnpm proof:verify checks the bundle offline and against both chains (31/31 on the mainnet bundle). The keys it checks were all registered by one operator in this prototype."], dashed=True))
    y = 724
    for ln in wrap("Prototype scope: each institution runs as its own process with its own key, but one operator holds every key, including the registry admin, regulator, principal and vendor. "
                   "Institutions, companies and people are fictional.", 14, W - 64):
        p.append(text(32, y, ln, 14, c["muted"]))
        y += 20
    H = y + 14
    head = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" '
            f'aria-labelledby="t d"><title id="t">TravelPass trust boundaries</title>'
            f'<desc id="d">Seoul side: procurement agent, sending institution node with its own key, separate payer signer, the only process that loads the payer key. '
            f'Hong Kong side: vendor agent and receiving institution node with its own key. HSP QA settles on Sepolia; HSK mainnet holds the registry and ledger; '
            f'anyone can verify the proof bundle. One operator holds every key in this prototype.</desc>'
            f'<rect width="{W}" height="{H}" rx="18" fill="{c["bg"]}"/>')
    return head + "\n".join(p) + "</svg>\n"


for theme in THEMES:
    (OUT / f"lifecycle-{theme}.svg").write_text(lifecycle(theme), encoding="utf-8")
    (OUT / f"trust-boundaries-{theme}.svg").write_text(boundaries(theme), encoding="utf-8")
print("wrote", sorted(p.name for p in OUT.glob("*.svg")))
