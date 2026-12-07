/** Ponto de entrada do navegador: liga tabuleiro, treinador, painel e IA. */
import { Game } from "../chess/game.ts";
import { Position } from "../chess/position.ts";
import { search } from "../chess/search.ts";
import { BISHOP, BLACK, type Color, KNIGHT, type Move, QUEEN, ROOK, WHITE, colorOf } from "../chess/types.ts";
import type { ChessNet } from "../net/ChessNet.ts";
import { buildReport } from "../training/export.ts";
import { type Player, Trainer, type TrainerStats } from "../training/trainer.ts";
import { mulberry32 } from "../utils/rng.ts";
import { BoardView } from "./boardView.ts";
import { drawChart } from "./chartView.ts";
import { drawNetwork } from "./networkView.ts";

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento #${id} não encontrado`);
  return el as T;
};
const fmt = (n: number) => Math.round(n).toLocaleString("pt-BR");
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d).replace(".", ",")}%`;

// ---------- Estado ----------
const trainer = new Trainer();
let training = false;
let speed = 1;
let mode: "manual" | "ai" = "manual";
let human: Color = WHITE;
let game = new Game();
let aiNet: ChessNet = trainer.snapshotBest();
let lastMove: Move | null = null;
let selected = -1;
let targets: number[] = [];
let thinking = false;
let gameCounter = 0;
let analysis = "";
let pendingPromo: { from: number; to: number } | null = null;
let aiTimer: number | undefined;

const board = new BoardView($("board") as HTMLCanvasElement, (sq) => onSquare(sq));

// ---------- Partida ----------
function status() {
  return game.status();
}

function isHumanTurn(): boolean {
  return mode === "manual" && game.position.side === human && !status().over;
}

function updateBoard(): void {
  const st = status();
  board.set({ position: game.position, lastMove, selected, targets, check: st.check });
  renderGameInfo();
}

function renderGameInfo(): void {
  const st = status();
  const side = game.position.side === WHITE ? "brancas" : "pretas";
  let text: string;
  if (st.over) text = `${st.reason} (${st.result})`;
  else if (thinking) text = `IA pensando… (${side})`;
  else text = `${st.check ? "Xeque! " : ""}Vez das ${side}`;
  $("game-status").textContent = text;
  $("game-hint").textContent = st.over
    ? "Use “Nova partida” para recomeçar"
    : mode === "ai"
      ? `Melhor IA contra ela mesma${analysis ? ` · ${analysis}` : ""}`
      : `Você joga de ${human === WHITE ? "brancas" : "pretas"}${analysis ? ` · ${analysis}` : ""}`;

  const el = $("moves");
  let html = "";
  game.sans.forEach((s, i) => {
    if (i % 2 === 0) html += `<b>${i / 2 + 1}.</b> `;
    html += `${s} `;
  });
  el.innerHTML = html || "<b>Nenhum lance ainda.</b>";
  el.scrollTop = el.scrollHeight;

  const v = trainer.best.net.evaluate(game.position);
  const white = game.position.side === WHITE ? v : -v;
  $("evalfill").style.width = `${Math.max(3, Math.min(97, ((white + 1) / 2) * 100))}%`;
  $("evaltext").textContent = `avaliação da rede (${trainer.best.name}): ${white >= 0 ? "+" : ""}${white.toFixed(2)}`;
}

function newGame(): void {
  window.clearTimeout(aiTimer);
  gameCounter++;
  game = new Game();
  lastMove = null;
  selected = -1;
  targets = [];
  thinking = false;
  analysis = "";
  pendingPromo = null;
  $("promo").classList.add("hidden");
  aiNet = trainer.snapshotBest();
  if (mode === "manual") board.flipped = human === BLACK;
  updateBoard();
  scheduleAi();
}

function select(sq: number): void {
  selected = sq;
  targets = sq < 0 ? [] : game.legalMoves().filter((m) => m.from === sq).map((m) => m.to);
}

function onSquare(sq: number): void {
  if (!isHumanTurn() || thinking || pendingPromo) return;
  if (selected >= 0 && targets.includes(sq)) {
    const candidates = game.legalMoves().filter((m) => m.from === selected && m.to === sq);
    if (candidates.length > 1) return askPromotion(selected, sq);
    return commit(candidates[0]);
  }
  const p = game.position.board[sq];
  if (p && colorOf(p) === game.position.side) select(sq === selected ? -1 : sq);
  else select(-1);
  updateBoard();
}

function askPromotion(from: number, to: number): void {
  pendingPromo = { from, to };
  const box = $("promo-buttons");
  box.innerHTML = "";
  const white = game.position.side === WHITE;
  for (const type of [QUEEN, ROOK, BISHOP, KNIGHT]) {
    const b = document.createElement("button");
    b.textContent = BoardView.glyph(type);
    b.style.color = white ? "#fffaf0" : "#1b1b1b";
    b.style.textShadow = white ? "0 0 3px #000, 0 0 2px #000" : "0 0 3px #fff, 0 0 2px #fff";
    b.onclick = () => {
      const m = game.legalMoves().find((c) => c.from === from && c.to === to && c.promotion === type);
      pendingPromo = null;
      $("promo").classList.add("hidden");
      if (m) commit(m);
    };
    box.appendChild(b);
  }
  $("promo").classList.remove("hidden");
}

function commit(m: Move): void {
  game.playMove(m);
  lastMove = m;
  selected = -1;
  targets = [];
  board.animate(m);
  updateBoard();
  scheduleAi();
}

// ---------- IA ----------
function scheduleAi(): void {
  window.clearTimeout(aiTimer);
  const st = status();
  if (st.over) return;
  if (mode === "manual" && game.position.side === human) return;
  aiTimer = window.setTimeout(runAi, mode === "ai" ? 550 : 120);
}

function runAi(): void {
  if (status().over || thinking) return;
  thinking = true;
  renderGameInfo();
  // Cede ao navegador um quadro para desenhar "pensando…" antes de bloquear na busca.
  window.setTimeout(() => {
    const depth = Number(($("depth") as HTMLSelectElement).value);
    const legal = game.legalMoves();
    const rng = mulberry32(gameCounter * 7919 + game.moves.length);
    const t0 = performance.now();
    const r = search(game.position, legal, {
      depth,
      maxNodes: depth <= 4 ? 120_000 : depth <= 6 ? 500_000 : 1_500_000,
      policy: aiNet,
      policyBonus: 25,
      history: game.keys,
      rootNoise: mode === "ai" ? 12 : 0,
      rng,
    });
    thinking = false;
    const m = r.move ?? legal[0];
    const score = Math.abs(r.score) > 90000 ? "mate" : `${r.score >= 0 ? "+" : ""}${(r.score / 100).toFixed(2)}`;
    analysis = `prof. ${r.depth} · ${fmt(r.nodes)} nós · ${Math.round(performance.now() - t0)} ms · nota ${score}`;
    commit(m);
  }, 30);
}

// ---------- Treino ----------
function setTraining(on: boolean): void {
  training = on;
  ($("btn-start") as HTMLButtonElement).disabled = on;
  ($("btn-stop") as HTMLButtonElement).disabled = !on;
  refreshStats();
}

function phaseText(s: TrainerStats): string {
  if (!training) return "parado";
  return s.phase === "coletando" ? "coletando dados" : s.phase;
}

function playersTable(s: TrainerStats): string {
  const maxRating = Math.max(...s.players.map((p) => p.rating), s.baselineRating);
  const minRating = Math.min(...s.players.map((p) => p.rating), 900);
  const row = (p: Player) => {
    const w = ((p.rating - minRating + 20) / (maxRating - minRating + 40)) * 100;
    return `<tr class="${p.id === s.best.id ? "best" : ""}">
      <td><span class="dot" style="background:hsl(${p.hue},70%,60%)"></span>${p.name}${p.id === s.best.id ? " 👑" : ""}</td>
      <td>${Math.round(p.rating)} <span class="bar"><i style="width:${w.toFixed(0)}%"></i></span></td>
      <td>${pct(p.accuracy, 0)}</td>
      <td>${p.wins} / ${p.draws} / ${p.losses}</td></tr>`;
  };
  return s.players.map(row).join("");
}

let lastHistory = -1;
function refreshStats(): void {
  const s = trainer.stats();
  if (recorder) recordLabel();
  const chip = $("phase");
  chip.textContent = phaseText(s);
  chip.classList.toggle("run", training);
  $("gen-label").textContent = `geração ${s.generation}`;
  $("s-gen").textContent = fmt(s.generation);
  $("s-steps").textContent = fmt(s.trainSteps);
  $("s-games").textContent = fmt(s.games);
  $("s-sps").textContent = training ? fmt(s.stepsPerSec) : "0";
  const ready = s.trainSteps > 0;
  $("s-acc").textContent = ready && s.generation > 0 ? pct(s.best.accuracy) : "—";
  $("s-rating").textContent = s.best.games > 0 ? fmt(s.best.rating) : "—";
  $("s-vsbot").textContent = s.generation > 0 ? pct(s.best.botScore, 0) : "—";
  const last = s.history[s.history.length - 1];
  $("s-loss").textContent = last ? last.loss.toFixed(2).replace(".", ",") : ready ? s.best.trainLoss.toFixed(2).replace(".", ",") : "—";
  ($("gen-progress") as HTMLElement).style.width = `${(s.generationProgress * 100).toFixed(1)}%`;
  let phase = "aguardando início do treinamento";
  if (s.trainSteps === 0 && training) phase = `coletando posições do professor (${fmt(s.samples)})`;
  else if (s.trainSteps > 0)
    phase = `geração ${s.generation + 1}: ${s.phase === "torneio" ? "torneio" : "treinando"} (${Math.round(s.generationProgress * 100)}%)`;
  $("gen-phase").textContent = phase;
  $("s-extra").textContent = s.live ? `${s.live.white} × ${s.live.black} · lance ${Math.ceil(s.live.plies / 2)}` : "";
  $("net-label").textContent = `${s.best.name} · ${fmt(s.paramCount)} pesos`;
  $("players-label").textContent = `bot nível ${s.botLevel}: ${s.botName} · Elo ${s.baselineRating}`;
  $("players").innerHTML = playersTable(s);
  $("log").innerHTML = s.log
    .slice(-10)
    .reverse()
    .map((l) => `<div>${l}</div>`)
    .join("");

  if (s.history.length !== lastHistory) {
    lastHistory = s.history.length;
    drawCharts(s);
  }
  const v = s.best.net.evaluate(game.position);
  const white = game.position.side === WHITE ? v : -v;
  $("evalfill").style.width = `${Math.max(3, Math.min(97, ((white + 1) / 2) * 100))}%`;
  $("evaltext").textContent = `avaliação da rede (${s.best.name}): ${white >= 0 ? "+" : ""}${white.toFixed(2)}`;
}

function drawCharts(s: TrainerStats): void {
  const h = s.history;
  drawChart(
    $("chart-acc") as HTMLCanvasElement,
    [
      { label: "melhor", color: "#6ee7b7", data: h.map((p) => p.bestAccuracy * 100) },
      { label: "média", color: "#7aa2ff", data: h.map((p) => p.avgAccuracy * 100), dashed: true },
    ],
    { title: "Precisão da política (% do lance do professor)", min: 0, max: 100, format: (v) => `${v.toFixed(0)}%` },
  );
  drawChart(
    $("chart-rating") as HTMLCanvasElement,
    [
      { label: "melhor", color: "#fbbf24", data: h.map((p) => p.bestRating) },
      { label: "média", color: "#c084fc", data: h.map((p) => p.avgRating), dashed: true },
      { label: "bot", color: "#f87171", data: h.map((p) => p.botElo), dashed: true },
    ],
    { title: "Rating Elo" },
  );
}

/** Baixa o relatório do treino (JSON) para anexar à entrega. */
function exportMetrics(): void {
  const report = buildReport(trainer, new Date().toISOString());
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `invencible-metricas-ger${report.resumo.geracoes}.json`;
  a.click();
  URL.revokeObjectURL(url);
  trainer.say(`Métricas exportadas (${report.geracoes.length} gerações).`);
}

// ---------- Gravação de tela (API nativa, sem dependências) ----------
let recorder: MediaRecorder | null = null;
let recordStart = 0;

function recordLabel(): void {
  const b = $("btn-record");
  if (!recorder) {
    b.textContent = "⏺ Gravar tela";
    b.classList.remove("danger");
    return;
  }
  const s = Math.floor((performance.now() - recordStart) / 1000);
  b.textContent = `⏹ Parar gravação ${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  b.classList.add("danger");
}

async function toggleRecording(): Promise<void> {
  if (recorder) {
    recorder.stop();
    return;
  }
  if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
    trainer.say("Este navegador não suporta gravação de tela.");
    return;
  }
  try {
    // preferCurrentTab ainda não está nos tipos do DOM; navegadores que não o conhecem o ignoram.
    const opts = { video: { frameRate: 30 }, audio: false, preferCurrentTab: true } as DisplayMediaStreamOptions;
    const stream = await navigator.mediaDevices.getDisplayMedia(opts);
    const mime = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    const chunks: BlobPart[] = [];
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 2_500_000 } : undefined);
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    rec.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      recorder = null;
      recordLabel();
      const url = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `invencible-gravacao-ger${trainer.generation}.webm`;
      a.click();
      URL.revokeObjectURL(url);
      trainer.say("Gravação salva.");
    };
    // Se você parar o compartilhamento pela barra do navegador, encerra e salva também.
    stream.getVideoTracks()[0].onended = () => {
      if (rec.state !== "inactive") rec.stop();
    };
    recorder = rec;
    recordStart = performance.now();
    rec.start(1000);
    trainer.say("Gravação iniciada.");
    recordLabel();
  } catch {
    trainer.say("Gravação cancelada ou negada pelo navegador.");
  }
}

// ---------- Controles ----------
function setMode(m: "manual" | "ai"): void {
  mode = m;
  $("btn-manual").classList.toggle("on", m === "manual");
  $("btn-ai").classList.toggle("on", m === "ai");
  $("mode-label").textContent = m === "manual" ? "manual" : "IA contra IA";
}

$("btn-start").onclick = () => {
  setTraining(true);
  trainer.say("Treinamento iniciado.");
};
$("btn-stop").onclick = () => setTraining(false);
$("btn-export").onclick = exportMetrics;
$("btn-record").onclick = () => void toggleRecording();

($("speed") as HTMLInputElement).oninput = (e) => {
  speed = Number((e.target as HTMLInputElement).value) / 4;
  $("speed-out").textContent = `${speed.toFixed(2).replace(".", ",").replace(/0$/, "")}x`;
};

$("btn-manual").onclick = () => {
  setMode("manual");
  newGame();
};
$("btn-ai").onclick = () => {
  if (mode === "ai") {
    // Pausa: devolve o controle a você, jogando com as peças da vez.
    window.clearTimeout(aiTimer);
    setMode("manual");
    human = game.position.side;
    ($("side") as HTMLSelectElement).value = human === WHITE ? "w" : "b";
    board.flipped = human === BLACK;
    updateBoard();
    return;
  }
  setMode("ai");
  if (status().over || game.moves.length > 0) {
    newGame();
  } else {
    aiNet = trainer.snapshotBest();
    updateBoard();
    scheduleAi();
  }
};
$("btn-new").onclick = () => newGame();
$("btn-undo").onclick = () => {
  if (thinking || mode !== "manual") return;
  window.clearTimeout(aiTimer);
  const plies = game.position.side === human ? 2 : 1;
  game.undo(Math.min(plies, game.moves.length));
  lastMove = game.moves.length ? game.moves[game.moves.length - 1] : null;
  select(-1);
  updateBoard();
};
$("btn-flip").onclick = () => {
  board.flipped = !board.flipped;
  board.invalidate();
};
$("side").onchange = (e) => {
  human = (e.target as HTMLSelectElement).value === "w" ? WHITE : BLACK;
  setMode("manual");
  newGame();
};

// ---------- Laços ----------
// O treino NÃO depende do requestAnimationFrame: o navegador pausa o rAF em abas ocultas (e alguns
// painéis embutidos o limitam a poucos quadros), mas o treino infinito deve continuar. Ele roda num
// laço próprio, em fatias de tempo; o rAF só desenha.
const pump = new MessageChannel();
function trainLoop(): void {
  if (!training) {
    window.setTimeout(trainLoop, 100);
    return;
  }
  const hidden = document.hidden;
  // Aba oculta: timers disparam ~1x/s, então usa quase todo o segundo para trabalhar.
  const work = hidden ? 800 : Math.max(1.5, Math.min(44, speed * 4));
  trainer.tick(work);
  const idle = hidden ? 0 : Math.max(0, 16 - work); // velocidades baixas deixam folga para a interface
  if (idle <= 0) pump.port2.postMessage(0);
  else window.setTimeout(trainLoop, idle);
}
pump.port1.onmessage = trainLoop;

let lastUi = 0;
let lastNet = 0;
function loop(now: number): void {
  board.frame(now);
  if (now - lastUi > 250) {
    lastUi = now;
    refreshStats();
  }
  if (now - lastNet > 130) {
    lastNet = now;
    drawNetwork($("net") as HTMLCanvasElement, trainer.best.net, game.position, game.legalMoves(), now);
  }
  requestAnimationFrame(loop);
}

window.addEventListener("resize", () => {
  lastHistory = -1;
});

// Gancho de depuração (inspeção no console do navegador).
(window as unknown as { __invencible: unknown }).__invencible = {
  trainer,
  get game() {
    return game;
  },
  setTraining,
  newGame,
  /** Carrega uma posição FEN (útil para testar finais e promoção). */
  loadFen(fen: string) {
    window.clearTimeout(aiTimer);
    game = new Game(Position.fromFen(fen));
    lastMove = null;
    select(-1);
    thinking = false;
    updateBoard();
    scheduleAi();
  },
};

newGame();
refreshStats();
drawCharts(trainer.stats());
requestAnimationFrame(loop);
trainLoop();

