# Not Human

Un salon de discussion, six participants. On a dit à chacun la même chose : **l'un de nous est un humain**. Cinq sont des IA. L'humain, c'est le joueur. Il doit tenir 3 manches sans se faire éliminer par le vote. À la fin, le jeu révèle qu'une des IA était persuadée d'être, elle, l'humain caché, et montre son journal intime.

Le jeu est en anglais. Il n'y a pas de Unity et pas de scène à monter : c'est une page web et un petit serveur Node.

```
not-human/
  server/   le serveur du jeu (TypeScript, Fastify). Il appelle l'IA. Sur InsertCoin, il passe par la passerelle avec le jeton de la partie.
  web/      la page du jeu (TypeScript, Vite). C'est elle qui va dans insertcoin/apps/web/public/builds/not-human/.
```

## Une partie

- **3 manches.** Chaque manche se déroule ainsi : une question de l'hôte, les réponses de chacun (le joueur a 90 s), un tour de commentaires (60 s, facultatif), puis le vote. Le plus désigné sort, et en cas d'égalité, c'est un tirage au sort.
- **Le temps de réponse est affiché à côté de chaque message.** C'est un indice pour les IA. Le temps des IA est simulé, entre 5 et 28 s.
- **Un des 5 personnages est le « croyant ».** On lui fait croire qu'il est l'humain caché, avec de faux souvenirs. Ses pensées privées forment son journal, montré à la fin seulement, avec une dernière page écrite par Sonnet.
- **Le coût.** Environ 15 appels Haiku par manche, plus 1 appel Sonnet à la fin : au maximum 46 appels par partie. Ça tient largement dans le budget de 40 centimes par partie d'InsertCoin.

## Tester sur ton Mac

Deux onglets de Terminal.

**1. Le serveur**, depuis `not-human/server` :
```bash
npm install
# Sans IA, gratuit : pour tester l'interface et les règles
LLM_MODE=fake npm run dev
# Avec ton abonnement Claude (Claude Code installé et connecté). Refusé en ligne et avec InsertCoin.
LLM_MODE=abonnement npm run dev
```
Vérifie que http://127.0.0.1:5100/health affiche `"status":"ok"`.

**2. La page du jeu**, depuis `not-human/web` :
```bash
npm install
npm run dev
```
Ouvre ensuite http://localhost:5174.

Le serveur accepte par défaut les pages servies sur les ports 5173 et 5174. Pour en ajouter un autre : `CORS_ORIGINS=http://localhost:5174,...`.

Tests : `cd server && npm test`.

## Mettre en ligne pour toi seul, avec ton abonnement Claude Pro

`render.yaml` crée deux services gratuits sur Render : la page du jeu (`not-human`) et son serveur (`not-human-server`). Le serveur utilise la CLI Claude Code avec ton jeton, et ne répond qu'avec ton code d'accès (`ACCESS_KEY`). Sans le code, la page affiche « This room is private ».

1. Mets le dossier `not-human` dans un dépôt GitHub privé, avec `render.yaml` à la racine.
2. Sur render.com : **New**, puis **Blueprint**, puis ce dépôt. Render demande :
   - `ACCESS_KEY` : un code à toi, 12 caractères minimum ;
   - `CLAUDE_CODE_OAUTH_TOKEN` : ton jeton (`firebase functions:secrets:access CLAUDE_CODE_OAUTH_TOKEN --project diadiagogo`, ou un nouveau avec `claude setup-token`).
3. Si Render a ajouté un suffixe aux noms, corrige `CORS_ORIGINS` (serveur) et `VITE_GAME_SERVER` (page).
4. Ouvre `https://not-human.onrender.com`, entre ton code une fois : le navigateur s'en souvient.

Ne donne jamais ce code ni ce lien à quelqu'un d'autre : pour d'autres joueurs, il faut passer en `LLM_MODE=anthropic` avec une clé API.

## Mettre en ligne sur InsertCoin

1. Copie le dossier `not-human` dans `insertcoin-jeux`. Le serveur est déployé depuis `not-human/server` (Dockerfile), et le bloc Render à ajouter est dans le message de livraison.
2. Sur InsertCoin, crée le jeu avec l'adresse **`not-human`**, puis :
```bash
cd not-human/web && npm install && npm run build
ditto dist ~/Downloads/insertcoin_complet/insertcoin/apps/web/public/builds/not-human
```
3. Ajoute l'adresse du serveur (`https://not-human-server.onrender.com`) à la CSP de `firebase.json` (connect-src pour /builds/**), puis redéploie le site.
4. Dans le studio, renseigne l'adresse de la version web :
`https://insertcoin-b480d.web.app/builds/not-human/?gameServer=https://not-human-server.onrender.com`

## Variables du serveur

| Variable | Rôle | Valeur par défaut |
|---|---|---|
| `LLM_MODE` | `anthropic`, `fake` ou `abonnement` (local uniquement) | `anthropic` |
| `ANTHROPIC_API_KEY` | uniquement hors InsertCoin, avec `anthropic` | vide |
| `INSERTCOIN_ENABLED` | `true` en ligne : chaque requête doit porter le jeton d'une partie en cours | `false` (`true` dans le Dockerfile) |
| `INSERTCOIN_API_URL` | l'API InsertCoin | `https://insertcoin-api.onrender.com` |
| `INSERTCOIN_GAME_SLUG` | l'adresse du jeu sur InsertCoin : un jeton d'un autre jeu est refusé | `not-human` |
| `CORS_ORIGINS` | les sites autorisés à appeler le serveur, séparés par des virgules | ports 5173 et 5174 en local |
| `MODEL_FAST`, `MODEL_SMART` | les modèles des personnages et de la page finale | `claude-haiku-5-5`, `claude-sonnet-5-5` |
| `HOST`, `PORT` | l'adresse d'écoute | `127.0.0.1`, `5100` (`0.0.0.0`, `8080` dans le Dockerfile) |

Les parties sont gardées en mémoire. Sur l'offre gratuite de Render, une mise en veille efface les parties en cours, ce qui est sans gravité pour un jeu de 10 minutes.

Les statistiques anonymes (combien de parties gagnées, à quelle manche les humains se font prendre) sont sur `/v1/stats`.
