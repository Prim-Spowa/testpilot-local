/**
 * Types partagés par tous les modules de TestPilot.
 */

/** Nature du fichier source analysé. */
export type SourceKind =
  | "angular-component"
  | "angular-service"
  | "spring-controller"
  | "spring-service";

/** Framework de test cible. */
export type TestTarget = "jasmine" | "cypress" | "junit";

/** Résultat de l'analyse d'un fichier source. */
export interface SourceInfo {
  /** Chemin absolu du fichier source. */
  path: string;
  /** Contenu brut du fichier. */
  content: string;
  /** Nature détectée. */
  kind: SourceKind;
  /** Nom de la classe principale (ex. `UserController`). */
  className: string;
  /** Langage du fichier. */
  language: "typescript" | "java";
  /** Sélecteur Angular (`app-user-card`) si c'est un composant. */
  selector?: string;
  /** Paquet Java (`com.acme.users`) si c'est une classe Java. */
  javaPackage?: string;
}

/** Configuration de l'outil (fichier `testpilot.config.json`). */
export interface TestPilotConfig {
  /** URL de base de l'API Ollama. */
  ollamaUrl: string;
  /** Nom du modèle Ollama à utiliser. */
  model: string;
  /** Température d'échantillonnage (bas = plus déterministe). */
  temperature: number;
  /** Nombre maximal de tentatives de réparation. */
  maxRepairAttempts: number;
  /** Délai maximal d'une requête au modèle, en millisecondes. */
  requestTimeoutMs: number;
  /** Délai maximal d'exécution d'une commande de test, en millisecondes. */
  runTimeoutMs: number;
  /**
   * Commandes de lancement des tests par framework.
   * Variables disponibles : `{test}` (chemin relatif du test),
   * `{testClass}` (nom de la classe de test, pour JUnit).
   */
  commands: Record<TestTarget, string>;
}

/** Résultat d'une exécution de tests. */
export interface RunResult {
  passed: boolean;
  exitCode: number | null;
  output: string;
  timedOut: boolean;
  command: string;
}

/** Interface minimale d'un modèle de langage (permet de le simuler en test). */
export interface LanguageModel {
  generate(prompt: string, system?: string): Promise<string>;
}

/** Interface minimale d'un exécuteur de tests (permet de le simuler en test). */
export interface TestRunner {
  run(testPath: string, target: TestTarget): Promise<RunResult>;
}
