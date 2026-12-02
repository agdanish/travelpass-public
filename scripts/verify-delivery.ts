import { readFileSync } from "node:fs";
import { verifyDelivery } from "../services/node/src/delivery";

// The second file must come from a separately retained order; a bundle's own claim is not a trust anchor.
const [artifactPath, commitmentPath] = process.argv.slice(2);
if (!artifactPath || !commitmentPath || process.argv.length !== 4) {
  process.stderr.write(
    "Usage: pnpm exec tsx scripts/verify-delivery.ts <artifact.json> <retained-order-commitment.json>\n",
  );
  process.exitCode = 2;
} else {
  try {
    const artifact: unknown = JSON.parse(readFileSync(artifactPath, "utf8"));
    const commitment = JSON.parse(readFileSync(commitmentPath, "utf8"));
    const result = verifyDelivery(artifact, commitment);
    process.stdout.write(
      `${JSON.stringify({ ...result, limitation: "Integrity only; commitment provenance, settlement, vendor identity and delivery atomicity are not verified." }, null, 2)}\n`,
    );
  } catch {
    process.stderr.write(
      "Delivery verification failed: invalid input or artifact does not match the retained commitment.\n",
    );
    process.exitCode = 1;
  }
}
