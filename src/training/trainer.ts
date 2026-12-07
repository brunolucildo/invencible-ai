/**
 * Treinador por população, infinito e incremental (tick a tick, sem travar a interface).
 *
 *  1. Várias redes ("jogadores") treinam por destilação: o professor (busca alfa-beta + avaliação
 *     clássica) rotula posições; cada rede aprende o lance do professor (política) e a nota (valor).
 *  2. Em paralelo roda um torneio todos-contra-todos + contra um bot de referência. Cada partida
 *     atualiza o rating Elo. Ao fim de cada rodada (geração) mede-se a precisão em posições
 *     inéditas, elege-se o melhor e o pior jogador é substituído por uma cópia mutada do melhor.
 *  3. Repete para sempre, até alguém parar.
 */
import { PIECE_VALUE } from "../chess/evaluation.ts";
import { Game } from "../chess/game.ts";
import { legalMoves } from "../chess/movegen.ts";
import { Position, makeMove } from "../chess/position.ts";
import { MATE, search } from "../chess/search.ts";
import { type Move, WHITE, colorOf, typeOf } from "../chess/types.ts";
import { ChessNet, type Sample } from "../net/ChessNet.ts";
import { copyFeatures, encodeFeatures, moveIndex } from "../net/features.ts";
import { type Rng, mulberry32, pick, randint } from "../utils/rng.ts";

export interface TrainerConfig {
  players: number;
  seed: number;
  batchSize: number;
  learningRate: number;
  bufferSize: number;
  minBuffer: number;
  validationSize: number;
  teacherDepth: number;
  /** Passos de treino por jogador em cada geração, antes do torneio. */
  stepsPerGeneration: number;
  /** A cada quantas gerações o pior jogador é substituído por uma mutação do melhor. */
  evolveEvery: number;
  mutationStd: number;
  maxPlies: number;
}

export const DEFAULT_CONFIG: TrainerConfig = {
  players: 6,
  seed: 20240607,
  batchSize: 16,
  learningRate: 0.0015,
  bufferSize: 6000,
  minBuffer: 240,
  validationSize: 192,
  stepsPerGeneration: 250,
  teacherDepth: 2,
  evolveEvery: 3,
  mutationStd: 0.01,
  maxPlies: 120,
};

/**
 * Escada de bots de referência (Elo fixo por nível). Os jogadores medem a força contra o nível atual;
 * quando a população passa a vencê-lo com folga, o nível sobe. Assim o progresso fica visível por
 * muito tempo, e não só enquanto a rede ainda é fraca demais para o bot mais forte.
 */
export const BOT_LEVELS = [
  { name: "aleatório", elo: 400 },
  { name: "guloso", elo: 800 },
  { name: "busca 1", elo: 1000 },
  { name: "busca 2", elo: 1200 },
  { name: "busca 3", elo: 1400 },
  { name: "busca 4", elo: 1600 },
];
/** Aproveitamento médio da população contra o bot necessário para subir de nível. */
const LEVEL_UP_SCORE = 0.6;
/** Começa perto do nível real de uma rede recém-criada (que só vence o bot aleatório). */
const START_RATING = 500;
const ELO_K = 24;

export interface Player {
  id: number;
  name: string;
  hue: number;
  net: ChessNet;
  rating: number;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** Precisão da política em posições de validação (0..1). */
  accuracy: number;
  valueError: number;
  /** Médias móveis do treino. */
  trainLoss: number;
  trainAccuracy: number;
  steps: number;
  born: number;
  /** Partidas e pontos (vitória 1, empate 0.5) contra o bot na geração em andamento. */
  botGames: number;
  botPoints: number;
  /** Aproveitamento (0..1) contra o bot na última geração concluída. */
  botScore: number;
}

export interface HistoryPoint {
  generation: number;
  bestAccuracy: number;
  avgAccuracy: number;
  bestRating: number;
  avgRating: number;
  /** Aproveitamento (0..1) do melhor jogador contra o bot de referência na geração. */
  vsBaseline: number;
  /** Elo do bot de referência naquela geração. */
  botElo: number;
  loss: number;
  /** Totais acumulados ao fim da geração e quem liderava (para exportação). */
  trainSteps: number;
  games: number;
  bestName: string;
}

export interface LiveGame {
  white: string;
  black: string;
  fen: string;
  plies: number;
}

export interface TrainerStats {
  phase: "coletando" | "treinando" | "torneio";
  generation: number;
  trainSteps: number;
  games: number;
  samples: number;
  bufferFill: number;
  bufferSize: number;
  teacherDepth: number;
  stepsPerSec: number;
  gamesPerSec: number;
  players: Player[];
  best: Player;
  history: HistoryPoint[];
  log: string[];
  live: LiveGame | null;
  paramCount: number;
  generationProgress: number;
  baselineRating: number;
  botLevel: number;
  botName: string;
}

interface TournamentGame {
  white: number; // -1 = bot de referência
  black: number;
  game: Game;
  trail: Position[];
}

const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());

function materialBalance(pos: Position): number {
  let s = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (!p) continue;
    s += (colorOf(p) === WHITE ? 1 : -1) * PIECE_VALUE[typeOf(p)];
  }
  return s;
}

export class Trainer {
  readonly cfg: TrainerConfig;
  readonly players: Player[] = [];
  readonly history: HistoryPoint[] = []; // janela dos últimos 400 pontos (gráficos)
  /** Histórico completo e registro estendido, só para exportar o resultado de um treino longo. */
  readonly records: HistoryPoint[] = [];
  readonly fullLog: string[] = [];
  readonly log: string[] = [];
  /** Tempo de relógio gasto dentro de tick() nas fases de treino/torneio (só métrica de exibição). */
  activeMs = 0;
  generation = 0;
  trainSteps = 0;
  gamesPlayed = 0;
  samplesCollected = 0;

  private readonly rng: Rng;
  private readonly buffer: Sample[] = [];
  private validation: Sample[] = [];
  private bufferCursor = 0;
  private nextTrain = 0;
  private schedule: [number, number][] = [];
  private current: TournamentGame | null = null;
  private scheduleTotal = 1;
  private bestId = 0;
  private mode: "train" | "tournament" = "train";
  private botLevel = 0;
  private recentBotScores: number[] = [];
  private genSteps = 0;
  private lossSum = 0;
  private lossCount = 0;

  // Vazão (só para exibir; não influencia decisões): média móvel medida só nas fases ativas.
  private stepsPerSec = 0;
  private gamesPerSec = 0;

  constructor(cfg: Partial<TrainerConfig> = {}) {
    this.cfg = { ...DEFAULT_CONFIG, ...cfg };
    this.rng = mulberry32(this.cfg.seed);
    for (let i = 0; i < this.cfg.players; i++) {
      this.players.push(this.makePlayer(i, ChessNet.random(mulberry32(this.cfg.seed + 101 * (i + 1)))));
    }
    this.say(`${this.players.length} jogadores criados (${this.players[0].net.paramCount.toLocaleString("pt-BR")} pesos cada).`);
  }

  private makePlayer(id: number, net: ChessNet): Player {
    return {
      id,
      name: `P${id + 1}`,
      hue: (id * 360) / Math.max(1, this.cfg.players),
      net,
      rating: START_RATING,
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      accuracy: 0,
      valueError: 1,
      trainLoss: 0,
      trainAccuracy: 0,
      steps: 0,
      born: this.generation,
      botGames: 0,
      botPoints: 0,
      botScore: 0,
    };
  }

  /** Registra uma linha no log do painel. */
  say(msg: string): void {
    this.log.push(msg);
    if (this.log.length > 60) this.log.shift();
    this.fullLog.push(msg);
    if (this.fullLog.length > 5000) this.fullLog.shift();
  }

  /** Elo do bot de referência no nível atual. */
  get botElo(): number {
    return BOT_LEVELS[this.botLevel].elo;
  }

  get best(): Player {
    return this.players[this.bestId];
  }

  /** Cópia congelada da melhor rede (para jogar sem o treino mexer nos pesos). */
  snapshotBest(): ChessNet {
    return this.best.net.clone();
  }

  // ---------- Dados de treino ----------

  /** Posição de meio de jogo aleatória, com mistura de lances aleatórios e da melhor rede. */
  private randomPosition(): Position | null {
    let pos = Position.initial();
    const plies = randint(this.rng, 0, 22);
    const useNet = this.rng() < 0.5;
    const net = this.best.net;
    for (let i = 0; i < plies; i++) {
      const moves = legalMoves(pos);
      if (moves.length === 0) return null;
      let m: Move;
      if (useNet && i >= 2) m = net.pickMove(pos, moves, this.rng, 1);
      else {
        const caps = moves.filter((c) => c.captured);
        m = caps.length && this.rng() < 0.3 ? pick(this.rng, caps) : pick(this.rng, moves);
      }
      pos = makeMove(pos, m);
    }
    return legalMoves(pos).length ? pos : null;
  }

  /** Rotula uma posição com o professor. */
  label(pos: Position): Sample | null {
    const moves = legalMoves(pos);
    if (moves.length === 0) return null;
    const r = search(pos, moves, { depth: this.cfg.teacherDepth, maxNodes: 30000 });
    if (!r.move) return null;
    const f = copyFeatures(encodeFeatures(pos));
    const seen = new Map<number, number>();
    const legal: number[] = [];
    for (const m of moves) {
      const k = moveIndex(m, pos.side);
      if (!seen.has(k)) {
        seen.set(k, legal.length);
        legal.push(k);
      }
    }
    const target = seen.get(moveIndex(r.move, pos.side)) as number;
    const value = Math.abs(r.score) > MATE - 100 ? Math.sign(r.score) * 0.99 : Math.tanh(r.score / 400);
    return { idx: f.idx, val: f.val, n: f.n, legal: Int32Array.from(legal), target, value };
  }

  private collectSample(): void {
    const pos = this.randomPosition();
    if (!pos) return;
    const s = this.label(pos);
    if (!s) return;
    this.pushSample(s);
  }

  private pushSample(s: Sample): void {
    this.samplesCollected++;
    if (this.buffer.length < this.cfg.bufferSize) this.buffer.push(s);
    else {
      this.buffer[this.bufferCursor] = s;
      this.bufferCursor = (this.bufferCursor + 1) % this.cfg.bufferSize;
    }
  }

  // ---------- Treino ----------

  private trainStep(): void {
    const p = this.players[this.nextTrain];
    this.nextTrain = (this.nextTrain + 1) % this.players.length;
    const batch: Sample[] = [];
    for (let i = 0; i < this.cfg.batchSize; i++) batch.push(this.buffer[Math.floor(this.rng() * this.buffer.length)]);
    const m = p.net.trainBatch(batch, this.cfg.learningRate);
    const a = p.steps === 0 ? 0 : 0.97;
    p.trainLoss = a * p.trainLoss + (1 - a) * m.loss;
    p.trainAccuracy = a * p.trainAccuracy + (1 - a) * m.accuracy;
    p.steps++;
    this.trainSteps++;
    this.genSteps++;
    this.lossSum += m.loss;
    this.lossCount++;
  }

  // ---------- Torneio ----------

  private buildSchedule(): void {
    const n = this.players.length;
    const pairs: [number, number][] = [];
    const flip = this.generation % 2 === 1;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) pairs.push(flip ? [j, i] : [i, j]);
      // Contra o bot, uma partida de cada cor.
      pairs.push([i, -1], [-1, i]);
    }
    // Embaralha de forma determinística para o progresso não ficar ordenado por jogador.
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }
    this.schedule = pairs;
    this.scheduleTotal = pairs.length;
  }

  private name(id: number): string {
    return id < 0 ? "Bot" : this.players[id].name;
  }

  private chooseMove(id: number, game: Game, legal: Move[]): Move {
    const plies = game.moves.length;
    if (plies < 2) return pick(this.rng, legal); // aberturas variadas
    if (id < 0) return this.botMove(game, legal);
    return this.players[id].net.pickMoveBeam(game.position, legal);
  }

  /** Jogada do bot de referência, conforme o nível da escada. */
  private botMove(game: Game, legal: Move[]): Move {
    if (this.botLevel === 0) return pick(this.rng, legal);
    if (this.botLevel === 1) {
      // Guloso: maximiza o ganho material imediato, sem olhar a resposta do adversário.
      let bestGain = -1;
      let options: Move[] = [];
      for (const m of legal) {
        const gain = (m.captured ? PIECE_VALUE[typeOf(m.captured)] : 0) + (m.promotion ? PIECE_VALUE[m.promotion] : 0);
        if (gain > bestGain) {
          bestGain = gain;
          options = [m];
        } else if (gain === bestGain) options.push(m);
      }
      return pick(this.rng, options);
    }
    const r = search(game.position, legal, {
      depth: this.botLevel - 1,
      maxNodes: 30000,
      history: game.keys,
      rootNoise: 4,
      rng: this.rng,
    });
    return r.move ?? legal[0];
  }

  private startGame(): void {
    if (this.schedule.length === 0) this.buildSchedule();
    const [white, black] = this.schedule.pop() as [number, number];
    const game = new Game();
    this.current = { white, black, game, trail: [game.position] };
  }

  /** Resultado da ótica das brancas: 1, 0.5, 0. */
  private finishGame(t: TournamentGame, scoreWhite: number): void {
    this.gamesPlayed++;
    const w = t.white >= 0 ? this.players[t.white] : null;
    const b = t.black >= 0 ? this.players[t.black] : null;
    const rw = w ? w.rating : this.botElo;
    const rb = b ? b.rating : this.botElo;
    const expectedW = 1 / (1 + Math.pow(10, (rb - rw) / 400));
    if (w) {
      w.rating += ELO_K * (scoreWhite - expectedW);
      w.games++;
      if (scoreWhite === 1) w.wins++;
      else if (scoreWhite === 0) w.losses++;
      else w.draws++;
      if (!b) {
        w.botGames++;
        w.botPoints += scoreWhite;
      }
    }
    if (b) {
      b.rating += ELO_K * (1 - scoreWhite - (1 - expectedW));
      b.games++;
      if (scoreWhite === 0) b.wins++;
      else if (scoreWhite === 1) b.losses++;
      else b.draws++;
      if (!w) {
        b.botGames++;
        b.botPoints += 1 - scoreWhite;
      }
    }
    // Reaproveita posições da partida como dados de treino (distribuição "de verdade").
    for (let i = 0; i < 3 && t.trail.length > 4; i++) {
      const pos = t.trail[randint(this.rng, 2, t.trail.length - 1)];
      const s = this.label(pos);
      if (s) this.pushSample(s);
    }
    this.current = null;
    if (this.schedule.length === 0) this.finishGeneration();
  }

  private advanceTournament(maxMoves: number): void {
    for (let n = 0; n < maxMoves; n++) {
      if (!this.current) this.startGame();
      const t = this.current as TournamentGame;
      const status = t.game.status();
      if (status.over) {
        this.finishGame(t, status.result === "1-0" ? 1 : status.result === "0-1" ? 0 : 0.5);
        continue;
      }
      if (t.game.moves.length >= this.cfg.maxPlies) {
        // Adjudicação: vantagem clara de material vence, senão empate.
        const mat = materialBalance(t.game.position);
        this.finishGame(t, mat >= 300 ? 1 : mat <= -300 ? 0 : 0.5);
        continue;
      }
      const legal = t.game.legalMoves();
      const id = t.game.position.side === WHITE ? t.white : t.black;
      const m = this.chooseMove(id, t.game, legal);
      t.game.playMove(m);
      t.trail.push(t.game.position);
    }
  }

  private finishGeneration(): void {
    this.generation++;
    let accSum = 0;
    let ratSum = 0;
    let popScore = 0;
    const eloOfGeneration = this.botElo;
    for (const p of this.players) {
      p.botScore = p.botGames ? p.botPoints / p.botGames : 0;
      popScore += p.botScore;
      p.botGames = 0;
      p.botPoints = 0;
      const v = p.net.validate(this.validation);
      p.accuracy = v.accuracy;
      p.valueError = v.valueError;
      accSum += p.accuracy;
      ratSum += p.rating;
    }
    const fitness = (p: Player) => p.rating + 500 * p.accuracy;
    let bestId = 0;
    for (const p of this.players) if (fitness(p) > fitness(this.players[bestId])) bestId = p.id;
    const changed = bestId !== this.bestId;
    this.bestId = bestId;
    const best = this.players[bestId];
    const point: HistoryPoint = {
      generation: this.generation,
      bestAccuracy: best.accuracy,
      avgAccuracy: accSum / this.players.length,
      bestRating: best.rating,
      avgRating: ratSum / this.players.length,
      vsBaseline: best.botScore,
      botElo: eloOfGeneration,
      loss: this.lossCount ? this.lossSum / this.lossCount : 0,
      trainSteps: this.trainSteps,
      games: this.gamesPlayed,
      bestName: best.name,
    };
    this.records.push(point);
    this.history.push(point);
    if (this.history.length > 400) this.history.shift();
    this.mode = "train";
    this.genSteps = 0;
    // Escada: se a população já vence o bot atual com folga por 2 gerações seguidas, sobe o nível.
    this.recentBotScores.push(popScore / this.players.length);
    if (this.recentBotScores.length > 2) this.recentBotScores.shift();
    if (
      this.botLevel < BOT_LEVELS.length - 1 &&
      this.recentBotScores.length === 2 &&
      this.recentBotScores.every((s) => s >= LEVEL_UP_SCORE)
    ) {
      this.botLevel++;
      this.recentBotScores = [];
      this.say(`Bot de referência subiu para o nível ${this.botLevel}: ${BOT_LEVELS[this.botLevel].name} (Elo ${this.botElo}).`);
    }
    this.lossSum = 0;
    this.lossCount = 0;
    this.say(
      `Geração ${this.generation}: melhor ${best.name} (rating ${Math.round(best.rating)}, precisão ${(best.accuracy * 100).toFixed(1)}%)${
        changed ? " — novo líder!" : ""
      }`,
    );

    if (this.generation % this.cfg.evolveEvery === 0) {
      let worst = 0;
      for (const p of this.players) if (fitness(p) < fitness(this.players[worst])) worst = p.id;
      if (worst !== bestId) {
        const child = best.net.clone();
        child.mutate(this.rng, this.cfg.mutationStd);
        const fresh = this.makePlayer(worst, child);
        fresh.hue = this.players[worst].hue;
        fresh.rating = ratSum / this.players.length;
        fresh.accuracy = best.accuracy;
        this.players[worst] = fresh;
        this.say(`${fresh.name} substituído por mutação de ${best.name}.`);
      }
    }
  }

  // ---------- Laço principal ----------

  /** Executa trabalho por no máximo ~`budgetMs` milissegundos. */
  tick(budgetMs: number): void {
    const t0 = now();
    const warmTarget = this.cfg.validationSize + this.cfg.minBuffer;
    // Fase 1: coleta inicial (validação primeiro, depois o buffer de treino).
    while (this.validation.length + this.buffer.length < warmTarget) {
      const pos = this.randomPosition();
      const s = pos ? this.label(pos) : null;
      if (s) {
        if (this.validation.length < this.cfg.validationSize) this.validation.push(s);
        else this.pushSample(s);
      }
      if (now() - t0 > budgetMs) return;
    }
    // Fase 2: alterna "treinar N passos por jogador" e "torneio da geração".
    const until = t0 + budgetMs;
    const gamesBefore = this.gamesPlayed;
    const stepsBefore = this.trainSteps;
    if (this.mode === "train") {
      const target = this.cfg.stepsPerGeneration * this.players.length;
      let steps = 0;
      do {
        this.trainStep();
        steps++;
        if (steps % 3 === 0) this.collectSample();
      } while (now() < until && this.genSteps < target);
      if (this.genSteps >= target) {
        this.mode = "tournament";
        this.buildSchedule();
        this.say(`Geração ${this.generation + 1}: treino concluído, começa o torneio.`);
      }
    } else {
      do {
        this.advanceTournament(1);
      } while (now() < until && this.mode === "tournament");
    }
    const ms = Math.max(0.5, now() - t0);
    this.activeMs += ms;
    const ema = (old: number, cur: number) => (old === 0 ? cur : 0.9 * old + 0.1 * cur);
    if (this.trainSteps > stepsBefore) this.stepsPerSec = ema(this.stepsPerSec, ((this.trainSteps - stepsBefore) * 1000) / ms);
    if (this.gamesPlayed > gamesBefore) this.gamesPerSec = ema(this.gamesPerSec, ((this.gamesPlayed - gamesBefore) * 1000) / ms);
  }

  stats(): TrainerStats {
    const ready = this.validation.length + this.buffer.length >= this.cfg.validationSize + this.cfg.minBuffer;
    const cur = this.current;
    const players = this.players.slice().sort((a, b) => b.rating + 500 * b.accuracy - (a.rating + 500 * a.accuracy));
    return {
      phase: !ready ? "coletando" : this.mode === "train" ? "treinando" : "torneio",
      generation: this.generation,
      trainSteps: this.trainSteps,
      games: this.gamesPlayed,
      samples: this.samplesCollected,
      bufferFill: this.buffer.length,
      bufferSize: this.cfg.bufferSize,
      teacherDepth: this.cfg.teacherDepth,
      stepsPerSec: this.stepsPerSec,
      gamesPerSec: this.gamesPerSec,
      players,
      best: this.best,
      history: this.history,
      log: this.log,
      live: cur
        ? {
            white: this.name(cur.white),
            black: this.name(cur.black),
            fen: cur.game.position.toFen(),
            plies: cur.game.moves.length,
          }
        : null,
      paramCount: this.best.net.paramCount,
      generationProgress:
        this.mode === "train"
          ? Math.min(1, this.genSteps / (this.cfg.stepsPerGeneration * this.players.length))
          : 1 - (this.schedule.length + (cur ? 1 : 0)) / this.scheduleTotal,
      baselineRating: this.botElo,
      botLevel: this.botLevel,
      botName: BOT_LEVELS[this.botLevel].name,
    };
  }
}

