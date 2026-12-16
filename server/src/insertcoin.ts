import { config, gatewayUrl } from "./config.js";

/**
 * Vérifie auprès de InsertCoin qu'un jeton est une partie en cours de CE jeu (résultat gardé 60 s s'il est valide, 10 s sinon).
 * Sans ça, n'importe qui pourrait utiliser ce serveur hors d'une partie.
 */
const cache = new Map<string, { ok: boolean; until: number }>();

export async function isActiveSession(token: string, fetcher: typeof fetch = fetch): Promise<boolean> {
  if (!token.startsWith("ics_") || token.length > 100) return false;
  const c = cache.get(token);
  if (c && c.until > Date.now()) return c.ok;
  let ok = false;
  try {
    const res = await fetcher(gatewayUrl() + "/v1/session", { headers: { "x-api-key": token, accept: "application/json" }, signal: AbortSignal.timeout(8000) });
    if (res.ok) {
      const body: any = await res.json();
      ok = !config.insertCoin.gameSlug || String(body.gameSlug ?? "").toLowerCase() === config.insertCoin.gameSlug.toLowerCase();
    }
  } catch {
    return false; // InsertCoin injoignable : pas mis en cache, on réessaiera
  }
  if (cache.size > 5000) cache.clear();
  cache.set(token, { ok, until: Date.now() + (ok ? 60_000 : 10_000) });
  return ok;
}
