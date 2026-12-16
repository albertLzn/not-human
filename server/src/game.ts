import crypto from "node:crypto";
import { BELIEVER_MEMORIES, PERSONAS, PLAYER_MAX_CHARS, QUESTIONS, ROUNDS, type Persona } from "./content.js";
import { LlmError, type Llm } from "./llm.js";
import { answerPrompt, commentPrompt, finalPrompt, systemFor, votePrompt } from "./prompts.js";

export type Phase = "answer" | "comment" | "vote" | "over";

export interface Participant { id: string; name: string; persona: Persona; isHuman: boolean; isBeliever: boolean; alive: boolean }
export interface Message { round: number; phase: Phase | "host"; author: string; text: string; seconds: number }
export interface Vote { round: number; voter: string; target: string; reason: string }

export interface Game {
  id: string;
  createdAt: number;
  updatedAt: number;
  /** Jeton de la partie InsertCoin : il paie les appels de cette partie. */
  key?: string;
  participants: Participant[];
  round: number;
  phase: Phase;
  questions: string[];
  memories: string[];
  messages: Message[];
  votes: Vote[];
  eliminated: { round: number; name: string }[];
  /** Journal intime du personnage qui se croit humain : révélé à la fin seulement. */
  diary: { round: number; text: string }[];
  outcome?: "survived" | "caught";
  finalEntry?: string;
  busy: boolean;
  usage: { calls: number; inputTokens: number; outputTokens: number };
}

export interface Models { fast: string; smart: string }
export type Rng = () => number;

const pick = <T>(arr: T[], rng: Rng) => arr[Math.floor(rng() * arr.length)];
function shuffle<T>(arr: T[], rng: Rng): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export class GameError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Extrait le premier objet JSON d'une réponse ; null si illisible. */
export function parseJson(text: string): Record<string, unknown> | null {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { const v = JSON.parse(text.slice(a, b + 1)); return v && typeof v === "object" ? v : null; } catch { return null; }
}

const clean = (s: unknown, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function createGame(rng: Rng = Math.random, key?: string): Game {
  const people = shuffle(PERSONAS, rng).slice(0, 6);
  const humanIndex = Math.floor(rng() * 6);
  let believerIndex = Math.floor(rng() * 5);
  if (believerIndex >= humanIndex) believerIndex++;
  const participants: Participant[] = people.map((persona, i) => ({
    id: crypto.randomUUID(), name: persona.name, persona, isHuman: i === humanIndex, isBeliever: i === believerIndex, alive: true,
  }));
  const g: Game = {
    id: crypto.randomUUID(), createdAt: Date.now(), updatedAt: Date.now(), key, participants, round: 1, phase: "answer",
    questions: shuffle(QUESTIONS, rng).slice(0, ROUNDS), memories: shuffle(BELIEVER_MEMORIES, rng).slice(0, 3),
    messages: [], votes: [], eliminated: [], diary: [], busy: false, usage: { calls: 0, inputTokens: 0, outputTokens: 0 },
  };
  g.messages.push({ round: 1, phase: "host", author: "HOST", text: g.questions[0], seconds: 0 });
  return g;
}

export const human = (g: Game) => g.participants.find((p) => p.isHuman)!;
const aliveAis = (g: Game) => g.participants.filter((p) => p.alive && !p.isHuman);

export class Engine {
  constructor(private llm: Llm, private models: Models, private rng: Rng = Math.random) {}

  private async call(g: Game, p: Participant, user: string, model: string, maxTokens = 400) {
    const r = await this.llm.complete({ model, system: systemFor(p, g.memories), user, maxTokens, key: g.key });
    g.usage.calls++; g.usage.inputTokens += r.inputTokens; g.usage.outputTokens += r.outputTokens;
    return r.text;
  }

  /** Les IA vivantes parlent en même temps ; une IA qui échoue dit « … », sauf si la partie elle-même est finie côté InsertCoin. */
  private async speakAll(g: Game, phase: "answer" | "comment", user: (p: Participant) => string) {
    const ais = aliveAis(g);
    const results = await Promise.allSettled(ais.map((p) => this.call(g, p, user(p), this.models.fast)));
    const fatal = results.find((r) => r.status === "rejected" && r.reason instanceof LlmError && [401, 402].includes(r.reason.status));
    if (fatal && fatal.status === "rejected") throw new GameError(fatal.reason.message, fatal.reason.status);
    ais.forEach((p, i) => {
      const r = results[i];
      const j = r.status === "fulfilled" ? parseJson(r.value) : null;
      const text = j ? clean(j.message, 400) : r.status === "fulfilled" ? clean(r.value, 400) : "…";
      g.messages.push({ round: g.round, phase, author: p.name, text: text || "…", seconds: 5 + Math.round(this.rng() * 23) });
      if (p.isBeliever && j?.thought) g.diary.push({ round: g.round, text: clean(j.thought, 300) });
    });
  }

  private lock(g: Game, phase: Phase) {
    if (g.busy) throw new GameError("The room is still busy, wait a moment.", 409);
    if (g.phase !== phase) throw new GameError(`Not the ${phase} phase (current: ${g.phase}).`, 409);
    g.busy = true;
  }

  private playerText(text: unknown, required: boolean) {
    const t = clean(text, PLAYER_MAX_CHARS);
    if (required && !t) throw new GameError("Write something first.");
    return t;
  }

  async answer(g: Game, text: unknown, seconds: unknown) {
    this.lock(g, "answer");
    try {
      const t = this.playerText(text, false) || "…";
      g.messages.push({ round: g.round, phase: "answer", author: human(g).name, text: t, seconds: clampSeconds(seconds) });
      const q = g.questions[g.round - 1];
      await this.speakAll(g, "answer", () => answerPrompt(g, q));
      g.phase = "comment";
    } finally { g.busy = false; g.updatedAt = Date.now(); }
  }

  async comment(g: Game, text: unknown, seconds: unknown) {
    this.lock(g, "comment");
    try {
      const t = this.playerText(text, false);
      if (t) g.messages.push({ round: g.round, phase: "comment", author: human(g).name, text: t, seconds: clampSeconds(seconds) });
      await this.speakAll(g, "comment", () => commentPrompt(g));
      g.phase = "vote";
    } finally { g.busy = false; g.updatedAt = Date.now(); }
  }

  async vote(g: Game, target: unknown) {
    this.lock(g, "vote");
    try {
      const me = human(g);
      const alive = g.participants.filter((p) => p.alive);
      const myTarget = alive.find((p) => p.name === target && p.id !== me.id);
      if (!myTarget) throw new GameError("Vote for someone still in the room (not yourself).");
      const round: Vote[] = [{ round: g.round, voter: me.name, target: myTarget.name, reason: "" }];

      const ais = aliveAis(g);
      const results = await Promise.allSettled(ais.map((p) => this.call(g, p, votePrompt(g, p), this.models.fast, 300)));
      const fatal = results.find((r) => r.status === "rejected" && r.reason instanceof LlmError && [401, 402].includes(r.reason.status));
      if (fatal && fatal.status === "rejected") throw new GameError(fatal.reason.message, fatal.reason.status);
      ais.forEach((p, i) => {
        const r = results[i];
        const j = r.status === "fulfilled" ? parseJson(r.value) : null;
        const choices = alive.filter((x) => x.id !== p.id);
        const named = choices.find((x) => x.name.toLowerCase() === String(j?.target ?? "").trim().toLowerCase());
        const t = named ?? pick(choices, this.rng);
        round.push({ round: g.round, voter: p.name, target: t.name, reason: named ? clean(j?.reason, 240) : "(no clear reason)" });
        if (p.isBeliever && j?.thought) g.diary.push({ round: g.round, text: clean(j.thought, 300) });
      });
      g.votes.push(...round);

      const out = tally(round, this.rng);
      const loser = g.participants.find((p) => p.name === out)!;
      loser.alive = false;
      g.eliminated.push({ round: g.round, name: loser.name });

      if (loser.isHuman) { g.outcome = "caught"; g.phase = "over"; }
      else if (g.round >= g.questions.length) { g.outcome = "survived"; g.phase = "over"; }
      else {
        g.round++;
        g.phase = "answer";
        g.messages.push({ round: g.round, phase: "host", author: "HOST", text: g.questions[g.round - 1], seconds: 0 });
      }
      if (g.phase === "over") await this.finale(g);
    } finally { g.busy = false; g.updatedAt = Date.now(); }
  }

  /** La dernière page du journal du personnage qui se croyait humain. */
  private async finale(g: Game) {
    const b = g.participants.find((p) => p.isBeliever)!;
    const outcome = !b.alive ? "You were voted out of the room." : "You survived until the end.";
    try {
      g.finalEntry = clean(await this.call(g, b, finalPrompt(g, b, outcome), this.models.smart, 400), 900);
    } catch {
      g.finalEntry = g.diary.map((d) => d.text).join(" ");
    }
  }
}

function clampSeconds(s: unknown) {
  const n = Number(s);
  return Number.isFinite(n) ? Math.min(600, Math.max(1, Math.round(n))) : 15;
}

/** Le nom le plus désigné ; égalité : tirage au sort parmi les ex aequo. */
export function tally(votes: Vote[], rng: Rng): string {
  const counts = new Map<string, number>();
  for (const v of votes) counts.set(v.target, (counts.get(v.target) ?? 0) + 1);
  const max = Math.max(...counts.values());
  return pick([...counts].filter(([, c]) => c === max).map(([n]) => n), rng);
}

/** Ce que voit le joueur : jamais le croyant ni le journal avant la fin. */
export function publicView(g: Game) {
  const over = g.phase === "over";
  const me = human(g);
  return {
    id: g.id, round: g.round, rounds: g.questions.length, phase: g.phase, you: me.name,
    participants: g.participants.map((p) => ({ name: p.name, alive: p.alive, you: p.isHuman, ...(over ? { believer: p.isBeliever } : {}) })),
    messages: g.messages, votes: g.votes, eliminated: g.eliminated,
    ...(over ? { outcome: g.outcome, believer: g.participants.find((p) => p.isBeliever)!.name, diary: g.diary, finalEntry: g.finalEntry } : {}),
  };
}
