import { buildApp } from "./app.js";
import { config } from "./config.js";
import { makeLlm } from "./llm.js";

const llm = makeLlm(); // en mode abonnement, refuse de démarrer hors de ta machine
const app = buildApp({ llm, logger: true });

const keyInfo = config.llmMode === "fake" ? "none (simulated AI)"
  : config.llmMode === "abonnement" ? "not needed (your Claude subscription via Claude Code)"
  : config.insertCoin.enabled ? "the player's InsertCoin session token (via the InsertCoin gateway)"
  : config.anthropicApiKey ? "ANTHROPIC_API_KEY present" : "MISSING: set ANTHROPIC_API_KEY or LLM_MODE=fake";

app.listen({ port: config.port, host: config.host }).then(() => {
  app.log.info(`Not Human server · AI mode: ${config.llmMode} · key: ${keyInfo} · InsertCoin: ${config.insertCoin.enabled ? config.insertCoin.gameSlug : "off"}`);
});
