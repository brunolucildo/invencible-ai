/** Busca alfa-beta (negamax) com aprofundamento iterativo, quiescence e ordenação por rede/MVV-LVA. */
import { PIECE_VALUE, evaluate } from "./evaluation.ts";
import { pseudoMoves } from "./movegen.ts";
import { Position, makeMove } from "./position.ts";
import { type Move, QUEEN, typeOf } from "./types.ts";
import type { Rng } from "../utils/rng.ts";

export const MATE = 100000;

/** Qualquer coisa capaz de dar probabilidades a lances (a rede neural implementa isto). */
export interface PolicyProvider {
  /** Probabilidades alinhadas a `moves` (lances legais de `pos`). */
  policyProbs(pos: Position, moves: Move[]): ArrayLike<number>;
}

export interface SearchOptions {
  depth: number;
  /** Limite de nós: torna a busca determinística (sem relógio). */
  maxNodes?: number;
  /** Rede que ordena os lances da raiz (quanto melhor a rede, mais poda). */
  policy?: PolicyProvider | null;
  /** Chaves das posições já jogadas (para detectar repetição). */
  history?: string[];
  /** Bônus máximo (centipeões) dado ao lance preferido da rede na raiz: desempata a favor dela. */
  policyBonus?: number;
  /** Ruído (em centipeões) somado à nota dos lances da raiz, para variar jogadas. */
  rootNoise?: number;
  rng?: Rng;
}

export interface SearchResult {
  move: Move | null;
  score: number;
  nodes: number;
  /** Maior profundidade totalmente concluída. */
  depth: number;
}

const MAX_PLY = 48;

function mvvLva(m: Move): number {
  let s = 0;
  if (m.captured) s += 10 * PIECE_VALUE[typeOf(m.captured)] - PIECE_VALUE[typeOf(m.piece)] / 10;
  if (m.promotion === QUEEN) s += 800;
  return s;
}

class Searcher {
  nodes = 0;
  aborted = false;
  private readonly maxNodes: number;
  private readonly counts = new Map<string, number>();
  private readonly killers: (Move | null)[][] = Array.from({ length: MAX_PLY + 2 }, () => [null, null]);
  private readonly hist = new Int32Array(64 * 64);

  constructor(
    private readonly opts: SearchOptions,
    history: string[],
  ) {
    this.maxNodes = opts.maxNodes ?? 200000;
    for (const k of history) this.counts.set(k, (this.counts.get(k) ?? 0) + 1);
  }

  private order(moves: Move[], ply: number): Move[] {
    const k = this.killers[ply];
    const scored = moves.map((m) => {
      let s = mvvLva(m);
      if (!m.captured) {
        if (k[0] && k[0].from === m.from && k[0].to === m.to) s += 700;
        else if (k[1] && k[1].from === m.from && k[1].to === m.to) s += 650;
        else s += Math.min(600, this.hist[m.from * 64 + m.to] / 8);
      }
      return { m, s };
    });
    scored.sort((a, b) => b.s - a.s);
    return scored.map((x) => x.m);
  }

  /** Busca de capturas para evitar o efeito horizonte. */
  quiesce(pos: Position, alpha: number, beta: number, ply: number): number {
    this.nodes++;
    if (this.nodes > this.maxNodes) {
      this.aborted = true;
      return 0;
    }
    const stand = evaluate(pos);
    if (ply >= MAX_PLY) return stand;
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    const moves = pseudoMoves(pos, true).sort((a, b) => mvvLva(b) - mvvLva(a));
    for (const m of moves) {
      // Poda por delta: nem capturando a peça a nota alcança alpha.
      if (!m.promotion && stand + PIECE_VALUE[typeOf(m.captured)] + 200 < alpha) continue;
      const next = makeMove(pos, m);
      if (next.isAttacked(next.kings[pos.side], next.side)) continue;
      const score = -this.quiesce(next, -beta, -alpha, ply + 1);
      if (this.aborted) return 0;
      if (score >= beta) return score;
      if (score > alpha) alpha = score;
    }
    return alpha;
  }

  search(pos: Position, depth: number, alpha: number, beta: number, ply: number): number {
    this.nodes++;
    if (this.nodes > this.maxNodes) {
      this.aborted = true;
      return 0;
    }
    if (pos.halfmove >= 100) return 0;
    const inCheck = pos.inCheck();
    if (inCheck && ply < MAX_PLY) depth++;
    if (depth <= 0) return this.quiesce(pos, alpha, beta, ply);
    if (ply >= MAX_PLY) return evaluate(pos);

    const moves = this.order(pseudoMoves(pos), ply);
    let legal = 0;
    let best = -MATE;
    for (const m of moves) {
      const next = makeMove(pos, m);
      if (next.isAttacked(next.kings[pos.side], next.side)) continue;
      legal++;
      let score: number;
      let key: string | null = null;
      if (next.halfmove >= 4) {
        key = next.key();
        if ((this.counts.get(key) ?? 0) >= 1) {
          // Repetição dentro da busca vale empate.
          score = 0;
          key = null;
          if (score > best) best = score;
          if (score > alpha) alpha = score;
          if (alpha >= beta) break;
          continue;
        }
        this.counts.set(key, 1);
      }
      score = -this.search(next, depth - 1, -beta, -alpha, ply + 1);
      if (key) this.counts.delete(key);
      if (this.aborted) return 0;
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (!m.captured) {
          const k = this.killers[ply];
          if (!(k[0] && k[0].from === m.from && k[0].to === m.to)) {
            k[1] = k[0];
            k[0] = m;
          }
          this.hist[m.from * 64 + m.to] += depth * depth;
        }
        break;
      }
    }
    if (legal === 0) return inCheck ? -MATE + ply : 0;
    return best;
  }

  root(
    pos: Position,
    moves: Move[],
    depth: number,
    prior: Map<Move, number>,
    bonus: Map<Move, number>,
  ): { move: Move; score: number } | null {
    let alpha = -MATE - 1;
    const beta = MATE + 1;
    let bestMove: Move | null = null;
    let bestScore = -MATE - 1;
    const noise = this.opts.rootNoise ?? 0;
    const rng = this.opts.rng;
    for (const m of moves) {
      const next = makeMove(pos, m);
      let key: string | null = null;
      if (next.halfmove >= 4) {
        key = next.key();
        this.counts.set(key, (this.counts.get(key) ?? 0) + 1);
      }
      // Bônus e ruído entram na janela: o lance só precisa superar (alpha - ajuste). Somá-los depois
      // de uma busca que falhou para baixo (limite = alpha) faria um lance ruim parecer o melhor.
      const adjust = (bonus.get(m) ?? 0) + (noise && rng ? rng() * noise : 0);
      const raw = -this.search(next, depth - 1, -beta, -(alpha - adjust), 1);
      if (key) {
        const c = (this.counts.get(key) ?? 1) - 1;
        if (c <= 0) this.counts.delete(key);
        else this.counts.set(key, c);
      }
      if (this.aborted) return null;
      prior.set(m, raw);
      const score = raw + adjust;
      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
      }
      if (score > alpha) alpha = score;
    }
    return bestMove ? { move: bestMove, score: bestScore } : null;
  }
}

/** Escolhe o melhor lance de `pos` pelo aprofundamento iterativo até `opts.depth`. */
export function search(pos: Position, moves: Move[], opts: SearchOptions): SearchResult {
  if (moves.length === 0) return { move: null, score: pos.inCheck() ? -MATE : 0, nodes: 0, depth: 0 };
  const searcher = new Searcher(opts, opts.history ?? []);
  let ordered = moves.slice();
  const bonus = new Map<Move, number>();

  // A rede dá a ordem inicial (probabilidade da política); sem rede, capturas primeiro.
  if (opts.policy) {
    const probs = opts.policy.policyProbs(pos, moves);
    const idx = moves.map((_, i) => i);
    idx.sort((a, b) => probs[b] + mvvLva(moves[b]) / 1e5 - (probs[a] + mvvLva(moves[a]) / 1e5));
    ordered = idx.map((i) => moves[i]);
    const pb = opts.policyBonus ?? 0;
    if (pb) moves.forEach((m, i) => bonus.set(m, pb * probs[i]));
  } else {
    ordered.sort((a, b) => mvvLva(b) - mvvLva(a));
  }

  let result: SearchResult = { move: ordered[0], score: 0, nodes: 0, depth: 0 };
  for (let d = 1; d <= opts.depth; d++) {
    const prior = new Map<Move, number>();
    const found = searcher.root(pos, ordered, d, prior, bonus);
    if (!found) break; // estourou o orçamento de nós: mantém a profundidade anterior
    result = { move: found.move, score: found.score, nodes: searcher.nodes, depth: d };
    ordered = ordered.slice().sort((a, b) => (prior.get(b) ?? -MATE) - (prior.get(a) ?? -MATE));
    if (Math.abs(found.score) > MATE - 100) break; // mate encontrado
  }
  result.nodes = searcher.nodes;
  return result;
}
