import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { extractCode, looksLikeTest } from "./extract.js";
import { buildGenerationPrompt, buildRepairPrompt, SYSTEM_PROMPT } from "./prompts.js";
import type { LanguageModel, RunResult, SourceInfo, TestRunner, TestTarget } from "./types.js";

export interface GenerateOptions {
  info: SourceInfo;
  target: TestTarget;
  testPath: string;
  model: LanguageModel;
  /** Écrase un test existant. */
  force?: boolean;
  /** N'écrit rien, renvoie seulement le code. */
  dryRun?: boolean;
  /** Contenu de fichiers liés (template HTML, DTO…) ajouté au prompt. */
  extraContext?: string;
}

export interface GenerateResult {
  code: string;
  written: boolean;
  testPath: string;
}

/** Génère un fichier de test à partir d'un fichier source. */
export async function generateTest(opts: GenerateOptions): Promise<GenerateResult> {
  if (!opts.dryRun && !opts.force && existsSync(opts.testPath)) {
    throw new Error(`${opts.testPath} existe déjà. Utilise --force pour l'écraser ou \`testpilot fix\` pour le réparer.`);
  }
  const prompt = buildGenerationPrompt(opts.info, opts.target, opts.extraContext);
  const response = await opts.model.generate(prompt, SYSTEM_PROMPT);
  const code = extractCode(response, opts.info.language);
  if (!looksLikeTest(code, opts.info.language)) {
    throw new Error("Le modèle n'a pas renvoyé un fichier de test reconnaissable. Réessaie ou change de modèle.");
  }
  if (!opts.dryRun) {
    mkdirSync(dirname(opts.testPath), { recursive: true });
    writeFileSync(opts.testPath, code);
  }
  return { code, written: !opts.dryRun, testPath: opts.testPath };
}

export interface RepairOptions {
  info: SourceInfo;
  target: TestTarget;
  testPath: string;
  model: LanguageModel;
  runner: TestRunner;
  maxAttempts: number;
  /** Dossier où conserver chaque version du test (`.testpilot/history`). */
  historyDir?: string;
  /** Rappel appelé à chaque étape, pour l'affichage. */
  onEvent?: (event: RepairEvent) => void;
}

export type RepairEvent =
  | { type: "run"; attempt: number }
  | { type: "result"; attempt: number; result: RunResult }
  | { type: "repair"; attempt: number }
  | { type: "saved"; attempt: number; path: string };

export interface RepairResult {
  passed: boolean;
  /** Nombre de réparations effectuées par le modèle. */
  repairs: number;
  lastRun: RunResult;
  history: string[];
}

/**
 * Boucle « exécuter → réparer → réexécuter ».
 *
 * 1. Lance le test.
 * 2. S'il échoue, envoie au modèle le source, le test et la sortie d'erreur.
 * 3. Remplace le test par la version corrigée (l'ancienne est archivée).
 * 4. Recommence jusqu'au vert ou jusqu'à `maxAttempts` réparations.
 *
 * Seul le fichier de test est modifié : le code source n'est jamais touché.
 */
export async function repairLoop(opts: RepairOptions): Promise<RepairResult> {
  const history: string[] = [];
  let repairs = 0;

  for (let attempt = 0; ; attempt++) {
    opts.onEvent?.({ type: "run", attempt });
    const result = await opts.runner.run(opts.testPath, opts.target);
    opts.onEvent?.({ type: "result", attempt, result });

    if (result.passed || repairs >= opts.maxAttempts) {
      return { passed: result.passed, repairs, lastRun: result, history };
    }

    const current = readFileSync(opts.testPath, "utf8");
    if (opts.historyDir) {
      const saved = archive(opts.historyDir, opts.testPath, attempt, current);
      history.push(saved);
      opts.onEvent?.({ type: "saved", attempt, path: saved });
    }

    repairs++;
    opts.onEvent?.({ type: "repair", attempt: repairs });
    const prompt = buildRepairPrompt(opts.info, opts.target, current, result.output, repairs);
    const response = await opts.model.generate(prompt, SYSTEM_PROMPT);
    const fixed = extractCode(response, opts.info.language);
    if (!looksLikeTest(fixed, opts.info.language)) {
      throw new Error("Le modèle a renvoyé une réparation inexploitable ; le test précédent est conservé.");
    }
    writeFileSync(opts.testPath, fixed);
  }
}

function archive(historyDir: string, testPath: string, attempt: number, content: string): string {
  mkdirSync(historyDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = join(historyDir, `${stamp}_v${attempt}_${basename(testPath)}`);
  writeFileSync(target, content);
  return target;
}
