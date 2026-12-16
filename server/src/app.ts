import crypto from "node:crypto";
import Fastify from "fastify";
import cors from "@fastify/cors";
import { z } from "zod";
import { config } from "./config.js";
import { createGame, Engine, GameError, publicView, type Game, type Rng } from "./game.js";
import { isActiveSession } from "./insertcoin.js";
import { LlmError, type Llm } from "./llm.js";

export interface AppOptions {
  llm: Llm;
  rng?: Rng;
  insertCoin?: boolean;
  checkSession?: (token: string) => Promise<boolean>;
  logger?: boolean;
  accessKey?: string;
  gamesPerDay?: number;
  gamesPerIpPerHour?: number;
}

/** Statistiques anonymes, en mémoire : à quelle manche les humains se font démasquer. */
const stats = { started: 0, finished: 0, survived: 0, caughtByRound: {} as Record<number, number>, believerOut: 0 };

export function buildApp(opts: AppOptions) {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 16 * 1024, trustProxy: config.trustProxy });
  const engine = new Engine(opts.llm, { fast: config.fastModel, smart: config.smartModel }, opts.rng);
  const insertCoin = opts.insertCoin ?? config.insertCoin.enabled;
  const checkSession = opts.checkSession ?? ((t: string) => isActiveSession(t));
  const games = new Map<string, Game>();
  const byToken = new Map<string, string>();
  // Mode public : plafond de parties par jour (tous joueurs) et par adresse IP et par heure.
  let day = new Date().toISOString().slice(0, 10), startedToday = 0;
  const perIp = new Map<string, number[]>();
  const limits = { perDay: opts.gamesPerDay ?? config.gamesPerDay, perIpHour: opts.gamesPerIpPerHour ?? config.gamesPerIpPerHour };

  app.register(cors, { origin: config.corsOrigins, methods: ["GET", "POST"], allowedHeaders: ["content-type", "x-insertcoin-token", "x-access-key"] });

  // Code d'accès personnel : sans lui, rien d'autre que /health ne répond.
  const accessKey = opts.accessKey ?? config.accessKey;
  if (accessKey) {
    const expected = crypto.createHash("sha256").update(accessKey).digest();
    app.addHook("onRequest", async (req, reply) => {
      if (req.method === "OPTIONS" || !req.url.startsWith("/v1")) return;
      const given = crypto.createHash("sha256").update(String(req.headers["x-access-key"] ?? "")).digest();
      if (!crypto.timingSafeEqual(given, expected)) return reply.code(403).send({ error: "access_key_required" });
    });
  }

  // Ménage : les parties abandonnées disparaissent après GAME_TTL_MINUTES.
  const sweep = setInterval(() => {
    const limit = Date.now() - config.gameTtlMinutes * 60_000;
    for (const [id, g] of games) if (g.updatedAt < limit) { games.delete(id); if (g.key) byToken.delete(g.key); }
  }, 60_000);
  sweep.unref();
  app.addHook("onClose", async () => clearInterval(sweep));

  /** Sur InsertCoin, chaque requête doit porter le jeton d'une partie en cours de ce jeu. */
  async function token(req: any): Promise<string | undefined> {
    if (!insertCoin) return undefined;
    const t = String(req.headers["x-insertcoin-token"] ?? "");
    if (!(await checkSession(t))) throw new GameError("No game session in progress. Start the game from its arcade cabinet.", 401);
    return t;
  }

  function find(id: string, key: string | undefined) {
    const g = games.get(id);
    if (!g || g.key !== key) throw new GameError("Unknown game.", 404);
    return g;
  }

  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof GameError || err instanceof LlmError) return reply.code(err.status).send({ error: err.message });
    if (err.validation || err instanceof z.ZodError) return reply.code(400).send({ error: "Invalid request." });
    app.log.error(err);
    return reply.code(500).send({ error: "Something went wrong on the server." });
  });

  app.get("/health", async () => ({ status: "ok", llmMode: config.llmMode, insertCoin, games: games.size }));

  app.get("/v1/stats", async () => stats);

  app.post("/v1/games", async (req) => {
    const key = await token(req);
    if (key && byToken.has(key)) {
      const existing = games.get(byToken.get(key)!);
      if (existing && existing.phase !== "over") return publicView(existing); // rechargement de la page : même partie
    }
    if (games.size >= config.maxGames) throw new GameError("The server is full, try again in a few minutes.", 503);
    if (!insertCoin && !accessKey) {
      const today = new Date().toISOString().slice(0, 10);
      if (today !== day) { day = today; startedToday = 0; }
      if (startedToday >= limits.perDay) throw new GameError("Today's games are all taken. Come back tomorrow!", 429);
      const now = Date.now(), recent = (perIp.get(req.ip) ?? []).filter((t) => now - t < 3_600_000);
      if (recent.length >= limits.perIpHour) throw new GameError("You've played a lot this hour. Come back a bit later!", 429);
      recent.push(now); perIp.set(req.ip, recent); startedToday++;
      if (perIp.size > 10_000) perIp.clear();
    }
    const g = createGame(opts.rng, key);
    games.set(g.id, g);
    if (key) byToken.set(key, g.id);
    stats.started++;
    return publicView(g);
  });

  app.get("/v1/games/:id", async (req) => publicView(find((req.params as any).id, await token(req))));

  const Say = z.object({ text: z.string().max(2000).optional(), seconds: z.number().optional() });
  const VoteBody = z.object({ target: z.string().max(40) });

  app.post("/v1/games/:id/answer", async (req) => {
    const g = find((req.params as any).id, await token(req));
    const b = Say.parse(req.body ?? {});
    await engine.answer(g, b.text, b.seconds);
    return publicView(g);
  });

  app.post("/v1/games/:id/comment", async (req) => {
    const g = find((req.params as any).id, await token(req));
    const b = Say.parse(req.body ?? {});
    await engine.comment(g, b.text, b.seconds);
    return publicView(g);
  });

  app.post("/v1/games/:id/vote", async (req) => {
    const g = find((req.params as any).id, await token(req));
    const b = VoteBody.parse(req.body ?? {});
    await engine.vote(g, b.target);
    if (g.phase === "over") {
      stats.finished++;
      if (g.outcome === "survived") stats.survived++;
      else stats.caughtByRound[g.round] = (stats.caughtByRound[g.round] ?? 0) + 1;
      if (!g.participants.find((p) => p.isBeliever)!.alive) stats.believerOut++;
      app.log.info({ game: g.id, outcome: g.outcome, round: g.round, usage: g.usage }, "game over");
    }
    return publicView(g);
  });

  return app;
}
