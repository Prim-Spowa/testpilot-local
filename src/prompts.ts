import type { SourceInfo, TestTarget } from "./types.js";

/** Nombre maximal de caractères de sortie de test renvoyés au modèle. */
export const MAX_ERROR_CHARS = 6000;

export const SYSTEM_PROMPT = [
  "Tu es un ingénieur QA senior spécialisé en Angular et Spring Boot.",
  "Tu écris des tests automatisés compilables, lisibles et déterministes.",
  "Réponds UNIQUEMENT avec le fichier de test complet dans un seul bloc de code Markdown,",
  "sans explication avant ni après. N'invente aucune méthode, propriété ou route",
  "qui n'existe pas dans le code source fourni. Ne modifie jamais le code source.",
].join(" ");

const TARGET_RULES: Record<TestTarget, string[]> = {
  jasmine: [
    "Framework : Jasmine avec TestBed (Angular).",
    "Utilise `TestBed.configureTestingModule` ; si le composant est standalone, mets-le dans `imports`, sinon dans `declarations`.",
    "Remplace les services injectés par des doublures `jasmine.createSpyObj` fournies via `providers`.",
    "Fournis `provideHttpClient()` et `provideHttpClientTesting()` si HttpClient est utilisé.",
    "Couvre : création du composant, rendu des @Input/input(), émission des @Output/output(), et chaque méthode publique.",
    "Appelle `fixture.detectChanges()` avant de lire le DOM.",
  ],
  cypress: [
    "Framework : Cypress component testing (`cy.mount`).",
    "Importe le composant et monte-le avec `cy.mount(Composant, { componentProperties: { ... } })`.",
    "Interagis comme un utilisateur : `cy.get('[data-cy=...]')` si présent, sinon sélecteurs par rôle ou texte.",
    "Vérifie le rendu, les interactions (clic, saisie) et les sorties via `cy.spy()` sur les EventEmitter.",
    "N'utilise aucun `cy.wait(nombre)` arbitraire.",
  ],
  junit: [
    "Framework : JUnit 5 (Jupiter) avec AssertJ.",
    "Pour un contrôleur : `@WebMvcTest(Classe.class)`, `MockMvc` et `@MockitoBean` (ou `@MockBean` si l'import n'existe pas) pour chaque dépendance.",
    "Pour un service : `@ExtendWith(MockitoExtension.class)`, `@Mock` pour les dépendances et `@InjectMocks` pour la classe testée.",
    "Utilise le même package que la classe testée et nomme la classe de test `<Classe>Test`.",
    "Couvre le cas nominal, les erreurs (404, 400, exceptions) et les cas limites de chaque méthode publique.",
    "Nomme les méthodes de test en anglais au format `methode_condition_resultatAttendu`.",
  ],
};

/** Construit le prompt de génération initiale. */
export function buildGenerationPrompt(info: SourceInfo, target: TestTarget, extraContext = ""): string {
  const lang = info.language === "java" ? "java" : "ts";
  const lines = [
    `Écris le fichier de test ${target} pour ${describeKind(info)} \`${info.className}\`.`,
    "",
    "Règles :",
    ...TARGET_RULES[target].map((r) => `- ${r}`),
  ];
  if (info.selector) lines.push(`- Le sélecteur du composant est \`${info.selector}\`.`);
  if (info.javaPackage) lines.push(`- Le package est \`${info.javaPackage}\`.`);
  lines.push("", `Code source (${fileName(info.path)}) :`, "```" + lang, info.content.trimEnd(), "```");
  if (extraContext.trim()) {
    lines.push("", "Contexte supplémentaire (fichiers liés) :", extraContext.trimEnd());
  }
  lines.push("", "Rends uniquement le fichier de test complet.");
  return lines.join("\n");
}

/** Construit le prompt de réparation après un échec. */
export function buildRepairPrompt(
  info: SourceInfo,
  target: TestTarget,
  currentTest: string,
  errorOutput: string,
  attempt: number,
): string {
  const lang = info.language === "java" ? "java" : "ts";
  return [
    `Le fichier de test ${target} ci-dessous échoue (tentative de réparation n° ${attempt}).`,
    "Corrige le TEST pour qu'il compile et passe, en restant fidèle au comportement réel du code source.",
    "Si une assertion contredit le code source, c'est l'assertion qu'il faut corriger.",
    "Ne supprime pas un cas de test pour le faire passer, sauf s'il teste quelque chose qui n'existe pas.",
    "",
    `Code source (${fileName(info.path)}) :`,
    "```" + lang,
    info.content.trimEnd(),
    "```",
    "",
    "Test actuel :",
    "```" + lang,
    currentTest.trimEnd(),
    "```",
    "",
    "Sortie de l'exécution (fin) :",
    "```text",
    condenseOutput(errorOutput),
    "```",
    "",
    "Rends uniquement le fichier de test corrigé, complet.",
  ].join("\n");
}

/**
 * Réduit la sortie des tests à ce qui aide le modèle : codes couleur ANSI
 * retirés, lignes vides en double fusionnées, et seulement la fin si c'est trop long.
 */
export function condenseOutput(output: string, max = MAX_ERROR_CHARS): string {
  // eslint-disable-next-line no-control-regex
  const clean = output.replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (clean.length <= max) return clean;
  return "[…sortie tronquée…]\n" + clean.slice(clean.length - max);
}

function describeKind(info: SourceInfo): string {
  switch (info.kind) {
    case "angular-component":
      return "le composant Angular";
    case "angular-service":
      return "le service Angular";
    case "spring-controller":
      return "le contrôleur Spring Boot";
    case "spring-service":
      return "le service Spring";
  }
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}
