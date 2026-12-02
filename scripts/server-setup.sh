#!/usr/bin/env bash
# TravelPass - one-time setup of the team's fixed-IP server (Ubuntu 24.04, e.g. Oracle Cloud Always Free).
# Run from the cloned repo:   bash scripts/server-setup.sh [--with-anvil]
# Idempotent. Never prints private keys. Never funds wallets (humans do that).
set -euo pipefail
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
cd "$(dirname "$0")/.."
REPO="$(pwd)"
say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

say "System packages"
sudo apt-get update -y -qq
sudo apt-get install -y -qq git curl ca-certificates jq >/dev/null

if [ "$(free -m | awk '/^Mem:/{print $2}')" -lt 2000 ] && ! swapon --show | grep -q /swapfile; then
  say "Adding 3 GB swap (small instance)"
  sudo fallocate -l 3G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  say "Node.js 22 (NodeSource)"
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - >/dev/null
  sudo apt-get install -y -qq nodejs >/dev/null
fi
sudo corepack enable >/dev/null 2>&1 || sudo npm i -g corepack >/dev/null
corepack prepare pnpm@10.28.0 --activate >/dev/null
echo "node $(node -v) · pnpm $(pnpm -v)"

if [ "${1:-}" = "--with-anvil" ] && ! command -v anvil >/dev/null && [ ! -x "$HOME/.foundry/bin/anvil" ]; then
  say "Foundry (anvil for the hosted sandbox)"
  curl -fsSL https://foundry.paradigm.xyz | bash >/dev/null
  "$HOME/.foundry/bin/foundryup" -i 1.5.1 >/dev/null || "$HOME/.foundry/bin/foundryup" >/dev/null
fi

say "Dependencies"
pnpm install --frozen-lockfile

say "Keys (.env.local, mode 600 - addresses only below)"
pnpm -s keys:generate
# Team name and live defaults - only filled when empty.
set_if_empty() {
  local cur
  cur="$(node -e 'const v=require("node:util").parseEnv(require("node:fs").readFileSync(".env.local","utf8"))[process.argv[1]]||"";process.stdout.write(v)' "$1")"
  [ -n "$cur" ] || sed -i "s|^$1=.*|$1=$2|" .env.local
}
set_if_empty HSP_MERCHANT_NAME TravelPass
set_if_empty SETTLEMENT_CHAIN_ID 11155111
chmod 600 .env.local

say "Checks"
if [ "$(free -m | awk '/^Mem:/{print $2}')" -lt 2000 ]; then
  # 1 GB Always-Free micro VM: the full type-check needs more memory than the VM has and
  # CI already runs it on every push, so here we only prove the install works.
  NODE_OPTIONS=--max-old-space-size=1536 pnpm -s test >/dev/null && echo "unit tests: green (type-check runs in CI)"
else
  pnpm -s typecheck && pnpm -s test >/dev/null && echo "unit tests: green"
fi

IP="$(curl -fsS https://api.ipify.org || echo unknown)"
say "Done"
cat <<EOF
Public egress IP of this server:  $IP
  → send it to HSP Operations for allowlisting (with merchant_name "TravelPass").

When HSP confirms the allowlisting:
  cd $REPO && pnpm server:update && pnpm hsp:discover && pnpm proof:push   # never signs or submits
  (human) fund the procurement agent above with Sepolia USDC at https://faucet.circle.com
  cd $REPO && pnpm server:update && pnpm hsp:smoke && pnpm proof:push      # you type "yes" before signing and before submitting

Open the web app from your PC through an SSH tunnel (no open ports needed):
  ssh -i <your-oracle-key> -L 4000:localhost:4000 ubuntu@$IP   then browse http://localhost:4000
EOF
