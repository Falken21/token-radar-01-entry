// main.ts — Token Radar entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot, builds the ranked board with the model in
// lib/model.ts, writes board.json and the dashboard data file, copies the
// dashboard and screenshots into the output directory, and writes
// dossier.json with buildDossier from vendor/makefun-board.ts.
//
// Paths resolve from this file's own location and from the arguments, never
// from the caller's working directory. Output is fully deterministic: the
// same snapshot always produces the same bytes, so the two grading runs
// agree.
//
// Usage (local):
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
//   node main.ts --input <snapshot.json> --output out --no-dossier
//     (--no-dossier is a local convenience for the screenshot pass, before
//     screenshots exist; a grading run never passes it.)
//
// In the grader the snapshot is /input/snapshot.json and output is /output.

import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBoard, loadSnapshot, selfCheck } from "./lib/model.ts";
import { buildDossier } from "./vendor/makefun-board.ts";

const ROOT = dirname(fileURLToPath(import.meta.url));

interface Args {
  input: string;
  output: string;
  noDossier: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    input: "/input/snapshot.json",
    output: process.env.MAKEFUN_OUTPUT_DIR ?? "/output",
    noDossier: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--input" && argv[i + 1]) args.input = argv[++i];
    else if (a === "--output" && argv[i + 1]) args.output = argv[++i];
    else if (a === "--no-dossier") args.noDossier = true;
    else if (a.startsWith("--input=")) args.input = a.slice("--input=".length);
    else if (a.startsWith("--output=")) args.output = a.slice("--output=".length);
    else throw new Error(`unknown argument: ${a}`);
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const inputPath = resolve(args.input);
  const outputDir = resolve(args.output);

  const snapshot = loadSnapshot(inputPath);
  const board = buildBoard(snapshot);
  selfCheck(board, snapshot);

  mkdirSync(outputDir, { recursive: true });

  // board.json — the ranked board, one source of truth for the page.
  const boardJson = JSON.stringify(board, null, 2) + "\n";
  writeFileSync(join(outputDir, "board.json"), boardJson, "utf8");

  // data.js — the same object, as a script the dashboard loads.
  const dataJs = "window.TOKEN_RADAR = " + JSON.stringify(board) + ";\n";
  writeFileSync(join(outputDir, "data.js"), dataJs, "utf8");

  // dashboard/ and screenshots/ — copied verbatim into the output.
  const dashboardSrc = join(ROOT, "dashboard");
  const screenshotsSrc = join(ROOT, "screenshots");
  if (!existsSync(join(dashboardSrc, "index.html"))) {
    throw new Error("dashboard/index.html is missing from the repository");
  }
  cpSync(dashboardSrc, join(outputDir, "dashboard"), { recursive: true });
  if (existsSync(screenshotsSrc)) {
    cpSync(screenshotsSrc, join(outputDir, "screenshots"), { recursive: true });
  }

  // dossier.json — built last, from the final dashboard and screenshots.
  // buildDossier returns the dossier bytes; this program writes them out.
  // Never hand-edit outputs after this point.
  if (!args.noDossier) {
    const dossier = (await buildDossier(outputDir, {
      text_max_bytes: 65536,
    })) as unknown;
    if (dossier instanceof Uint8Array) {
      writeFileSync(join(outputDir, "dossier.json"), dossier);
    } else if (typeof dossier === "string") {
      writeFileSync(join(outputDir, "dossier.json"), dossier, "utf8");
    } else {
      writeFileSync(
        join(outputDir, "dossier.json"),
        JSON.stringify(dossier),
        "utf8",
      );
    }
    if (!existsSync(join(outputDir, "dossier.json"))) {
      throw new Error("buildDossier did not write dossier.json");
    }
  }

  const top = board.rows[0];
  console.log(
    `token-radar: ${board.rows.length} rows, ` +
      `watchlist ${board.stats.watchlist_covered}/${board.stats.watchlist_total}, ` +
      `top ${top.slug} $${top.implied_value_usd.toLocaleString("en-US")}, ` +
      `output ${outputDir}`,
  );
}

main().catch((err: unknown) => {
  console.error(`token-radar: FAILED — ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
