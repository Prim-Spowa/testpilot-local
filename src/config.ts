import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TestPilotConfig } from "./types.js";

export const CONFIG_FILE = "testpilot.config.json";

/** Valeurs par défaut, adaptées à un projet Angular CLI + Maven. */
export const DEFAULT_CONFIG: TestPilotConfig = {
  ollamaUrl: "http://localhost:11434",
  model: "qwen2.5-coder:7b",
  temperature: 0.2,
  maxRepairAttempts: 3,
  requestTimeoutMs: 180_000,
  runTimeoutMs: 600_000,
  commands: {
    jasmine: "npx ng test --watch=false --browsers=ChromeHeadless --include {test}",
    cypress: "npx cypress run --component --spec {test}",
    junit: "mvn -q test -Dtest={testClass}",
  },
};

/**
 * Charge la configuration : valeurs par défaut, puis fichier
 * `testpilot.config.json` du projet, puis variables d'environnement
 * (`TESTPILOT_MODEL`, `OLLAMA_HOST`), puis surcharges passées en argument.
 */
export function loadConfig(
  projectRoot: string,
  overrides: Partial<TestPilotConfig> = {},
  env: NodeJS.ProcessEnv = process.env,
): TestPilotConfig {
  let fileConfig: Partial<TestPilotConfig> = {};
  const path = join(projectRoot, CONFIG_FILE);
  if (existsSync(path)) {
    try {
      fileConfig = JSON.parse(readFileSync(path, "utf8"));
    } catch (err) {
      throw new Error(`Configuration illisible (${path}) : ${(err as Error).message}`);
    }
  }

  // Projet Gradle : on adapte la commande JUnit par défaut.
  const defaults: TestPilotConfig = structuredClone(DEFAULT_CONFIG);
  if (!existsSync(join(projectRoot, "pom.xml"))) {
    if (existsSync(join(projectRoot, "gradlew"))) {
      defaults.commands.junit = "./gradlew test --tests {testClass}";
    } else if (existsSync(join(projectRoot, "build.gradle")) || existsSync(join(projectRoot, "build.gradle.kts"))) {
      defaults.commands.junit = "gradle test --tests {testClass}";
    }
  }

  const envConfig: Partial<TestPilotConfig> = {};
  if (env.TESTPILOT_MODEL) envConfig.model = env.TESTPILOT_MODEL;
  if (env.OLLAMA_HOST) {
    envConfig.ollamaUrl = env.OLLAMA_HOST.startsWith("http") ? env.OLLAMA_HOST : `http://${env.OLLAMA_HOST}`;
  }

  return {
    ...defaults,
    ...fileConfig,
    ...envConfig,
    ...stripUndefined(overrides),
    commands: {
      ...defaults.commands,
      ...(fileConfig.commands ?? {}),
      ...(overrides.commands ?? {}),
    },
  };
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as Partial<T>;
}
