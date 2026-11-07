#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { CONFIG_FILE, DEFAULT_CONFIG, loadConfig } from "./config.js";
import {
  analyzeSource,
  assertCompatible,
  defaultTarget,
  defaultTestPath,
  findProjectRoot,
  targetFromTestPath,
} from "./detect.js";
import { OllamaClient } from "./ollama.js";
import { generateTest, repairLoop, type RepairEvent } from "./pilot.js";
import { renderCommand, ShellTestRunner } from "./runner.js";
import type { SourceInfo, TestPilotConfig, TestTarget } from "./types.js";

const VERSION = "0.1.0";

const HELP = `TestPilot ${VERSION} — génère et répare des tests avec un modèle local (Ollama)

Usage :
  testpilot init                         Crée testpilot.config.json dans le dossier courant
  testpilot doctor                       Vérifie Ollama, le modèle et les commandes de test
  testpilot generate <source>            Génère le test d'un composant/service Angular ou d'une classe Spring
  testpilot run <test>                   Lance un fichier de test avec la commande configurée
  testpilot fix <test> --source <src>    Relance le test et le fait réparer par le modèle jusqu'au vert
  testpilot pilot <source>               generate + fix en une seule commande

Options :
  -t, --target <jasmine|cypress|junit>   Framework cible (défaut : jasmine pour Angular, junit pour Java)
  -o, --out <chemin>                     Emplacement du fichier de test
  -m, --model <nom>                      Modèle Ollama (défaut : ${DEFAULT_CONFIG.model})
  -s, --source <chemin>                  Fichier source (pour fix)
  -a, --attempts <n>                     Nombre maximal de réparations (défaut : ${DEFAULT_CONFIG.maxRepairAttempts})
  -c, --context <f1,f2>                  Fichiers à joindre au prompt (DTO, template, modèle…)
  -f, --force                            Écrase un test existant
      --dry-run                          Affiche le test généré sans l'écrire
  -q, --quiet                            N'affiche pas la sortie des tests en direct
  -h, --help                             Affiche cette aide
  -v, --version                          Affiche la version
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      target: { type: "string", short: "t" },
      out: { type: "string", short: "o" },
      model: { type: "string", short: "m" },
      source: { type: "string", short: "s" },
      attempts: { type: "string", short: "a" },
      context: { type: "string", short: "c" },
      force: { type: "boolean", short: "f", default: false },
      "dry-run": { type: "boolean", default: false },
      quiet: { type: "boolean", short: "q", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });

  if (values.version) {
    console.log(VERSION);
    return 0;
  }
  const [command, arg] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return command ? 0 : 1;
  }

  const target = values.target ? parseTarget(values.target) : undefined;
  const attempts = values.attempts ? parsePositiveInt(values.attempts, "--attempts") : undefined;

  switch (command) {
    case "init":
      return cmdInit();
    case "doctor":
      return cmdDoctor(values.model);
    case "generate":
    case "pilot": {
      const sourcePath = requireArg(arg, `testpilot ${command} <source>`);
      const ctx = prepare(sourcePath, target, values.out, values.model, attempts);
      console.log(`→ ${ctx.info.className} (${ctx.info.kind}) → test ${ctx.target} avec ${ctx.config.model}`);
      const extra = gatherContext(ctx.info, values.context);
      const gen = await generateTest({
        info: ctx.info,
        target: ctx.target,
        testPath: ctx.testPath,
        model: ctx.model,
        force: values.force,
        dryRun: values["dry-run"],
        extraContext: extra,
      });
      if (!gen.written) {
        console.log(gen.code);
        return 0;
      }
      console.log(`✓ Test écrit : ${gen.testPath}`);
      if (command === "generate") return 0;
      return runRepair(ctx, values.quiet);
    }
    case "run": {
      const testPath = resolve(requireArg(arg, "testpilot run <test>"));
      const t = target ?? targetFromTestPath(testPath);
      const root = findProjectRoot(testPath);
      const config = loadConfig(root);
      const runner = new ShellTestRunner(root, config.commands, config.runTimeoutMs, values.quiet ? undefined : write);
      console.log(`$ ${renderCommand(config.commands[t], root, testPath)}`);
      const result = await runner.run(testPath, t);
      console.log(result.passed ? "\n✓ Tests au vert" : `\n✗ Échec (code ${result.exitCode ?? "?"})`);
      return result.passed ? 0 : 1;
    }
    case "fix": {
      const testPath = resolve(requireArg(arg, "testpilot fix <test> --source <source>"));
      if (!values.source) throw new Error("`fix` a besoin du fichier source : --source <chemin>.");
      if (!existsSync(testPath)) throw new Error(`Test introuvable : ${testPath}`);
      const ctx = prepare(values.source, target ?? targetFromTestPath(testPath), testPath, values.model, attempts);
      return runRepair(ctx, values.quiet);
    }
    default:
      console.error(`Commande inconnue : ${command}\n`);
      console.log(HELP);
      return 1;
  }
}

interface Context {
  info: SourceInfo;
  target: TestTarget;
  testPath: string;
  root: string;
  config: TestPilotConfig;
  model: OllamaClient;
}

function prepare(
  sourcePath: string,
  target: TestTarget | undefined,
  out: string | undefined,
  modelName: string | undefined,
  attempts: number | undefined,
): Context {
  const abs = resolve(sourcePath);
  if (!existsSync(abs)) throw new Error(`Fichier source introuvable : ${abs}`);
  const info = analyzeSource(abs, readFileSync(abs, "utf8"));
  const t = target ?? defaultTarget(info.kind);
  assertCompatible(info, t);
  const root = findProjectRoot(abs);
  const config = loadConfig(root, { model: modelName, maxRepairAttempts: attempts });
  const testPath = out ? resolve(out) : defaultTestPath(info, t, root);
  const model = new OllamaClient({
    baseUrl: config.ollamaUrl,
    model: config.model,
    temperature: config.temperature,
    timeoutMs: config.requestTimeoutMs,
  });
  return { info, target: t, testPath, root, config, model };
}

async function runRepair(ctx: Context, quiet: boolean): Promise<number> {
  const runner = new ShellTestRunner(ctx.root, ctx.config.commands, ctx.config.runTimeoutMs, quiet ? undefined : write);
  const result = await repairLoop({
    info: ctx.info,
    target: ctx.target,
    testPath: ctx.testPath,
    model: ctx.model,
    runner,
    maxAttempts: ctx.config.maxRepairAttempts,
    historyDir: join(ctx.root, ".testpilot", "history"),
    onEvent: (e) => logEvent(e, ctx),
  });
  if (result.passed) {
    console.log(`\n✓ Tests au vert après ${result.repairs} réparation(s) : ${ctx.testPath}`);
    return 0;
  }
  console.log(
    `\n✗ Toujours en échec après ${result.repairs} réparation(s). Dernière version : ${ctx.testPath}` +
      (result.history.length ? `\n  Versions précédentes dans ${dirname(result.history[0])}` : ""),
  );
  return 1;
}

function logEvent(e: RepairEvent, ctx: Context): void {
  switch (e.type) {
    case "run":
      console.log(`\n▶ Exécution${e.attempt ? ` (après réparation ${e.attempt})` : ""} : ${renderCommand(ctx.config.commands[ctx.target], ctx.root, ctx.testPath)}`);
      break;
    case "result":
      console.log(e.result.passed ? "  ✓ au vert" : `  ✗ échec${e.result.timedOut ? " (délai dépassé)" : ""}`);
      break;
    case "repair":
      console.log(`🔧 Réparation ${e.attempt}/${ctx.config.maxRepairAttempts} demandée à ${ctx.config.model}…`);
      break;
    case "saved":
      break;
  }
}

/** Joint au prompt le template HTML d'un composant et les fichiers passés via --context. */
function gatherContext(info: SourceInfo, contextArg?: string): string {
  const files: string[] = [];
  const templateUrl = info.content.match(/templateUrl\s*:\s*['"`]([^'"`]+)['"`]/)?.[1];
  if (templateUrl) files.push(resolve(dirname(info.path), templateUrl));
  if (contextArg) files.push(...contextArg.split(",").map((f) => resolve(f.trim())).filter(Boolean));

  return files
    .filter((f) => existsSync(f))
    .map((f) => `Fichier ${f.split(/[\\/]/).pop()} :\n\`\`\`\n${readFileSync(f, "utf8").trimEnd()}\n\`\`\``)
    .join("\n\n");
}

function cmdInit(): number {
  const path = join(process.cwd(), CONFIG_FILE);
  if (existsSync(path)) {
    console.log(`${CONFIG_FILE} existe déjà.`);
    return 0;
  }
  writeFileSync(path, JSON.stringify(loadConfig(process.cwd(), {}, {}), null, 2) + "\n");
  console.log(`✓ ${CONFIG_FILE} créé. Ajuste le modèle et les commandes de test si besoin.`);
  return 0;
}

async function cmdDoctor(modelName?: string): Promise<number> {
  const root = process.cwd();
  const config = loadConfig(root, { model: modelName });
  const client = new OllamaClient({ baseUrl: config.ollamaUrl, model: config.model, timeoutMs: 5000 });
  let ok = true;
  console.log(`Configuration : ${existsSync(join(root, CONFIG_FILE)) ? CONFIG_FILE : "valeurs par défaut"}`);
  try {
    const models = await client.listModels();
    console.log(`✓ Ollama joignable sur ${config.ollamaUrl} (${models.length} modèle(s))`);
    if (await client.hasModel()) {
      console.log(`✓ Modèle ${config.model} installé`);
    } else {
      ok = false;
      console.log(`✗ Modèle ${config.model} absent → ollama pull ${config.model}`);
    }
  } catch (err) {
    ok = false;
    console.log(`✗ ${(err as Error).message}`);
  }
  console.log("Commandes de test :");
  for (const [t, cmd] of Object.entries(config.commands)) console.log(`  ${t.padEnd(8)} ${cmd}`);
  return ok ? 0 : 1;
}

function parseTarget(v: string): TestTarget {
  if (v === "jasmine" || v === "cypress" || v === "junit") return v;
  throw new Error(`Cible inconnue : ${v} (attendu : jasmine, cypress ou junit).`);
}

function parsePositiveInt(v: string, name: string): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} attend un entier positif.`);
  return n;
}

function requireArg(v: string | undefined, usage: string): string {
  if (!v) throw new Error(`Argument manquant. Usage : ${usage}`);
  return v;
}

function write(chunk: string): void {
  process.stdout.write(chunk);
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  },
);
