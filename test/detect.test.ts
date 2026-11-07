import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeSource,
  assertCompatible,
  defaultTarget,
  defaultTestPath,
  targetFromTestPath,
} from "../src/detect.js";

const ex = (p: string) => resolve(__dirname, "..", "examples", p);
const component = ex("angular/src/app/user-card/user-card.component.ts");
const controller = ex("spring/src/main/java/com/example/tickets/TicketController.java");

describe("analyzeSource", () => {
  it("reconnaît un composant Angular standalone", () => {
    const info = analyzeSource(component, readFileSync(component, "utf8"));
    expect(info.kind).toBe("angular-component");
    expect(info.className).toBe("UserCardComponent");
    expect(info.selector).toBe("app-user-card");
    expect(info.language).toBe("typescript");
  });

  it("reconnaît un service Angular", () => {
    const info = analyzeSource("/x/api.service.ts", "@Injectable({providedIn:'root'})\nexport class ApiService {}");
    expect(info.kind).toBe("angular-service");
    expect(info.className).toBe("ApiService");
  });

  it("reconnaît un contrôleur Spring et son package", () => {
    const info = analyzeSource(controller, readFileSync(controller, "utf8"));
    expect(info.kind).toBe("spring-controller");
    expect(info.className).toBe("TicketController");
    expect(info.javaPackage).toBe("com.example.tickets");
  });

  it("reconnaît un service Spring", () => {
    const info = analyzeSource("/x/Foo.java", "package a;\n@Service\npublic class Foo {}");
    expect(info.kind).toBe("spring-service");
  });

  it("refuse les fichiers non pris en charge", () => {
    expect(() => analyzeSource("/x/utils.ts", "export const a = 1;")).toThrow(/non reconnu/);
    expect(() => analyzeSource("/x/a.py", "print(1)")).toThrow(/Extension/);
  });
});

describe("cibles et chemins", () => {
  const ng = analyzeSource(component, readFileSync(component, "utf8"));
  const java = analyzeSource(controller, readFileSync(controller, "utf8"));

  it("choisit le framework par défaut", () => {
    expect(defaultTarget(ng.kind)).toBe("jasmine");
    expect(defaultTarget(java.kind)).toBe("junit");
  });

  it("refuse les combinaisons incohérentes", () => {
    expect(() => assertCompatible(java, "jasmine")).toThrow();
    expect(() => assertCompatible(ng, "junit")).toThrow();
    expect(() => assertCompatible({ ...ng, kind: "angular-service" }, "cypress")).toThrow();
    expect(() => assertCompatible(ng, "cypress")).not.toThrow();
  });

  it("place le spec Jasmine à côté du composant", () => {
    expect(defaultTestPath(ng, "jasmine", "/root")).toBe(component.replace(/\.ts$/, ".spec.ts"));
  });

  it("place le test Cypress dans cypress/component", () => {
    expect(defaultTestPath(ng, "cypress", "/root")).toBe(join("/root", "cypress", "component", "user-card.component.cy.ts"));
  });

  it("place le test JUnit en miroir dans src/test/java", () => {
    const p = defaultTestPath(java, "junit", ex("spring"));
    expect(p).toContain(`${sep}src${sep}test${sep}java${sep}com${sep}example${sep}tickets${sep}TicketControllerTest.java`);
  });

  it("déduit le framework d'un nom de test", () => {
    expect(targetFromTestPath("a.component.spec.ts")).toBe("jasmine");
    expect(targetFromTestPath("a.component.cy.ts")).toBe("cypress");
    expect(targetFromTestPath("ATest.java")).toBe("junit");
    expect(() => targetFromTestPath("a.ts")).toThrow();
  });
});
