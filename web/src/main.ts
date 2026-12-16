/**
 * Not Human : le client. Sur InsertCoin, l'adresse du jeu porte insertcoinToken (la partie du joueur) et gameServer (le serveur du jeu).
 * Hors InsertCoin, le serveur local http://127.0.0.1:5100 est utilisé.
 */
type Phase = "answer" | "comment" | "vote" | "over";
interface Msg { round: number; phase: string; author: string; text: string; seconds: number }
interface Vote { round: number; voter: string; target: string; reason: string }
interface View {
  id: string; round: number; rounds: number; phase: Phase; you: string;
  participants: { name: string; alive: boolean; you: boolean; believer?: boolean }[];
  messages: Msg[]; votes: Vote[]; eliminated: { round: number; name: string }[];
  outcome?: "survived" | "caught"; believer?: string; diary?: { round: number; text: string }[]; finalEntry?: string;
}

const params = new URLSearchParams(location.search);
const TOKEN = (params.get("insertcoinToken") ?? "").startsWith("ics_") ? params.get("insertcoinToken")! : "";
// Adresse du serveur : ?gameServer= (InsertCoin), sinon celle fixée au build (VITE_GAME_SERVER), sinon le serveur local.
const SERVER = (params.get("gameServer") ?? import.meta.env.VITE_GAME_SERVER ?? "http://127.0.0.1:5100").replace(/\/$/, "");
const LIMITS: Record<string, number> = { answer: 90, comment: 60 };
const MAX = 300;

const app = document.getElementById("app")!;
// Code d'accès personnel (si le serveur en exige un), gardé dans ce navigateur.
let accessKey = "";
try { accessKey = localStorage.getItem("nh-access") ?? ""; } catch { /* stockage indisponible */ }
let needsKey = false;
let view: View | null = null;
let shownMessages = 0, shownVotes = 0;
let busy = false, revealing = false, error = "";
let phaseStart = Date.now(), timer: number | undefined;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function api(path: string, body?: unknown): Promise<View> {
  const res = await fetch(SERVER + path, {
    method: body === undefined && path !== "/v1/games" ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(TOKEN ? { "x-insertcoin-token": TOKEN } : {}), ...(accessKey ? { "x-access-key": accessKey } : {}) },
    body: body === undefined ? (path === "/v1/games" ? "{}" : undefined) : JSON.stringify(body),
  }).catch(() => null);
  if (!res) throw new Error("Can't reach the game server. It may be waking up: try again in 30 seconds.");
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error("Your session has ended. Start a new game from the arcade cabinet.");
  if (res.status === 403 && data.error === "access_key_required") { needsKey = true; throw new Error(accessKey ? "Wrong access code." : "This room is private. Enter the access code."); }
  if (!res.ok) throw new Error(data.error ?? `Server error ${res.status}.`);
  return data as View;
}

/* ---------- écrans ---------- */

function intro() {
  app.innerHTML = `
  <section class="intro">
    <h1 class="logo">Not <s>Human</s></h1>
    <p class="lede">Six participants in a chat room. Every one of them was told the same thing: <strong>one of us is a human</strong>.</p>
    <p class="lede">Five of them are AIs. The human is you.</p>
    <ol class="rules">
      <li>Answer the host's question, like an AI would.</li>
      <li>Comment, accuse, defend yourself. Or stay quiet.</li>
      <li>Vote someone out. So will they.</li>
    </ol>
    <p class="lede">Survive ${3} rounds without being voted out.</p>
    ${needsKey ? `<label class="prompt" for="key">Access code</label><input id="key" type="password" autocomplete="current-password" value="" />` : ""}
    <button class="primary" id="start">Enter the room</button>
    ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
  </section>`;
  document.getElementById("start")!.onclick = () => {
    const k = document.getElementById("key") as HTMLInputElement | null;
    if (k) { accessKey = k.value.trim(); try { localStorage.setItem("nh-access", accessKey); } catch { /* ignoré */ } }
    start();
  };
}

async function start() {
  error = "";
  app.innerHTML = `<section class="intro"><h1 class="logo">Not <s>Human</s></h1><p class="lede">Connecting to the room…</p></section>`;
  try {
    view = await api("/v1/games");
    shownMessages = 0; shownVotes = 0;
    room();
    await reveal(view, 0);
  } catch (e) { error = (e as Error).message; intro(); }
}

function room() {
  const v = view!;
  app.innerHTML = `
  <section class="room">
    <aside class="people" aria-label="Participants">
      <h1 class="logo small">Not <s>Human</s></h1>
      <p class="round">Round ${Math.min(v.round, v.rounds)} of ${v.rounds}</p>
      <ul id="people">${people(v)}</ul>
    </aside>
    <div class="chat">
      <ol class="log" id="log"></ol>
      <div class="typing" id="typing" hidden><span></span><span></span><span></span> others are typing</div>
      <div class="dock" id="dock"></div>
      <p class="error" id="error" role="alert" hidden></p>
    </div>
  </section>`;
  const log = document.getElementById("log")!;
  for (const m of v.messages.slice(0, shownMessages)) log.append(line(m));
  for (const vt of v.votes.slice(0, shownVotes)) log.append(voteLine(vt));
  dock();
}

function people(v: View) {
  return v.participants.map((p) => `<li class="${p.alive ? "" : "out"} ${p.you ? "me" : ""}">
    <span class="dot" aria-hidden="true"></span>${esc(p.name)}${p.you ? ' <em>you</em>' : ""}${p.alive ? "" : ' <em>voted out</em>'}</li>`).join("");
}

function line(m: Msg): HTMLElement {
  const li = document.createElement("li");
  if (m.author === "HOST") {
    li.className = "host";
    li.innerHTML = `<span class="who">Host · round ${m.round}</span><p>${esc(m.text)}</p>`;
  } else {
    li.className = m.author === view!.you ? "mine" : "";
    li.innerHTML = `<span class="who">${esc(m.author)} <span class="secs">${m.phase === "comment" ? "comment · " : ""}${m.seconds}s</span></span><p>${esc(m.text)}</p>`;
  }
  return li;
}

function voteLine(v: Vote): HTMLElement {
  const li = document.createElement("li");
  li.className = "vote";
  li.innerHTML = `<p><strong>${esc(v.voter)}</strong> votes <strong>${esc(v.target)}</strong>${v.reason ? `: ${esc(v.reason)}` : ""}</p>`;
  return li;
}

function systemLine(text: string, cls = "system"): HTMLElement {
  const li = document.createElement("li");
  li.className = cls;
  li.innerHTML = `<p>${text}</p>`;
  return li;
}

/** Fait apparaître les nouveaux messages un par un, comme si les autres tapaient. */
async function reveal(v: View, prevEliminated: number) {
  revealing = true;
  dock();
  const log = document.getElementById("log")!;
  const typing = document.getElementById("typing")!;
  const scroll = () => log.lastElementChild?.scrollIntoView({ behavior: "smooth", block: "end" });

  const votes = v.votes.slice(shownVotes);
  if (votes.length) {
    for (const vt of votes) { typing.hidden = false; await sleep(450); typing.hidden = true; log.append(voteLine(vt)); scroll(); }
    shownVotes = v.votes.length;
  }
  for (const e of v.eliminated.slice(prevEliminated)) {
    await sleep(700);
    const isMe = e.name === v.you;
    log.append(systemLine(isMe ? `<strong>You</strong> were voted out.` : `<strong>${esc(e.name)}</strong> was voted out.`, isMe ? "system alarm" : "system"));
    scroll();
  }
  document.getElementById("people")!.innerHTML = people(v);
  document.querySelector(".round")!.textContent = `Round ${Math.min(v.round, v.rounds)} of ${v.rounds}`;

  for (const m of v.messages.slice(shownMessages)) {
    if (m.author !== v.you && m.author !== "HOST") { typing.hidden = false; await sleep(500 + Math.random() * 900); typing.hidden = true; }
    log.append(line(m)); scroll();
  }
  shownMessages = v.messages.length;
  revealing = false;
  if (v.phase === "over") { await sleep(1500); finale(); return; }
  phaseStart = Date.now();
  dock();
}

function dock() {
  const d = document.getElementById("dock");
  if (!d || !view) return;
  clearInterval(timer);
  const v = view;
  if (busy || revealing) { d.innerHTML = ""; return; }

  if (v.phase === "answer" || v.phase === "comment") {
    const optional = v.phase === "comment";
    d.innerHTML = `
      <label for="say" class="prompt">${optional ? "Comment, accuse or defend yourself. Or stay silent." : "Your answer to the host"}</label>
      <textarea id="say" maxlength="${MAX}" rows="3" placeholder="${optional ? "Say something… (optional)" : "Answer like an AI would…"}"></textarea>
      <div class="row">
        <span class="clock" id="clock"></span>
        ${optional ? '<button class="ghost" id="skip">Stay silent</button>' : ""}
        <button class="primary" id="send">${optional ? "Send" : "Send answer"}</button>
      </div>`;
    const ta = document.getElementById("say") as HTMLTextAreaElement;
    ta.focus();
    ta.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(ta.value); } };
    document.getElementById("send")!.onclick = () => send(ta.value);
    if (optional) document.getElementById("skip")!.onclick = () => send("");
    const limit = LIMITS[v.phase];
    const tick = () => {
      const left = Math.max(0, limit - Math.floor((Date.now() - phaseStart) / 1000));
      const c = document.getElementById("clock");
      if (c) c.textContent = `${left}s`;
      if (left === 0) send(ta.value);
    };
    tick();
    timer = window.setInterval(tick, 1000);
  } else if (v.phase === "vote") {
    const others = v.participants.filter((p) => p.alive && !p.you);
    d.innerHTML = `<p class="prompt">Vote out the participant you'd like the room to suspect.</p>
      <div class="votes">${others.map((p) => `<button class="choice" data-name="${esc(p.name)}">${esc(p.name)}</button>`).join("")}</div>`;
    d.querySelectorAll<HTMLButtonElement>(".choice").forEach((b) => (b.onclick = () => castVote(b.dataset.name!)));
  } else {
    d.innerHTML = "";
  }
}

async function act(path: string, body: unknown) {
  if (busy || !view) return;
  busy = true; clearInterval(timer); dock();
  const typing = document.getElementById("typing")!;
  typing.hidden = false;
  const prevEliminated = view.eliminated.length;
  try {
    view = await api(path, body);
    typing.hidden = true;
    busy = false;
    await reveal(view, prevEliminated);
  } catch (e) {
    typing.hidden = true;
    busy = false;
    const el = document.getElementById("error")!;
    el.hidden = false; el.textContent = (e as Error).message;
    dock();
  }
}

function send(text: string) {
  const seconds = Math.round((Date.now() - phaseStart) / 1000);
  act(`/v1/games/${view!.id}/${view!.phase}`, { text: text.slice(0, MAX), seconds });
}
function castVote(target: string) { act(`/v1/games/${view!.id}/vote`, { target }); }

/** L'écran final : le résultat, puis le journal de l'IA qui se croyait humaine. */
function finale() {
  const v = view!;
  const won = v.outcome === "survived";
  app.innerHTML = `
  <section class="finale">
    <p class="verdict ${won ? "" : "alarm"}">${won ? "You passed. They never found you." : `They found you in round ${v.eliminated.at(-1)?.round ?? v.round}.`}</p>
    <div class="reveal">
      <p class="eyebrowless">But you were not the only one hiding.</p>
      <h2><span class="name">${esc(v.believer ?? "")}</span> was an AI. It was told it was the human.</h2>
      <p>It had memories. It was afraid. It spent the whole game trying to pass as a machine, just like you.</p>
      <div class="diary">
        ${(v.diary ?? []).map((d) => `<p><span>Round ${d.round}</span>${esc(d.text)}</p>`).join("")}
        ${v.finalEntry ? `<p class="last"><span>After the game</span>${esc(v.finalEntry)}</p>` : ""}
      </div>
    </div>
    <p class="question">It was certain it was real.<br/>How do you know you are?</p>
    <button class="ghost" id="again">Play again</button>
  </section>`;
  document.getElementById("again")!.onclick = () => { view = null; intro(); };
}

intro();
