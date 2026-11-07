import { spawn } from "node:child_process";
import { basename } from "node:path";
import { toPosixRelative } from "./detect.js";
import type { RunResult, TestRunner, TestTarget } from "./types.js";

/** Remplace `{test}` et `{testClass}` dans un modèle de commande. */
export function renderCommand(template: string, projectRoot: string, testPath: string): string {
  const rel = toPosixRelative(projectRoot, testPath);
  const testClass = basename(testPath).replace(/\.java$/, "");
  return template.replaceAll("{test}", shellQuote(rel)).replaceAll("{testClass}", shellQuote(testClass));
}

/**
 * Exécute les commandes de test configurées dans un shell, depuis la racine du projet,
 * et capture stdout + stderr. Un code de sortie 0 signifie « tests au vert ».
 */
export class ShellTestRunner implements TestRunner {
  constructor(
    private readonly projectRoot: string,
    private readonly commands: Record<TestTarget, string>,
    private readonly timeoutMs: number,
    private readonly onOutput?: (chunk: string) => void,
  ) {}

  run(testPath: string, target: TestTarget): Promise<RunResult> {
    const command = renderCommand(this.commands[target], this.projectRoot, testPath);
    return new Promise((resolvePromise) => {
      const child = spawn(command, {
        cwd: this.projectRoot,
        shell: true,
        env: { ...process.env, CI: "true", FORCE_COLOR: "0" },
      });
      let output = "";
      let timedOut = false;
      const collect = (buf: Buffer) => {
        const text = buf.toString();
        output += text;
        this.onOutput?.(text);
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGTERM");
      }, this.timeoutMs);

      child.on("error", (err) => {
        clearTimeout(timer);
        resolvePromise({ passed: false, exitCode: null, output: output + String(err), timedOut, command });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolvePromise({ passed: code === 0 && !timedOut, exitCode: code, output, timedOut, command });
      });
    });
  }
}

function shellQuote(value: string): string {
  return /^[\w./@:-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
}
