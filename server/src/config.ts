/**
 * Réglages, tous lus dans les variables d'environnement.
 *
 * LLM_MODE
 *   anthropic   l'API Anthropic. Sur InsertCoin, la clé est le jeton de la partie du joueur et l'adresse est la passerelle InsertCoin.
 *   fake        réponses toutes faites, sans réseau ni coût : pour tester l'interface et les règles.
 *   abonnement  la CLI Claude Code connectée à ton compte, sur ton Mac uniquement (refusé en ligne et avec InsertCoin).
 */
const env = process.env;
const bool = (v: string | undefined) => ["1", "true", "yes", "oui"].includes((v ?? "").trim().toLowerCase());

export const config = {
  port: Number(env.PORT ?? 5100),
  host: env.HOST ?? "127.0.0.1",
  llmMode: (env.LLM_MODE ?? "anthropic").trim().toLowerCase() as "anthropic" | "fake" | "abonnement",
  anthropicApiKey: (env.ANTHROPIC_API_KEY ?? "").trim(),
  anthropicBaseUrl: (env.ANTHROPIC_BASE_URL ?? "https://api.anthropic.com").replace(/\/$/, ""),
  fastModel: env.MODEL_FAST ?? "claude-haiku-5-5",
  smartModel: env.MODEL_SMART ?? "claude-sonnet-5-5",
  insertCoin: {
    enabled: bool(env.INSERTCOIN_ENABLED),
    apiUrl: (env.INSERTCOIN_API_URL ?? "https://insertcoin-api.onrender.com").replace(/\/$/, ""),
    gameSlug: env.INSERTCOIN_GAME_SLUG ?? "not-human",
  },
  corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174").split(",").map((s) => s.trim()).filter(Boolean),
  maxGames: Number(env.MAX_GAMES ?? 200),
  gameTtlMinutes: Number(env.GAME_TTL_MINUTES ?? 45),
  /** Garde-fous du mode public (sans InsertCoin) : ta clé API paie chaque partie. */
  gamesPerDay: Number(env.GAMES_PER_DAY ?? 60),
  gamesPerIpPerHour: Number(env.GAMES_PER_IP_PER_HOUR ?? 3),
  trustProxy: bool(env.TRUST_PROXY),
  /** Code d'accès personnel : s'il est réglé, toute requête /v1 doit le porter (en-tête x-access-key). */
  accessKey: (env.ACCESS_KEY ?? "").trim(),
};

export type Config = typeof config;

export const gatewayUrl = () => config.insertCoin.apiUrl + "/gateway/anthropic";
