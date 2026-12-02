// Fixture for the tmux tests of RealHost.promptSecret: prints only a summary of the outcome (never the value).
//   argv[2] timeout ms; argv[3] "leak": afterwards read a normal prompt and report whether stray input answered it.
import { RealHost } from "../../lib/deploy/host";
import { keyProblem, normalizeKey } from "../../lib/deploy/stages-live";

const h = new RealHost("/tmp");
const raw = await h.promptSecret("Gemini API key (input hidden; Enter to skip): ", Number(process.argv[2] ?? 600000));
if (raw === null) console.log("RESULT null");
else {
  const k = normalizeKey(raw);
  const classes = {
    letters: (k.match(/[A-Za-z]/g) ?? []).length,
    digits: (k.match(/[0-9]/g) ?? []).length,
    dots: (k.match(/\./g) ?? []).length,
    brackets: (k.match(/[[\]]/g) ?? []).length,
    controls: (k.match(/[\x00-\x1f\x7f]/g) ?? []).length,
  };
  console.log(`RESULT raw=${raw.length} len=${k.length} problem=${keyProblem(k) ?? "none"} ${JSON.stringify(classes)}`);
}
if (process.argv[3] === "leak") {
  const next = await h.waitLine(1500, "next prompt> ");
  console.log(`LEAK ${next === null ? "none" : `answered-with-length-${next.length}`}`);
}
