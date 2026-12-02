# BUIDL / social logo assets (2026-11-24)

Master artwork: `../TravelPass_Logo_Kit/` (owner-supplied vector kit: ticket tile with notches, white check turning into a teal arrow; violet #9F6FFD→#8248F3, teal #2DD4BF, dark #101012). Its SVG/PNG files have an opaque black backing square behind the rounded corners.

Derived here from variant 01 (geometry unchanged):
- `travelpass-buidl-logo-1024.png` / `-512.png` / `.svg` - full-bleed square, no notches. Upload this to the DoraHacks BUIDL logo (the platform applies its own crop).
- `travelpass-ticket-transparent-1024.png` / `.svg` - ticket with transparent corners, for light or dark pages.

No HashKey/HSK/HSP assets are used. Wiring the new violet palette into `brand/palette.json` and `pnpm brand:build` is design Phase B (branch `design/hashkey-native`).
