/** Partida: histórico, desfazer, fim de jogo (mate, afogamento, repetição, 50 lances, material). */
import { legalMoves } from "./movegen.ts";
import { Position, makeMove } from "./position.ts";
import {
  BISHOP,
  EMPTY,
  FLAG_CASTLE_K,
  FLAG_CASTLE_Q,
  FILES,
  type GameStatus,
  KNIGHT,
  type Move,
  PAWN,
  QUEEN,
  ROOK,
  WHITE,
  squareName,
  typeOf,
} from "./types.ts";

/** Material insuficiente para dar mate (K x K, K+B x K, K+N x K, bispos de mesma cor). */
export function insufficientMaterial(pos: Position): boolean {
  let knights = 0;
  const bishopColors: number[] = [];
  for (let sq = 0; sq < 64; sq++) {
    const p = pos.board[sq];
    if (p === EMPTY) continue;
    const t = typeOf(p);
    if (t === PAWN || t === ROOK || t === QUEEN) return false;
    if (t === KNIGHT) knights++;
    else if (t === BISHOP) bishopColors.push(((sq >> 3) + (sq & 7)) & 1);
  }
  const minors = knights + bishopColors.length;
  if (minors <= 1) return true;
  if (knights === 0 && bishopColors.every((c) => c === bishopColors[0])) return true;
  return false;
}

/** Notação algébrica (SAN) de `m` em `pos`; `legal` são os lances legais de `pos`. */
export function moveToSan(pos: Position, m: Move, legal: Move[]): string {
  let san: string;
  if (m.flags & FLAG_CASTLE_K) san = "O-O";
  else if (m.flags & FLAG_CASTLE_Q) san = "O-O-O";
  else {
    const t = typeOf(m.piece);
    const capture = m.captured !== EMPTY;
    if (t === PAWN) {
      san = capture ? `${FILES[m.from & 7]}x${squareName(m.to)}` : squareName(m.to);
      if (m.promotion) san += `=${"NBRQ"[m.promotion - 2]}`;
    } else {
      san = "NBRQK"[t - 2];
      const rivals = legal.filter((o) => o !== m && o.piece === m.piece && o.to === m.to);
      if (rivals.length) {
        const sameFile = rivals.some((o) => (o.from & 7) === (m.from & 7));
        const sameRank = rivals.some((o) => o.from >> 3 === m.from >> 3);
        if (!sameFile) san += FILES[m.from & 7];
        else if (!sameRank) san += String((m.from >> 3) + 1);
        else san += squareName(m.from);
      }
      if (capture) san += "x";
      san += squareName(m.to);
    }
  }
  const next = makeMove(pos, m);
  if (next.inCheck()) san += legalMoves(next).length === 0 ? "#" : "+";
  return san;
}

export class Game {
  position: Position;
  /** Posições anteriores (para desfazer); a atual fica em `position`. */
  private past: Position[] = [];
  readonly moves: Move[] = [];
  readonly sans: string[] = [];
  /** Chaves de repetição de todas as posições, incluindo a atual. */
  readonly keys: string[];
  private cachedLegal: Move[] | null = null;
  private cachedStatus: GameStatus | null = null;

  constructor(start: Position = Position.initial()) {
    this.position = start;
    this.keys = [start.key()];
  }

  legalMoves(): Move[] {
    if (!this.cachedLegal) this.cachedLegal = legalMoves(this.position);
    return this.cachedLegal;
  }

  /** Joga um lance identificado por origem/destino/promoção; devolve o lance aplicado ou null. */
  play(from: number, to: number, promotion = 0): Move | null {
    const legal = this.legalMoves();
    const m = legal.find(
      (c) => c.from === from && c.to === to && (c.promotion === promotion || (!promotion && c.promotion === QUEEN)),
    );
    if (!m) return null;
    this.playMove(m);
    return m;
  }

  /** Joga um lance já pertencente a `legalMoves()`. */
  playMove(m: Move): void {
    const san = moveToSan(this.position, m, this.legalMoves());
    this.past.push(this.position);
    this.position = makeMove(this.position, m);
    this.moves.push(m);
    this.sans.push(san);
    this.keys.push(this.position.key());
    this.cachedLegal = null;
    this.cachedStatus = null;
  }

  undo(plies = 1): void {
    for (let i = 0; i < plies && this.past.length; i++) {
      this.position = this.past.pop() as Position;
      this.moves.pop();
      this.sans.pop();
      this.keys.pop();
    }
    this.cachedLegal = null;
    this.cachedStatus = null;
  }

  repetitions(): number {
    const k = this.keys[this.keys.length - 1];
    let n = 0;
    for (const o of this.keys) if (o === k) n++;
    return n;
  }

  status(): GameStatus {
    if (this.cachedStatus) return this.cachedStatus;
    const pos = this.position;
    const check = pos.inCheck();
    let s: GameStatus;
    if (this.legalMoves().length === 0) {
      s = check
        ? {
            over: true,
            result: pos.side === WHITE ? "0-1" : "1-0",
            reason: `Xeque-mate: vencem as ${pos.side === WHITE ? "pretas" : "brancas"}`,
            check,
          }
        : { over: true, result: "1/2-1/2", reason: "Empate por afogamento", check };
    } else if (insufficientMaterial(pos)) {
      s = { over: true, result: "1/2-1/2", reason: "Empate por material insuficiente", check };
    } else if (this.repetitions() >= 3) {
      s = { over: true, result: "1/2-1/2", reason: "Empate por repetição tripla", check };
    } else if (pos.halfmove >= 100) {
      s = { over: true, result: "1/2-1/2", reason: "Empate pela regra dos 50 lances", check };
    } else {
      s = { over: false, result: "*", reason: "", check };
    }
    this.cachedStatus = s;
    return s;
  }

  /** Lista de lances em texto: "1. e4 e5 2. Nf3 ...". */
  pgn(): string {
    let out = "";
    for (let i = 0; i < this.sans.length; i++) {
      if (i % 2 === 0) out += `${i / 2 + 1}. `;
      out += `${this.sans[i]} `;
    }
    return out.trim();
  }
}
