import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { OllamaClient } from "../src/ollama.js";
import { generateTest, repairLoop } from "../src/pilot.js";
import { renderCommand, ShellTestRunner } from "../src/runner.js";
import type { LanguageModel, RunResult, SourceInfo, TestRunner } from "../src/types.js";

const info: SourceInfo = {
  path: "/p/src/app/a.component.ts",
  content: "@Component({}) export class AComponent {}",
  kind: "angular-component",
  className: "AComponent",
  language: "typescript",
};

const fakeModel = (...answers: string[]): LanguageModel & { calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    generate: vi.fn(async (prompt: string) => {
      calls.push(prompt);
      return answers.shift() ?? "";
    }),
  };
};

const result = (passed: boolean, output = ""): RunResult => ({
  passed,
  exitCode: passed ? 0 : 1,
  output,
  timedOut: false,
  command: "fake",
});

const tmp = () => mkdtempSync(join(tmpdir(), "testpilot-"));

describe("generateTest", () => {
  it("écrit le test extrait de la réponse", async () => {
    const dir = tmp();
    const testPath = join(dir, "sub", "a.component.spec.ts");
    const model = fakeModel("```ts\ndescribe('A', () => { it('x', () => {}); });\n```");
    const res = await generateTest({ info, target: "jasmine", testPath, model });
    expect(res.written).toBe(true);
    expect(readFileSync(testPath, "utf8")).toContain("describe('A'");
  });

  it("n'écrase pas un test existant sans --force", async () => {
    const dir = tmp();
    const testPath = join(dir, "a.spec.ts");
    writeFileSync(testPath, "ancien");
    await expect(
      generateTest({ info, target: "jasmine", testPath, model: fakeModel("describe('a',()=>{})") }),
    ).rejects.toThrow(/existe déjà/);
  });

  it("en dry-run, n'écrit rien", async () => {
    const dir = tmp();
    const testPath = join(dir, "a.spec.ts");
    const res = await generateTest({ info, target: "jasmine", testPath, model: fakeModel("describe('a',()=>{})"), dryRun: true });
    expect(res.written).toBe(false);
    expect(existsSync(testPath)).toBe(false);
  });

  it("refuse une réponse qui n'est pas un test", async () => {
    await expect(
      generateTest({ info, target: "jasmine", testPath: join(tmp(), "a.spec.ts"), model: fakeModel("Désolé.") }),
    ).rejects.toThrow(/reconnaissable/);
  });
});

describe("repairLoop", () => {
  it("s'arrête dès que le test passe, sans appeler le modèle", async () => {
    const dir = tmp();
    const testPath = join(dir, "a.spec.ts");
    writeFileSync(testPath, "describe('a',()=>{})");
    const model = fakeModel();
    const runner: TestRunner = { run: vi.fn(async () => result(true)) };
    const res = await repairLoop({ info, target: "jasmine", testPath, model, runner, maxAttempts: 3 });
    expect(res).toMatchObject({ passed: true, repairs: 0 });
    expect(model.calls).toHaveLength(0);
  });

  it("répare jusqu'au vert et archive chaque version", async () => {
    const dir = tmp();
    const testPath = join(dir, "a.spec.ts");
    writeFileSync(testPath, "describe('v0',()=>{})");
    const model = fakeModel("```ts\ndescribe('v1',()=>{})\n```", "```ts\ndescribe('v2',()=>{})\n```");
    const runs = [result(false, "TypeError v0"), result(false, "Expected v1"), result(true)];
    const runner: TestRunner = { run: vi.fn(async () => runs.shift()!) };
    const historyDir = join(dir, "history");

    const res = await repairLoop({ info, target: "jasmine", testPath, model, runner, maxAttempts: 3, historyDir });

    expect(res).toMatchObject({ passed: true, repairs: 2 });
    expect(readFileSync(testPath, "utf8")).toContain("v2");
    expect(model.calls[0]).toContain("TypeError v0");
    expect(model.calls[1]).toContain("describe('v1'");
    expect(readdirSync(historyDir)).toHaveLength(2);
  });

  it("abandonne après maxAttempts réparations", async () => {
    const dir = tmp();
    const testPath = join(dir, "a.spec.ts");
    writeFileSync(testPath, "describe('v0',()=>{})");
    const model = fakeModel("describe('v1',()=>{})", "describe('v2',()=>{})");
    const runner: TestRunner = { run: vi.fn(async () => result(false, "rouge")) };
    const res = await repairLoop({ info, target: "jasmine", testPath, model, runner, maxAttempts: 2 });
    expect(res).toMatchObject({ passed: false, repairs: 2 });
    expect(runner.run).toHaveBeenCalledTimes(3);
  });
});

describe("runner", () => {
  it("remplace {test} et {testClass}", () => {
    expect(renderCommand("npx cypress run --spec {test}", "/p", "/p/cypress/component/a.cy.ts")).toBe(
      "npx cypress run --spec cypress/component/a.cy.ts",
    );
    expect(renderCommand("mvn test -Dtest={testClass}", "/p", "/p/src/test/java/x/FooTest.java")).toBe(
      "mvn test -Dtest=FooTest",
    );
  });

  it("exécute une vraie commande et lit le code de sortie", async () => {
    const dir = tmp();
    const ok = await new ShellTestRunner(dir, { jasmine: "echo ok {test}", cypress: "", junit: "" }, 5000).run(join(dir, "a.spec.ts"), "jasmine");
    expect(ok).toMatchObject({ passed: true, exitCode: 0 });
    expect(ok.output).toContain("ok a.spec.ts");
    const ko = await new ShellTestRunner(dir, { jasmine: "echo boom >&2; exit 3", cypress: "", junit: "" }, 5000).run("a", "jasmine");
    expect(ko).toMatchObject({ passed: false, exitCode: 3 });
    expect(ko.output).toContain("boom");
  });
});

describe("config", () => {
  it("fusionne défauts, fichier, environnement et surcharges", () => {
    const dir = tmp();
    writeFileSync(join(dir, "testpilot.config.json"), JSON.stringify({ model: "fichier", commands: { cypress: "custom" } }));
    const c = loadConfig(dir, { maxRepairAttempts: 5 }, { OLLAMA_HOST: "127.0.0.1:9999" });
    expect(c.model).toBe("fichier");
    expect(c.ollamaUrl).toBe("http://127.0.0.1:9999");
    expect(c.maxRepairAttempts).toBe(5);
    expect(c.commands.cypress).toBe("custom");
    expect(c.commands.jasmine).toContain("ng test");
  });

  it("utilise Gradle quand il n'y a pas de pom.xml", () => {
    const dir = tmp();
    writeFileSync(join(dir, "gradlew"), "");
    expect(loadConfig(dir, {}, {}).commands.junit).toContain("gradlew");
  });
});

describe("OllamaClient", () => {
  it("appelle /api/generate et renvoie la réponse", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ response: "ok" }), { status: 200 }));
    const client = new OllamaClient({ baseUrl: "http://x:1/", model: "m", fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(client.generate("p", "s")).resolves.toBe("ok");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://x:1/api/generate");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: "m", prompt: "p", system: "s", stream: false });
  });

  it("détecte un modèle installé avec ou sans tag", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ models: [{ name: "qwen2.5-coder:latest" }] })));
    const client = new OllamaClient({ baseUrl: "http://x", model: "qwen2.5-coder", fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(client.hasModel()).resolves.toBe(true);
  });

  it("donne une erreur claire si le modèle n'est pas installé", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":"model \\"m\\" not found"}', { status: 404 }));
    const client = new OllamaClient({ baseUrl: "http://x", model: "m", fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(client.generate("p")).rejects.toThrow(/ollama pull m/);
  });
});
