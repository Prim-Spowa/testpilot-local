import { existsSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import type { SourceInfo, SourceKind, TestTarget } from "./types.js";

/**
 * Analyse le contenu d'un fichier source et détermine sa nature
 * (composant/service Angular, contrôleur/service Spring).
 * Lève une erreur si le fichier n'est pas pris en charge.
 */
export function analyzeSource(path: string, content: string): SourceInfo {
  const ext = extname(path).toLowerCase();

  if (ext === ".ts") {
    const kind: SourceKind | null = /@Component\s*\(/.test(content)
      ? "angular-component"
      : /@Injectable\s*\(/.test(content)
        ? "angular-service"
        : null;
    if (!kind) {
      throw new Error(
        `Fichier TypeScript non reconnu : ni @Component ni @Injectable trouvé dans ${basename(path)}.`,
      );
    }
    const className = matchFirst(content, /export\s+(?:default\s+)?class\s+(\w+)/) ?? classNameFromFile(path);
    const selector = matchFirst(content, /selector\s*:\s*['"`]([^'"`]+)['"`]/) ?? undefined;
    return { path, content, kind, className, language: "typescript", selector };
  }

  if (ext === ".java") {
    const kind: SourceKind | null = /@(RestController|Controller)\b/.test(content)
      ? "spring-controller"
      : /@(Service|Component)\b/.test(content)
        ? "spring-service"
        : null;
    if (!kind) {
      throw new Error(
        `Classe Java non reconnue : ni @RestController, @Controller ni @Service trouvé dans ${basename(path)}.`,
      );
    }
    const className = matchFirst(content, /public\s+(?:final\s+)?class\s+(\w+)/) ?? basename(path, ".java");
    const javaPackage = matchFirst(content, /^\s*package\s+([\w.]+)\s*;/m) ?? undefined;
    return { path, content, kind, className, language: "java", javaPackage };
  }

  throw new Error(`Extension non prise en charge : ${ext || "(aucune)"}. Seuls .ts et .java sont acceptés.`);
}

/** Framework de test par défaut pour une nature de source. */
export function defaultTarget(kind: SourceKind): TestTarget {
  return kind.startsWith("spring") ? "junit" : "jasmine";
}

/** Vérifie qu'un framework cible est compatible avec la source. */
export function assertCompatible(info: SourceInfo, target: TestTarget): void {
  if (info.language === "java" && target !== "junit") {
    throw new Error(`Une classe Java ne peut être testée qu'avec JUnit (cible demandée : ${target}).`);
  }
  if (info.language === "typescript" && target === "junit") {
    throw new Error("Un fichier Angular ne peut pas être testé avec JUnit : utilise jasmine ou cypress.");
  }
  if (target === "cypress" && info.kind !== "angular-component") {
    throw new Error("Les tests Cypress ne sont proposés que pour les composants Angular.");
  }
}

/**
 * Calcule l'emplacement conventionnel du fichier de test :
 * - Jasmine : `user-card.component.spec.ts` à côté du composant ;
 * - Cypress : `cypress/component/user-card.component.cy.ts` à la racine du projet ;
 * - JUnit : `src/test/java/.../UserControllerTest.java` en miroir de `src/main/java`.
 */
export function defaultTestPath(info: SourceInfo, target: TestTarget, projectRoot: string): string {
  const dir = dirname(info.path);
  const file = basename(info.path);

  switch (target) {
    case "jasmine":
      return join(dir, file.replace(/\.ts$/, ".spec.ts"));
    case "cypress":
      return join(projectRoot, "cypress", "component", file.replace(/\.ts$/, ".cy.ts"));
    case "junit": {
      const testFile = `${info.className}Test.java`;
      const marker = `${sep}src${sep}main${sep}java${sep}`;
      if (info.path.includes(marker)) {
        return join(dir.replace(marker.slice(0, -1), `${sep}src${sep}test${sep}java`), testFile);
      }
      return join(dir, testFile);
    }
  }
}

/** Remonte l'arborescence jusqu'à trouver la racine du projet (package.json, pom.xml, build.gradle…). */
export function findProjectRoot(startPath: string): string {
  const markers = ["package.json", "pom.xml", "build.gradle", "build.gradle.kts", "angular.json"];
  let current = resolve(dirname(startPath));
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (markers.some((m) => existsSync(join(current, m)))) return current;
    const parent = dirname(current);
    if (parent === current) return resolve(dirname(startPath));
    current = parent;
  }
}

/** Devine le framework d'un fichier de test d'après son nom. */
export function targetFromTestPath(testPath: string): TestTarget {
  if (/\.cy\.(ts|js)$/.test(testPath)) return "cypress";
  if (/\.spec\.(ts|js)$/.test(testPath)) return "jasmine";
  if (/\.java$/.test(testPath)) return "junit";
  throw new Error(`Impossible de déduire le framework de ${basename(testPath)} : précise --target.`);
}

/** Chemin relatif portable (séparateurs `/`), utilisé dans les commandes. */
export function toPosixRelative(from: string, to: string): string {
  return relative(from, to).split(sep).join("/");
}

function matchFirst(content: string, re: RegExp): string | null {
  const m = content.match(re);
  return m ? m[1] : null;
}

function classNameFromFile(path: string): string {
  return basename(path, ".ts")
    .split(/[.-]/)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
}
