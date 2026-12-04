"use strict";

const byId = (id) => document.getElementById(id);
const number = new Intl.NumberFormat("pt-BR");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const DAY = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });
const LIFE_LIMIT = 3;
const MAX_DEADLINE = 3000;
const MIN_DEADLINE = 1600;
const WAVE_LENGTH = 19000;
const SLOT_COUNT = 6;
const STORAGE = "cloudforge-forja-v1";
const VISIBLE_QUEUE = 5;
const screens = ["start", "playfield", "end"];

function dayKey() {
  return DAY.format(new Date());
}
function displayDay(key) {
  return key.split("-").reverse().join("/");
}
function setDate(element, key) {
  element.dateTime = key;
  element.textContent = displayDay(key);
}
function readStorage(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(STORAGE + ":" + key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function writeStorage(key, value) {
  try {
    localStorage.setItem(STORAGE + ":" + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
function rng(seed) {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function range(random, min, max) {
  return min + random() * (max - min);
}
function pick(random, items) {
  return items[Math.floor(random() * items.length)];
}
function pad(value, length = 2) {
  return String(value).padStart(length, "0");
}
function setText(element, value) {
  if (element.textContent !== String(value)) element.textContent = value;
}

const ui = Object.fromEntries([
  "hero", "end-art", "score", "combo", "completed", "lives", "queue-count", "stage", "task-name",
  "deadline", "event", "route-label", "arena", "pause-dialog", "rank-dialog",
  "daily-date", "end-date", "final-score", "best", "max-combo", "final-completed",
  "score-form", "nickname", "save-status", "copy-status", "share-text", "end-board", "start-board"
].map((id) => [id, byId(id)]));
const area = byId("game-canvas");
const forgeCanvas = byId("forge-3d");
let forge;
const serverViews = Array.from({ length: SLOT_COUNT }, (_, index) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "server";
  button.innerHTML = '<span class="server-top"><strong></strong><kbd aria-hidden="true"></kbd></span><canvas aria-hidden="true"></canvas><span class="server-state"></span>';
  button.querySelector("strong").textContent = "S" + pad(index + 1);
  button.querySelector("kbd").textContent = index + 1;
  const state = button.querySelector(".server-state");
  const pop = document.createElement("span");
  pop.className = "point-pop";
  pop.setAttribute("aria-hidden", "true");
  button.append(pop);
  const canvas = button.querySelector("canvas");
  button.addEventListener("click", () => dispatch(index));
  byId("servers").append(button);
  return { button, state, canvas, pop };
});

let currentScreen = "start";
let run;
let previousFrame = performance.now();
let frameId = 0;
let lastPauseFocus;
let muted = readStorage("muted", false) === true;
let audio;
let mix;
const samplePaths = {
  forge: "bigorna-acerto.ogg", combo: "bigorna-combo.mp3",
  health: "erro-buzz.ogg", timeout: "erro-crack.ogg",
  join: "whoosh.ogg", tick: "tick.ogg", end: "game-over.ogg"
};
const samples = new Map();
let samplesRequested = false;
function loadSamples() {
  if (samplesRequested) return;
  samplesRequested = true;
  for (const [name, file] of Object.entries(samplePaths)) {
    fetch("sons/" + file).then((response) => {
      if (!response.ok) throw new Error("Som indisponível");
      return response.arrayBuffer();
    }).then((bytes) => audio.decodeAudioData(bytes))
      .then((buffer) => samples.set(name, buffer)).catch(() => {});
  }
}
function sample(name, volume, rate = 1, delay = 0) {
  const buffer = samples.get(name);
  if (!buffer) return false;
  const source = audio.createBufferSource();
  const gain = audio.createGain();
  source.buffer = buffer;
  source.playbackRate.value = rate;
  gain.gain.value = volume;
  source.connect(gain);
  gain.connect(mix);
  source.start(audio.currentTime + delay);
  return true;
}

function syncSound() {
  byId("sound").setAttribute("aria-pressed", String(!muted));
  byId("sound-state").textContent = muted ? "Desligado" : "Ligado";
  if (mix) mix.gain.value = muted ? 0 : .52;
}
function enableAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext;
  if (muted || !Audio) return;
  try {
    if (!audio) {
      audio = new Audio();
      mix = audio.createGain();
      mix.connect(audio.destination);
      syncSound();
      loadSamples();
    }
    if (audio.state === "suspended") audio.resume().catch(() => {});
  } catch {
    audio = undefined;
  }
}
function tone(now, from, to, length, volume, type = "sine") {
  const osc = audio.createOscillator();
  const envelope = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, now);
  osc.frequency.exponentialRampToValueAtTime(to, now + length);
  envelope.gain.setValueAtTime(.001, now);
  envelope.gain.exponentialRampToValueAtTime(volume, now + .007);
  envelope.gain.exponentialRampToValueAtTime(.001, now + length);
  osc.connect(envelope);
  envelope.connect(mix);
  osc.start(now);
  osc.stop(now + length);
}
function sound(kind, streak = 0) {
  if (muted || !audio || audio.state !== "running") return;
  const now = audio.currentTime;
  if (kind === "forge") {
    const pitch = Math.min(1.28, .96 + streak * .025) + (Math.random() - .5) * .035;
    const impactDelay = forge && !reduced.matches ? .32 : 0;
    if (streak && streak % 5 === 0) sample("combo", .12, 1, impactDelay + .09);
    if (sample("forge", .23, pitch, impactDelay)) return;
    tone(now, 210, 75, .12, .15, "triangle");
    tone(now + .027, 1040 * pitch, 866 * pitch, .17, .055);
    tone(now + .031, 1645 * pitch, 1580 * pitch, .14, .041);
  } else if (kind === "health" || kind === "timeout") {
    if (sample(kind, kind === "timeout" ? .31 : .23)) return;
    tone(now, 146, 59, .27, .18, "triangle");
    tone(now + .04, 94, 52, .2, .065, "sawtooth");
  } else if (kind === "tick") {
    if (!sample(kind, .085, 1.02)) tone(now, 450, 345, .035, .045, "triangle");
  } else if (kind === "end") {
    if (!sample(kind, .28, 1, .15)) tone(now + .13, 245, 82, .29, .075, "triangle");
  } else {
    if (sample("join", .15)) return;
    tone(now, 426, 625, .12, .043, "triangle");
    tone(now + .075, 615, 780, .16, .037);
  }
}
byId("sound").addEventListener("click", () => {
  muted = !muted;
  writeStorage("muted", muted);
  syncSound();
  enableAudio();
  if (!muted) sound("join");
});
syncSound();

function show(screen) {
  currentScreen = screen;
  document.body.dataset.screen = screen;
  for (const name of screens) byId(name).hidden = name !== screen;
  if (screen === "playfield") byId("game-title").focus();
  if (screen === "end") byId("end-title").focus();
  scheduleFrame();
}
function begin(mode) {
  enableAudio();
  const day = dayKey();
  const seed = mode === "daily" ? day : day + "-" + Math.random();
  run = {
    mode, day, now: 0, timing: rng(seed + ":arrival"), health: rng(seed + ":health"),
    naming: rng(seed + ":naming"), queue: [], sequence: 0, nextSpawn: 0,
    nextFault: 4600, nextChange: 8800, cursor: 0, lastServer: -1, stage: 1, lives: LIFE_LIMIT,
    nextRush: 15700, rushUntil: 0, rushLeft: 0,
    score: 0, streak: 0, maxCombo: 0, completed: 0, misses: [],
    paused: false, saved: false, event: "", tone: "", eventUntil: 0,
    servers: Array.from({ length: SLOT_COUNT }, (_, i) => ({
      registered: i < 4, faultUntil: 0, relapseAt: Infinity, relapseUntil: 0, hitUntil: 0, joinUntil: 0
    })),
    particles: [], flight: [], bursts: [], lastDispatchAt: -Infinity, nextTick: 0
  };
  spawn();
  previousFrame = performance.now();
  show("playfield");
  syncHud();
  if (forge === undefined) {
    forge = window.CloudForgeArena3D?.create(forgeCanvas, scheduleFrame) ?? null;
    ui.arena.dataset.webgl = String(Boolean(forge));
  }
  drawGame();
  previousFrame = performance.now();
  sound("join");
}
function unhealthy(server, now = run.now) {
  return server.faultUntil > now || (server.relapseAt <= now && server.relapseUntil > now);
}
function stageAt(now) {
  return 1 + Math.floor(now / WAVE_LENGTH);
}
function taskDeadline(now) {
  return Math.max(MIN_DEADLINE, MAX_DEADLINE - (stageAt(now) - 1) * 230);
}
function nextServer({ includeUnhealthy = false } = {}) {
  for (let offset = 0; offset < SLOT_COUNT; offset += 1) {
    const index = (run.cursor + offset) % SLOT_COUNT;
    const server = run.servers[index];
    if (server.registered && (includeUnhealthy || !unhealthy(server))) return index;
  }
  return -1;
}
function multiplier(streak) {
  return Math.min(8, 1 + Math.floor(streak / 3));
}
function message(text, tone = "", duration = 1850) {
  run.event = text;
  run.tone = tone;
  run.eventUntil = run.now + duration;
}
function spawn() {
  const pace = Math.max(290, 1010 - run.nextSpawn * .013);
  const stage = stageAt(run.nextSpawn);
  const rushing = run.rushLeft > 0;
  const burst = rushing || run.timing() < Math.min(.40, stage * .06);
  run.sequence += 1;
  const limit = taskDeadline(run.nextSpawn);
  run.queue.push({ id: run.sequence, born: run.nextSpawn, limit, expires: run.nextSpawn + limit });
  if (rushing) run.rushLeft -= 1;
  run.nextSpawn += burst ? range(run.timing, rushing ? 165 : 195, rushing ? 260 : 370) : pace * range(run.timing, .76, 1.23);
}
function scheduleFault(at) {
  const options = run.servers.map((server, index) => ({ server, index }))
    .filter(({ server }) => server.registered && !unhealthy(server, at) && server.relapseUntil <= at);
  const unavailable = run.servers.filter((server) => server.registered && (unhealthy(server, at) || server.relapseUntil > at)).length;
  if (options.length > 2 && unavailable < 2) {
    const { server, index } = pick(run.health, options);
    server.faultUntil = at + range(run.health, 1150, Math.min(3850, 2200 + stageAt(at) * 260));
    if (stageAt(at) >= 2 && run.health() < .35) {
      server.relapseAt = server.faultUntil + range(run.health, 560, 990);
      server.relapseUntil = server.relapseAt + range(run.health, 770, 1510);
    }
    if (run.eventUntil <= at) message("Health check: S" + pad(index + 1) + " em falha.", "bad");
  }
  run.nextFault = at + Math.max(450, 2350 - at * .014) * range(run.health, .76, 1.24);
}
function changeRegistry(at) {
  const available = run.servers.map((server, index) => ({ server, index }));
  const absent = available.filter(({ server }) => !server.registered);
  const active = available.filter(({ server }) => server.registered);
  const join = absent.length > 0 && (active.length === 4 || run.naming() < .65);
  if (join) {
    const { server, index } = pick(run.naming, absent);
    server.registered = true;
    server.faultUntil = 0;
    server.relapseAt = Infinity;
    server.relapseUntil = 0;
    server.joinUntil = at + 420;
    message("S" + pad(index + 1) + " entrou na rede.", "good");
    sound("join");
  } else if (active.length > 4) {
    const safe = active.filter(({ server }) => unhealthy(server, at) || active.filter(({ server: other }) => !unhealthy(other, at)).length > 2);
    const choice = pick(run.naming, safe);
    if (choice) {
      choice.server.registered = false;
      choice.server.faultUntil = 0;
      choice.server.relapseAt = Infinity;
      choice.server.relapseUntil = 0;
      choice.server.hitUntil = 0;
      message("S" + pad(choice.index + 1) + " saiu da rede.");
    }
  }
  run.nextChange = at + range(run.naming, 6500, 10000);
}
function lose(kind, index) {
  run.lives -= 1;
  run.streak = 0;
  run.misses.push(kind === "timeout" ? "⏱️" : "💥");
  if (kind === "timeout") {
    message("Prazo vencido · −1 vida", "bad");
  } else {
    message("S" + pad(index + 1) + " em falha · −1 vida", "bad");
  }
  run.shakeUntil = run.now + 225;
  run.bursts.push({ at: run.now, good: false });
  particles(8, false);
  sound(kind);
  if (run.lives <= 0) finish();
}
function advance(amount) {
  run.now += amount;
  run.stage = stageAt(run.now);
  if (run.streak && run.now - run.lastDispatchAt > 3500) {
    run.streak = 0;
    message("Combo esfriou");
  }
  while (true) {
    const soonest = run.queue.reduce((earliest, task) => !earliest || task.expires < earliest.expires ? task : earliest, null);
    const expiry = soonest?.expires ?? Infinity;
    const next = Math.min(expiry, run.nextSpawn, run.nextFault, run.nextChange, run.nextRush);
    if (next > run.now) break;
    if (next === expiry) {
      run.queue.splice(run.queue.indexOf(soonest), 1);
      lose("timeout");
      if (currentScreen !== "playfield") return;
    } else if (next === run.nextSpawn) {
      spawn();
    } else if (next === run.nextFault) {
      scheduleFault(next);
    } else if (next === run.nextRush) {
      run.rushLeft = Math.min(9, 4 + stageAt(next));
      run.rushUntil = next + 2100;
      run.nextRush = next + WAVE_LENGTH;
      run.nextSpawn = Math.min(run.nextSpawn, next);
      message("Pico de carga · prepare-se", "good", 2200);
    } else {
      changeRegistry(next);
    }
  }
}
function advanceTo(now) {
  const elapsed = Math.max(0, now - previousFrame);
  previousFrame = Math.max(now, previousFrame);
  if (currentScreen === "playfield" && !run.paused) advance(elapsed);
}
function dispatch(index) {
  if (currentScreen !== "playfield" || run.paused) return;
  enableAudio();
  advanceTo(performance.now());
  if (currentScreen !== "playfield") return;
  const next = nextServer();
  const assisted = index === undefined;
  if (assisted) index = nextServer({ includeUnhealthy: true });
  const server = run.servers[index];
  if (!run.queue.length || !server?.registered) return;
  if (run.now - run.lastDispatchAt < 48) return;
  run.lastDispatchAt = run.now;
  const task = run.queue.shift();
  if (unhealthy(server)) {
    lose("health", index);
    syncHud();
    return;
  }
  run.cursor = (index + 1) % SLOT_COUNT;
  run.lastServer = index;
  const inOrder = index === next;
  run.streak = inOrder ? run.streak + 1 : 0;
  run.maxCombo = Math.max(run.maxCombo, run.streak);
  run.completed += 1;
  const speedBonus = Math.max(0, 60 - Math.floor((run.now - task.born) / 30));
  const precisionBonus = !assisted && inOrder ? 30 : 0;
  const earned = (100 + speedBonus + precisionBonus) * multiplier(run.streak);
  run.score += earned;
  server.hitUntil = run.now + 210;
  run.flight.push({ at: run.now, index, points: earned });
  if (!inOrder) message("Fora da ordem · combo zerado");
  else if (run.streak % 3 === 0) message("Combo ×" + multiplier(run.streak) + " · +" + number.format(earned), "good");
  else if (run.eventUntil <= run.now || run.tone === "good") message("+" + number.format(earned) + " pontos", "good", 850);
  if (!forge) particles(16, true);
  if (!reduced.matches) {
    ui.score.animate([{ transform: "scale(1.10)", color: "#c6cfff" }, { transform: "scale(1)" }], { duration: 175, easing: "ease-out" });
    const pop = serverViews[index].pop;
    pop.textContent = "+" + number.format(earned);
    for (const animation of pop.getAnimations()) animation.cancel();
    pop.animate([{ translate: "0 5px", opacity: 0 }, { translate: "0 0", opacity: 1, offset: .18 }, { translate: "0 -23px", opacity: 0 }], { duration: 435, delay: forge ? 345 : 0, easing: "cubic-bezier(.2,.7,.32,1)" });
  }
  sound("forge", run.streak);
  syncHud();
}
function syncHud() {
  if (!run) return;
  setText(ui.score, number.format(run.score));
  setText(ui.combo, "×" + multiplier(run.streak));
  setText(ui.completed, number.format(run.completed));
  setText(ui.lives, "♥".repeat(run.lives) + "♡".repeat(LIFE_LIMIT - run.lives));
  ui.lives.setAttribute("aria-label", run.lives + " de 3 vidas");
  setText(ui["queue-count"], run.queue.length);
  setText(ui.stage, run.rushUntil > run.now ? pad(run.stage) + " · Pico" : pad(run.stage));
  const task = run.queue[0];
  const remaining = task ? Math.max(0, task.expires - run.now) : 0;
  setText(ui["task-name"], task ? "Lingote " + pad(task.id, 3) : "Aguardando lingote");
  setText(ui.deadline, task ? (Math.ceil(remaining / 100) / 10).toFixed(1).replace(".", ",") + " s" : "");
  ui.deadline.parentElement.dataset.urgent = String(Boolean(task && remaining < 850));
  const guided = run.stage <= 3;
  const next = guided ? nextServer() : -1;
  let route = "Rodízio ativo";
  if (guided) {
    const strictNext = nextServer({ includeUnhealthy: true });
    if (strictNext < 0) route = "Aguardando servidor";
    else if (strictNext !== next) route = "Na vez: S" + pad(strictNext + 1) + " em falha";
    else route = "Próxima: S" + pad(next + 1);
  } else if (run.lastServer >= 0) {
    route = "Última: S" + pad(run.lastServer + 1) + " ↻";
  }
  setText(ui["route-label"], route);
  if (!run.paused && task && remaining < 1000 && run.now >= run.nextTick) {
    sound("tick");
    run.nextTick = run.now + (remaining < 400 ? 150 : 250);
  }
  if (run.eventUntil > run.now) {
    setText(ui.event, run.event);
    ui.event.dataset.tone = run.tone;
  } else {
    setText(ui.event, "");
    ui.event.dataset.tone = "";
  }
  ui.arena.dataset.shake = String(run.shakeUntil > run.now);
  run.servers.forEach((server, i) => {
    const { button, state } = serverViews[i];
    const status = !server.registered ? "absent" : unhealthy(server) ? "unhealthy" : "healthy";
    const label = status === "absent" ? "Sem registro" : status === "unhealthy" ? "Em falha" : guided && i === next ? "Próxima" : "Saudável";
    button.disabled = !server.registered;
    button.dataset.state = status;
    button.dataset.next = String(guided && i === next);
    button.dataset.hit = String(server.hitUntil > run.now);
    button.dataset.join = String(server.joinUntil > run.now);
    setText(state, label);
    button.setAttribute("aria-label", "Servidor " + (i + 1) + ", " + label);
  });
}

function boardKey(mode, day) {
  return mode === "daily" ? "daily:" + day : "practice";
}
function getBoard(mode, day) {
  const data = readStorage(boardKey(mode, day), []);
  return Array.isArray(data) ? data.filter((entry) => entry && /^[A-Z]{3}$/.test(entry.nick) && Number.isFinite(entry.score)) : [];
}
function drawBoard(element, mode, day) {
  const entries = getBoard(mode, day);
  const list = document.createElement(entries.length ? "ol" : "p");
  list.className = entries.length ? "board" : "board-empty";
  if (!entries.length) list.textContent = "Ainda não há pontuações.";
  entries.forEach((entry, i) => {
    const row = document.createElement("li");
    const rank = document.createElement("span");
    const name = document.createElement("span");
    const score = document.createElement("strong");
    rank.className = "board-pos";
    rank.textContent = pad(i + 1);
    name.textContent = entry.nick;
    score.textContent = number.format(entry.score);
    row.append(rank, name, score);
    list.append(row);
  });
  element.replaceChildren(list);
}
function finish() {
  sound("end");
  const bestKey = "best:" + boardKey(run.mode, run.day);
  const best = Math.max(run.score, Number(readStorage(bestKey, 0)) || 0);
  writeStorage(bestKey, best);
  setDate(ui["end-date"], run.day);
  setText(byId("end-mode"), run.mode === "daily" ? "Desafio do dia" : "Jogo livre");
  setText(byId("best-label"), run.mode === "daily" ? "Recorde do dia" : "Recorde local");
  setText(byId("rank-description"), run.mode === "daily" ? "Os 10 melhores turnos de hoje neste navegador." : "Os 10 melhores turnos em jogo livre neste navegador.");
  setText(ui["final-score"], number.format(run.score));
  setText(ui.best, number.format(best));
  setText(ui["max-combo"], run.maxCombo + " seguidos");
  setText(ui["final-completed"], number.format(run.completed));
  ui.nickname.value = readStorage("nick", "");
  ui["score-form"].hidden = false;
  ui["share-text"].hidden = true;
  setText(ui["save-status"], "");
  setText(ui["copy-status"], "");
  drawBoard(ui["end-board"], run.mode, run.day);
  show("end");
}
ui["score-form"].addEventListener("submit", (event) => {
  event.preventDefault();
  if (!run || run.saved) return;
  const nick = ui.nickname.value.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(nick)) return;
  const board = getBoard(run.mode, run.day);
  const entry = { nick, score: run.score, combo: run.maxCombo };
  board.push(entry);
  board.sort((a, b) => (b.score - a.score) || (b.combo - a.combo));
  const top = board.slice(0, 10);
  if (!writeStorage(boardKey(run.mode, run.day), top)) {
    setText(ui["save-status"], "O navegador não permitiu salvar o placar.");
    return;
  }
  writeStorage("nick", nick);
  run.saved = true;
  ui["score-form"].hidden = true;
  setText(ui["save-status"], top.includes(entry) ? "Pontuação salva." : "Este turno ficou fora dos 10 primeiros.");
  drawBoard(ui["end-board"], run.mode, run.day);
});
byId("share").addEventListener("click", async () => {
  const mode = run.mode === "daily" ? "Desafio do dia" : "Jogo livre";
  const result = [
    "☁️ Forja em Rodízio · " + mode + " · " + displayDay(run.day),
    "⚒️ " + number.format(run.score) + " pontos · 🔥 Combo máx. " + run.maxCombo,
    "🧱 " + run.completed + " forjados · " + run.misses.join("")
  ].join("\n");
  try {
    await navigator.clipboard.writeText(result);
    setText(ui["copy-status"], "Resultado copiado.");
  } catch {
    ui["share-text"].value = result;
    ui["share-text"].hidden = false;
    ui["share-text"].focus();
    ui["share-text"].select();
    setText(ui["copy-status"], "Selecione e copie o resultado.");
  }
});
function pause() {
  if (currentScreen !== "playfield" || run.paused) return;
  // Freeze at the last rendered instant when focus leaves the page.
  run.paused = true;
  lastPauseFocus = document.activeElement;
  ui["pause-dialog"].showModal();
}
function resume() {
  if (!run?.paused) return;
  enableAudio();
  run.paused = false;
  previousFrame = performance.now();
  if (ui["pause-dialog"].open) ui["pause-dialog"].close();
  lastPauseFocus?.focus();
  scheduleFrame();
}
byId("play").addEventListener("click", () => begin("free"));
byId("play-daily").addEventListener("click", () => begin("daily"));
byId("replay").addEventListener("click", () => begin(run.mode));
byId("pause").addEventListener("click", pause);
byId("resume").addEventListener("click", resume);
byId("auto").addEventListener("click", () => dispatch());
byId("open-rank").addEventListener("click", () => {
  drawBoard(ui["start-board"], "daily", dayKey());
  ui["rank-dialog"].showModal();
});
byId("open-help").addEventListener("click", () => byId("help-dialog").showModal());
ui["pause-dialog"].addEventListener("cancel", (event) => {
  event.preventDefault();
  resume();
});
window.addEventListener("blur", pause);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) pause();
});
window.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.repeat) {
    if (currentScreen === "playfield" && !run.paused && event.code === "Space") event.preventDefault();
    return;
  }
  if (currentScreen !== "playfield") {
    if (!["ArrowUp", "ArrowDown"].includes(event.key) || document.querySelector("dialog[open]")) return;
    if (event.target.closest("input, textarea")) return;
    const selectors = currentScreen === "start" ? ".start-actions" : ".end-actions";
    const items = [...document.querySelectorAll(selectors + " :is(button, a)")];
    const current = items.indexOf(document.activeElement);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const next = current < 0 ? (delta > 0 ? 0 : items.length - 1) : (current + delta + items.length) % items.length;
    items[next].focus();
    event.preventDefault();
    return;
  }
  if (run.paused) return;
  if (event.code === "Space") {
    event.preventDefault();
    dispatch();
  } else if (/^[1-6]$/.test(event.key)) {
    event.preventDefault();
    dispatch(Number(event.key) - 1);
  } else if (event.code === "Escape" || event.code === "KeyP") {
    event.preventDefault();
    pause();
  }
});
setDate(ui["daily-date"], dayKey());



const sky = new Image();
const iron = new Image();
const backdrops = new WeakMap();
const canvases = new WeakMap();
const artRandom = rng("cloudforge:art");
const stars = Array.from({ length: 105 }, () => [artRandom(), artRandom(), artRandom()]);
const clouds = Array.from({ length: 22 }, (_, i) => [artRandom(), i / 30 + .21, range(artRandom, .14, .36)]);
const grain = document.createElement("canvas");
grain.width = grain.height = 160;
const grainCtx = grain.getContext("2d");
const grainData = grainCtx.createImageData(160, 160);
for (let i = 0; i < grainData.data.length; i += 4) {
  const color = artRandom() > .5 ? 255 : 0;
  grainData.data.set([color, color, color, artRandom() * 14], i);
}
grainCtx.putImageData(grainData, 0, 0);

function surface(canvas) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return null;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const cached = canvases.get(canvas);
  if (cached?.width === width && cached.height === height && cached.dpr === dpr) return cached;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  const next = { ctx, width, height, dpr, icon: "" };
  canvases.set(canvas, next);
  return next;
}
function bloom(ctx, x, y, rx, ry, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  glow.addColorStop(0, color);
  glow.addColorStop(1, "transparent");
  ctx.fillStyle = glow;
  ctx.fillRect(-1, -1, 2, 2);
  ctx.restore();
}
function backdrop(canvas, width, height, dpr, hero) {
  const cached = backdrops.get(canvas);
  if (cached?.width === width && cached.height === height && cached.dpr === dpr && cached.sky === sky.complete) return cached.canvas;
  const layer = document.createElement("canvas");
  const ctx = layer.getContext("2d");
  layer.width = Math.round(width * dpr);
  layer.height = Math.round(height * dpr);
  ctx.scale(dpr, dpr);
  const base = ctx.createLinearGradient(0, 0, 0, height);
  base.addColorStop(0, "#10132e");
  base.addColorStop(.6, hero ? "#343d85" : "#28336d");
  base.addColorStop(1, "#11152b");
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);
  if (sky.naturalWidth) {
    const factor = Math.max(width / sky.width, height / sky.height);
    ctx.globalCompositeOperation = "soft-light";
    ctx.globalAlpha = .82;
    ctx.drawImage(sky, (width - sky.width * factor) / 2, (height - sky.height * factor) / 2, sky.width * factor, sky.height * factor);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }
  for (const [x, y, size] of clouds) bloom(ctx, x * width, y * height, width * size, height * size * .30, "#9da9ff27");
  for (const [x, y, size] of stars) {
    ctx.fillStyle = size > .9 ? "#e4e4ff91" : "#e4e4ff44";
    ctx.fillRect(x * width, y * height * .85, size > .94 ? 2 : 1, size > .94 ? 2 : 1);
  }
  const edge = ctx.createRadialGradient(width / 2, height / 2, height * .18, width / 2, height / 2, Math.max(width, height) * .69);
  edge.addColorStop(0, "transparent");
  edge.addColorStop(1, "#070a1ad9");
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = ctx.createPattern(grain, "repeat");
  ctx.fillRect(0, 0, width, height);
  backdrops.set(canvas, { canvas: layer, width, height, dpr, sky: sky.complete });
  return layer;
}
function polygon(ctx, points, fill, line) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (line) {
    ctx.strokeStyle = line;
    ctx.lineWidth = .9;
    ctx.stroke();
  }
}
const anvilFace = [[-82,-32], [64,-32], [64,-18], [45,-16], [25,-9], [17,3], [17,18], [32,28], [34,40], [-35,40], [-35,28], [-20,17], [-20,5], [-33,-6], [-53,-11], [-70,-20]];
function anvil(ctx, x, y, scale, state, active) {
  const broken = state === "unhealthy";
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  bloom(ctx, 0, 43, 76, 13, "#06071ac0");
  const steel = ctx.createLinearGradient(-20, -40, 33, 44);
  steel.addColorStop(0, broken ? "#984e5a" : "#8994bb");
  steel.addColorStop(.55, broken ? "#553443" : "#343d5c");
  steel.addColorStop(1, "#182039");
  polygon(ctx, anvilFace, steel, broken ? "#c76e76" : "#9aa6dc");
  ctx.save();
  ctx.clip();
  if (iron.naturalWidth) {
    ctx.globalCompositeOperation = "soft-light";
    ctx.globalAlpha = .78;
    ctx.drawImage(iron, -83, -33, 150, 77);
  }
  ctx.restore();
  polygon(ctx, [[-82,-32],[-59,-49],[83,-49],[64,-32]], broken ? "#ad737f" : active ? "#a4b4ed" : "#8997c7", "#cbd5f6");
  polygon(ctx, [[64,-32],[83,-49],[83,-35],[64,-18]], broken ? "#522632" : "#293251");
  polygon(ctx, [[-35,40],[34,40],[52,27],[36,26],[32,28]], "#1b2139");
  polygon(ctx, [[-35,35],[34,35],[34,40],[-35,40]], broken ? "#be6e7d" : "#7282bb");
  if (broken) {
    ctx.beginPath();
    [[2,-33],[-5,-24],[8,-17],[-3,-4],[3,3],[-6,18]].forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
    ctx.lineWidth = 3;
    ctx.strokeStyle = "#ffd3b3";
    ctx.stroke();
    bloom(ctx, 0, -46, 38, 32, "#f3958265");
    for (let i = 0; i < 4; i += 1) bloom(ctx, 4 + i * 8, -37 - i * 8, 10 + i * 2, 7 + i * 2, "#e3bac45a");
  }
  ctx.restore();
}
function ingot(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 32, size / 32);
  bloom(ctx, 0, 0, 58, 40, "#ff8d3e6b");
  const metal = ctx.createLinearGradient(0, -18, 0, 22);
  metal.addColorStop(0, "#fff8ca");
  metal.addColorStop(.39, "#ffd476");
  metal.addColorStop(.65, "#ffac47");
  metal.addColorStop(1, "#be422b");
  polygon(ctx, [[-18,-11],[21,-11],[31,6],[25,14],[-28,14],[-32,6]], metal, "#ffa658");
  polygon(ctx, [[-18,-11],[21,-11],[27,1],[-25,1]], "#ffea99", "#fff5c6");
  polygon(ctx, [[-32,6],[31,6],[25,14],[-28,14]], "#f18d43");
  ctx.restore();
}
function drawHero(canvas, dim = false) {
  if (!canvas) return;
  const view = surface(canvas);
  if (!view) return;
  const { ctx, width, height, dpr } = view;
  ctx.drawImage(backdrop(canvas, width, height, dpr, true), 0, 0, width, height);
  const x = width / 2;
  const y = height * .57;
  const scale = Math.min(width / 340, height / 220);
  ctx.save();
  ctx.globalAlpha = dim ? .58 : 1;
  bloom(ctx, x, y, width * .45, height * .37, "#7a86f27e");
  const ring = Math.min(width * .36, height * .37);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#c5ceff4a";
  for (const radius of [ring, ring + 8]) {
    ctx.beginPath();
    ctx.arc(x, y - height * .075, radius, Math.PI * .2, Math.PI * 1.92);
    ctx.stroke();
  }
  for (let i = 0; i < 28; i += 1) {
    const [a, b, c] = stars[i];
    ctx.fillStyle = i % 4 ? "#ffc488ad" : "#fff3d9";
    ctx.fillRect(x + (a - .5) * ring * 1.7, y - b * ring * 1.15, 1 + c * 2, 1 + c * 3);
  }
  anvil(ctx, x, y + 8 * scale, scale, "healthy", true);
  ingot(ctx, x, y - 65 * scale, 25 * scale);
  ctx.restore();
}
function particles(count, good) {
  if (reduced.matches) return;
  for (let i = 0; i < count; i += 1) {
    const angle = range(artRandom, -Math.PI, 0);
    const velocity = range(artRandom, .045, .24);
    run.particles.push({ at: run.now, life: range(artRandom, 210, 560), vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity, good });
  }
}
function drawGame() {
  const view = surface(area);
  if (!view) return;
  const { ctx, width, height, dpr } = view;
  ctx.drawImage(backdrop(area, width, height, dpr, false), 0, 0, width, height);
  const x = width * .5;
  const y = height * .47;
  const radius = Math.min(58, height * .26);
  bloom(ctx, x, y, radius * 3.1, radius * 1.9, "#777ee268");
  const task = run.queue[0];
  ctx.strokeStyle = "#d9dcff45";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.stroke();
  if (task) {
    const ratio = Math.max(0, 1 - (run.now - task.born) / task.limit);
    ctx.beginPath();
    ctx.strokeStyle = ratio < .28 ? "#ff9394" : "#ffcc7c";
    ctx.lineWidth = 4;
    ctx.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * ratio);
    ctx.stroke();
    ingot(ctx, x, y, radius * .59);
    run.queue.slice(1, VISIBLE_QUEUE + 1).forEach((queued, i) => {
      const direction = i % 2 ? -1 : 1;
      ctx.globalAlpha = .58;
      const queuedX = x + direction * (radius + 24 + Math.floor(i / 2) * 35);
      ingot(ctx, queuedX, y + 2, 9);
      const queuedRatio = Math.max(0, (queued.expires - run.now) / queued.limit);
      ctx.beginPath();
      ctx.strokeStyle = queuedRatio < .28 ? "#ff9394" : "#ffcc7c";
      ctx.lineWidth = 1.5;
      ctx.arc(queuedX, y + 2, 14, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * queuedRatio);
      ctx.stroke();
      ctx.globalAlpha = 1;
    });
  }
  run.flight = run.flight.filter((entry) => run.now - entry.at < 550);
  run.bursts = run.bursts.filter((entry) => run.now - entry.at < 240);
  if (!reduced.matches) {
    for (const entry of forge ? [] : run.flight) {
      const t = Math.min(1, Math.max(0, (run.now - entry.at) / 300));
      const end = (entry.index + .5) / SLOT_COUNT * width;
      ctx.globalAlpha = 1 - t;
      ingot(ctx, x + (end - x) * t, y + (height - y) * t * t - Math.sin(t * Math.PI) * 29, 16 * (1 - t * .5));
    }
    for (const entry of run.bursts) {
      const t = Math.max(0, (run.now - entry.at) / 240);
      ctx.globalAlpha = 1 - t;
      bloom(ctx, x, y, radius * (1 + t * 2), radius * (1 + t * 2), "#ff696e8a");
    }
    run.particles = run.particles.filter((particle) => run.now - particle.at < particle.life);
    for (const particle of run.particles) {
      const t = Math.max(0, run.now - particle.at);
      ctx.globalAlpha = 1 - t / particle.life;
      ctx.fillStyle = particle.good ? "#ffcc83" : "#ff8888";
      ctx.fillRect(x + particle.vx * t, y + particle.vy * t + t * t * .00025, 2.5, 2.5);
    }
  }
  ctx.globalAlpha = 1;
  if (forge) {
    forge.draw(run, ui.arena, byId("incoming"), serverViews, run.stage <= 3 ? nextServer() : -1, unhealthy, reduced.matches);
    return;
  }
  serverViews.forEach(({ canvas, button }) => {
    const view = surface(canvas);
    if (!view) return;
    const { ctx, width, height } = view;
    const status = button.dataset.state;
    const signature = status + button.dataset.next + iron.complete;
    if (view.icon === signature) return;
    view.icon = signature;
    ctx.clearRect(0, 0, width, height);
    if (status === "absent") {
      ctx.strokeStyle = "#777fbd";
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(width / 2 - 12, height / 2 - 8, 24, 16);
      ctx.setLineDash([]);
    } else {
      anvil(ctx, width / 2, height * .51, Math.min(width / 175, height / 97), status, button.dataset.next === "true");
    }
  });
}
function scheduleFrame() {
  if (!frameId) frameId = requestAnimationFrame(frame);
}
function frame(timestamp) {
  frameId = 0;
  if (currentScreen === "playfield") {
    advanceTo(timestamp);
    if (currentScreen !== "playfield") return;
    syncHud();
    drawGame();
    if (!run.paused) scheduleFrame();
  } else if (currentScreen === "start") {
    drawHero(ui.hero);
  } else {
    drawHero(ui["end-art"], true);
  }
}
for (const texture of [sky, iron]) texture.addEventListener("load", scheduleFrame);
forgeCanvas.addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  forge = null;
  ui.arena.dataset.webgl = "false";
  scheduleFrame();
});
sky.src = "../img/ceu.jpg";
iron.src = "../forja/ferro_diff.jpg";
window.addEventListener("resize", scheduleFrame);
scheduleFrame();





