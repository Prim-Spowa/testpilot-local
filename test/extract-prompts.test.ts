import { describe, expect, it } from "vitest";
import { extractCode, looksLikeTest } from "../src/extract.js";
import { buildGenerationPrompt, buildRepairPrompt, condenseOutput } from "../src/prompts.js";
import type { SourceInfo } from "../src/types.js";

describe("extractCode", () => {
  it("garde le bloc du bon langage, même entouré de texte", () => {
    const res = "Voici le test :\n```ts\ndescribe('a', () => {});\n```\nBonne journée";
    expect(extractCode(res, "typescript")).toBe("describe('a', () => {});\n");
  });

  it("préfère le bloc java le plus long", () => {
    const res = "```bash\nmvn test\n```\n```java\nclass A {}\n```\n```java\nclass B { @Test void t(){} }\n```";
    expect(extractCode(res, "java")).toContain("class B");
  });

  it("gère un bloc non fermé (réponse tronquée)", () => {
    expect(extractCode("```typescript\nit('x', () => {})", "typescript")).toBe("it('x', () => {})\n");
  });

  it("accepte une réponse sans bloc", () => {
    expect(extractCode("describe('x', () => {});", "typescript")).toBe("describe('x', () => {});\n");
  });

  it("refuse une réponse vide", () => {
    expect(() => extractCode("```ts\n\n```", "typescript")).toThrow();
  });
});

describe("looksLikeTest", () => {
  it("détecte un test TS ou Java", () => {
    expect(looksLikeTest("describe('a', () => { it('b', () => {}) })", "typescript")).toBe(true);
    expect(looksLikeTest("class ATest { @Test void a() {} }", "java")).toBe(true);
    expect(looksLikeTest("Je ne peux pas faire ça.", "typescript")).toBe(false);
  });
});

const info: SourceInfo = {
  path: "/p/user-card.component.ts",
  content: "@Component({selector:'app-user-card'}) export class UserCardComponent {}",
  kind: "angular-component",
  className: "UserCardComponent",
  language: "typescript",
  selector: "app-user-card",
};

describe("prompts", () => {
  it("le prompt de génération contient source, règles et sélecteur", () => {
    const p = buildGenerationPrompt(info, "jasmine", "Fichier x.html :\n<p></p>");
    expect(p).toContain("UserCardComponent");
    expect(p).toContain("TestBed");
    expect(p).toContain("app-user-card");
    expect(p).toContain("x.html");
  });

  it("le prompt Cypress parle de cy.mount", () => {
    expect(buildGenerationPrompt(info, "cypress")).toContain("cy.mount");
  });

  it("le prompt de réparation contient le test et l'erreur", () => {
    const p = buildRepairPrompt(info, "jasmine", "it('a')", "Expected 1 to be 2", 2);
    expect(p).toContain("n° 2");
    expect(p).toContain("it('a')");
    expect(p).toContain("Expected 1 to be 2");
  });

  it("condenseOutput retire l'ANSI et tronque par la fin", () => {
    expect(condenseOutput("\u001b[31mErreur\u001b[0m")).toBe("Erreur");
    const long = "a".repeat(100) + "FIN";
    const out = condenseOutput(long, 10);
    expect(out.endsWith("FIN")).toBe(true);
    expect(out).toContain("tronquée");
  });
});
