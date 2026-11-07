import type { LanguageModel } from "./types.js";

export interface OllamaOptions {
  baseUrl: string;
  model: string;
  temperature?: number;
  timeoutMs?: number;
  /** Injection de `fetch` pour les tests. */
  fetchImpl?: typeof fetch;
}

/**
 * Client minimal de l'API HTTP d'Ollama (`/api/generate`, `/api/tags`).
 * Aucun appel ne sort de la machine : tout passe par le serveur Ollama local.
 */
export class OllamaClient implements LanguageModel {
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: OllamaOptions) {
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  /** Envoie un prompt et renvoie la réponse complète (sans streaming). */
  async generate(prompt: string, system?: string): Promise<string> {
    const res = await this.request("/api/generate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: this.opts.model,
        prompt,
        system,
        stream: false,
        options: { temperature: this.opts.temperature ?? 0.2 },
      }),
    });
    const body = (await res.json()) as { response?: string; error?: string };
    if (body.error) throw new Error(`Ollama : ${body.error}`);
    if (typeof body.response !== "string") throw new Error("Réponse Ollama inattendue (champ `response` absent).");
    return body.response;
  }

  /** Liste les modèles installés localement. */
  async listModels(): Promise<string[]> {
    const res = await this.request("/api/tags", { method: "GET" });
    const body = (await res.json()) as { models?: { name: string }[] };
    return (body.models ?? []).map((m) => m.name);
  }

  /** Indique si le modèle configuré est installé (`qwen2.5-coder` correspond à `qwen2.5-coder:latest`). */
  async hasModel(): Promise<boolean> {
    const models = await this.listModels();
    const wanted = this.opts.model.includes(":") ? this.opts.model : `${this.opts.model}:latest`;
    return models.includes(wanted) || models.includes(this.opts.model);
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs ?? 180_000);
    try {
      const res = await this.fetchImpl(this.opts.baseUrl.replace(/\/$/, "") + path, {
        ...init,
        signal: controller.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        if (res.status === 404 && text.includes("not found")) {
          throw new Error(`Modèle « ${this.opts.model} » introuvable. Lance : ollama pull ${this.opts.model}`);
        }
        throw new Error(`Ollama a répondu ${res.status} ${res.statusText} ${text}`.trim());
      }
      return res;
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        throw new Error(`Ollama n'a pas répondu en ${Math.round((this.opts.timeoutMs ?? 180_000) / 1000)} s.`);
      }
      if ((err as { cause?: { code?: string } }).cause?.code === "ECONNREFUSED") {
        throw new Error(`Impossible de joindre Ollama sur ${this.opts.baseUrl}. Est-il lancé ? (ollama serve)`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
}
