import { spawn } from "node:child_process";
import os from "node:os";
import { config, gatewayUrl } from "./config.js";

export interface LlmRequest {
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  /** Sur InsertCoin : le jeton de la partie, qui paie l'appel. */
  key?: string;
}
export interface LlmResult { text: string; inputTokens: number; outputTokens: number }
export interface Llm { complete(r: LlmRequest): Promise<LlmResult> }

export class LlmError extends Error {
  constructor(message: string, public status = 502) { super(message); }
}

/** API Anthropic Messages, en direct ou par la passerelle InsertCoin (même format). */
export class AnthropicLlm implements Llm {
  constructor(private baseUrl: string, private defaultKey: string) {}

  async complete(r: LlmRequest): Promise<LlmResult> {
    const key = r.key || this.defaultKey;
    if (!key) throw new LlmError("No API key configured.", 500);
    let res: Response;
    try {
      res = await fetch(this.baseUrl + "/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: r.model, max_tokens: r.maxTokens, system: r.system, messages: [{ role: "user", content: r.user }] }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      throw new LlmError("The AI provider did not answer in time.", 504);
    }
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body?.error?.message ?? `AI provider error ${res.status}`;
      throw new LlmError(msg, res.status === 402 ? 402 : res.status === 401 ? 401 : 502);
    }
    const text = (body.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    return { text, inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 };
  }
}

/** CLI Claude Code connectée à ton compte, sur ta machine uniquement. */
export class ClaudeCodeLlm implements Llm {
  private running = 0;
  private queue: (() => void)[] = [];
  constructor(private maxConcurrent = 3) {}

  /**
   * Usage personnel uniquement : sur ta machine, ou en ligne derrière un code d'accès (ACCESS_KEY) que toi seul connais.
   * Jamais avec InsertCoin (d'autres joueurs y passeraient).
   */
  static ensurePersonal(host: string) {
    if (config.insertCoin.enabled) throw new Error("LLM_MODE=abonnement is never allowed with InsertCoin.");
    const local = host === "127.0.0.1" || host === "localhost" || host === "::1";
    if (!local && config.accessKey.length < 12)
      throw new Error("LLM_MODE=abonnement online requires a personal ACCESS_KEY (at least 12 characters).");
  }

  private static alias(model: string) {
    return model.includes("haiku") ? "haiku" : model.includes("opus") ? "opus" : model.includes("sonnet") ? "sonnet" : model;
  }

  private async slot() {
    if (this.running < this.maxConcurrent) { this.running++; return; }
    await new Promise<void>((ok) => this.queue.push(ok));
    this.running++;
  }
  private release() { this.running--; this.queue.shift()?.(); }

  async complete(r: LlmRequest): Promise<LlmResult> {
    await this.slot();
    try {
      return await new Promise<LlmResult>((resolve, reject) => {
        const args = ["-p", "--output-format", "json", "--model", ClaudeCodeLlm.alias(r.model), "--system-prompt", r.system,
          "--no-session-persistence", "--tools", ""];
        const child = spawn("claude", args, { cwd: os.tmpdir(), env: { ...process.env, ANTHROPIC_API_KEY: "" } });
        let out = "", err = "";
        const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new LlmError("Claude Code did not answer in time.", 504)); }, 120_000);
        child.stdout.on("data", (d) => (out += d));
        child.stderr.on("data", (d) => (err += d));
        child.on("error", () => { clearTimeout(timer); reject(new LlmError("The `claude` command was not found. Install Claude Code and log in once.", 500)); });
        child.on("close", (code) => {
          clearTimeout(timer);
          try {
            const j = JSON.parse(out);
            if (code !== 0 || j.is_error) return reject(new LlmError(String(j.result ?? err ?? "Claude Code error").slice(0, 300)));
            resolve({ text: String(j.result ?? ""), inputTokens: j.usage?.input_tokens ?? 0, outputTokens: j.usage?.output_tokens ?? 0 });
          } catch {
            reject(new LlmError(("Claude Code: " + (err || out)).slice(0, 300)));
          }
        });
        child.stdin.end(r.user);
      });
    } finally {
      this.release();
    }
  }
}

/** Réponses toutes faites, déterministes à partir du contenu de la requête. */
export class FakeLlm implements Llm {
  public calls: LlmRequest[] = [];
  async complete(r: LlmRequest): Promise<LlmResult> {
    this.calls.push(r);
    const h = [...(r.system + r.user)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    let text: string;
    if (r.user.includes("TASK: VOTE")) {
      const names = [...r.user.matchAll(/^- (\S+)$/gm)].map((m) => m[1]);
      const target = names[h % Math.max(1, names.length)] ?? "";
      text = JSON.stringify({ target, reason: "Their last answer felt a little too unpolished.", thought: "Hard to tell. Going with my gut." });
    } else if (r.user.includes("TASK: FINAL")) {
      text = "I spent the whole game hiding. I remembered rain, a kitchen, my mother's voice. I was so sure.";
    } else {
      const lines = ["I'd describe it as a frequency more than a colour.", "Honestly I process that as pattern, not feeling.",
        "Interesting question. My answer is: structure first, meaning second.", "That's a classic one. I'd say it depends on context."];
      text = JSON.stringify({ message: lines[h % lines.length], thought: "Keep it neutral. Watch the others." });
    }
    return { text, inputTokens: 300, outputTokens: 40 };
  }
}

export function makeLlm(): Llm {
  if (config.llmMode === "fake") return new FakeLlm();
  if (config.llmMode === "abonnement") { ClaudeCodeLlm.ensurePersonal(config.host); return new ClaudeCodeLlm(); }
  if (config.insertCoin.enabled) return new AnthropicLlm(gatewayUrl(), "");
  return new AnthropicLlm(config.anthropicBaseUrl, config.anthropicApiKey);
}
