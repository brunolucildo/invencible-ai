// Gera evidências reproduzíveis: treina sem interface por N segundos e salva métricas, log e episódios.
//   bun run scripts/evidence.ts [segundos=240] [seed=20240607]
// Saída em evidence/: metrics.csv, training-log.txt, summary.json, episodes.txt
import { write } from "bun";
import { PIECE_VALUE } from "../src/chess/evaluation.ts";
import { Game } from "../src/chess/game.ts";
import { search } from "../src/chess/search.ts";
import { type Color, type Move, WHITE, colorOf, typeOf } from "../src/chess/types.ts";
import { BOT_LEVELS, Trainer } from "../src/training/trainer.ts";
import { mulberry32, pick } from "../src/utils/rng.ts";

const seconds = Number(process.argv[2] ?? 240);
const seed = Number(process.argv[3] ?? 20240607);
const out = `${import.meta.dir}/../evidence`;

const trainer = new Trainer({ seed });
const t0 = performance.now();
let lastGen = 0;
const rows = ["generation,elapsed_s,train_steps,games,best_player,best_accuracy,avg_accuracy,best_rating,avg_rating,vs_bot_score,bot_elo,loss"];
while (performance.now() - t0 < seconds * 1000) {
  trainer.tick(40);
  if (trainer.generation !== lastGen) {
    lastGen = trainer.generation;
    const s = trainer.stats();
    const h = s.history[s.history.length - 1];
    rows.push(
      [h.generation, ((performance.now() - t0) / 1000).toFixed(1), s.trainSteps, s.games, s.best.name, h.bestAccuracy.toFixed(4), h.avgAccuracy.toFixed(4), h.bestRating.toFixed(1), h.avgRating.toFixed(1), h.vsBaseline.toFixed(3), h.botElo, h.loss.toFixed(4)].join(","),
    );
  }
}
const stats = trainer.stats();
await write(`${out}/metrics.csv`, rows.join("\n") + "\n");
await write(`${out}/training-log.txt`, stats.log.join("\n") + "\n");

// ---------- Episódios: a melhor rede (congelada) contra os bots da escada ----------
const net = trainer.snapshotBest();
const rng = mulberry32(seed + 1);
const greedy = (legal: Move[]): Move => {
  let best = -1;
  let opts: Move[] = [];
  for (const m of legal) {
    const g = m.captured ? PIECE_VALUE[typeOf(m.captured)] : 0;
    if (g > best) {
      best = g;
      opts = [m];
    } else if (g === best) opts.push(m);
  }
  return pick(rng, opts);
};
const botMove = (level: number, g: Game, legal: Move[]): Move => {
  if (level === 0) return pick(rng, legal);
  if (level === 1) return greedy(legal);
  return search(g.position, legal, { depth: level - 1, maxNodes: 30000, history: g.keys, rootNoise: 4, rng }).move ?? legal[0];
};

type Style = "rede pura (feixe 2 lances)" | "rede + busca prof. 4";
function playEpisode(style: Style, netColor: Color, level: number): { score: number; pgn: string; reason: string } {
  const g = new Game();
  while (!g.status().over && g.moves.length < 160) {
    const legal = g.legalMoves();
    let m: Move;
    if (g.moves.length < 2) m = pick(rng, legal);
    else if (g.position.side === netColor) {
      m =
        style === "rede pura (feixe 2 lances)"
          ? net.pickMoveBeam(g.position, legal)
          : (search(g.position, legal, { depth: 4, maxNodes: 120000, policy: net, policyBonus: 25, history: g.keys }).move ?? legal[0]);
    } else m = botMove(level, g, legal);
    g.playMove(m);
  }
  const st = g.status();
  let score: number;
  let reason = st.reason;
  if (st.over) score = st.result === "1/2-1/2" ? 0.5 : (st.result === "1-0") === (netColor === WHITE) ? 1 : 0;
  else {
    let mat = 0;
    for (let sq = 0; sq < 64; sq++) {
      const p = g.position.board[sq];
      if (p) mat += (colorOf(p) === netColor ? 1 : -1) * PIECE_VALUE[typeOf(p)];
    }
    score = mat >= 300 ? 1 : mat <= -300 ? 0 : 0.5;
    reason = `limite de ${g.moves.length} lances (adjudicada por material ${mat >= 0 ? "+" : ""}${mat})`;
  }
  return { score, pgn: g.pgn(), reason };
}

const EPISODES = 10; // por combinação, metade com cada cor
const summary: Record<string, { v: number; e: number; d: number }> = {};
let episodesTxt = `# Episódios — melhor rede (${stats.best.name}) após ${stats.trainSteps} passos e ${stats.generation} gerações (seed ${seed})\n\n`;
for (const style of ["rede pura (feixe 2 lances)", "rede + busca prof. 4"] as Style[]) {
  for (let level = 0; level < BOT_LEVELS.length; level++) {
    const key = `${style} x bot ${level} (${BOT_LEVELS[level].name})`;
    summary[key] = { v: 0, e: 0, d: 0 };
    for (let i = 0; i < EPISODES; i++) {
      const color: Color = i % 2 === 0 ? 0 : 1;
      const ep = playEpisode(style, color, level);
      const r = summary[key];
      if (ep.score === 1) r.v++;
      else if (ep.score === 0) r.d++;
      else r.e++;
      if (i < 2) episodesTxt += `## ${key} — episódio ${i + 1} (rede de ${color === 0 ? "brancas" : "pretas"}) → ${ep.score === 1 ? "vitória" : ep.score === 0 ? "derrota" : "empate"}\n${ep.reason}\n${ep.pgn}\n\n`;
    }
  }
}
await write(`${out}/episodes.txt`, episodesTxt);

await write(
  `${out}/summary.json`,
  JSON.stringify(
    {
      seed,
      trainSeconds: seconds,
      generations: stats.generation,
      trainSteps: stats.trainSteps,
      games: stats.games,
      samplesLabelled: stats.samples,
      bestPlayer: stats.best.name,
      bestAccuracy: stats.best.accuracy,
      bestRating: Math.round(stats.best.rating),
      botLevelReached: `${stats.botLevel} (${stats.botName})`,
      players: stats.players.map((p) => ({ name: p.name, rating: Math.round(p.rating), accuracy: +p.accuracy.toFixed(3), wins: p.wins, draws: p.draws, losses: p.losses })),
      episodesVsBots: summary,
    },
    null,
    2,
  ) + "\n",
);
console.log(JSON.stringify({ generations: stats.generation, steps: stats.trainSteps, best: stats.best.name, acc: stats.best.accuracy, rating: Math.round(stats.best.rating), bot: stats.botName }));
console.log(Object.entries(summary).map(([k, r]) => `${k}: V${r.v} E${r.e} D${r.d}`).join("\n"));
