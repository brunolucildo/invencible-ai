/** Geração de lances: pseudo-legais e legais. */
import {
  BISHOP,
  BLACK,
  CASTLE_BK,
  CASTLE_BQ,
  CASTLE_WK,
  CASTLE_WQ,
  EMPTY,
  FLAG_CASTLE_K,
  FLAG_CASTLE_Q,
  FLAG_DOUBLE,
  FLAG_EP,
  KING,
  KNIGHT,
  type Move,
  PAWN,
  QUEEN,
  ROOK,
  WHITE,
  colorOf,
  pieceOf,
  typeOf,
} from "./types.ts";
import { KING_TARGETS, KNIGHT_TARGETS, Position, RAYS, makeMove } from "./position.ts";

const PROMOTIONS = [QUEEN, ROOK, BISHOP, KNIGHT];

function push(out: Move[], from: number, to: number, piece: number, captured: number, promotion = 0, flags = 0): void {
  out.push({ from, to, piece, captured, promotion, flags });
}

/**
 * Lances pseudo-legais (podem deixar o próprio rei em xeque).
 * Com `capturesOnly`, só capturas e promoções (usado na quiescence).
 */
export function pseudoMoves(pos: Position, capturesOnly = false): Move[] {
  const out: Move[] = [];
  const b = pos.board;
  const side = pos.side;
  const enemy = side === WHITE ? BLACK : WHITE;

  for (let from = 0; from < 64; from++) {
    const piece = b[from];
    if (piece === EMPTY || colorOf(piece) !== side) continue;
    const type = typeOf(piece);

    if (type === PAWN) {
      const dir = side === WHITE ? 8 : -8;
      const startRank = side === WHITE ? 1 : 6;
      const lastRank = side === WHITE ? 7 : 0;
      const f = from & 7;
      const r = from >> 3;
      const one = from + dir;
      if (one >= 0 && one < 64 && b[one] === EMPTY) {
        if (one >> 3 === lastRank) {
          for (const pr of PROMOTIONS) push(out, from, one, piece, EMPTY, pr);
        } else if (!capturesOnly) {
          push(out, from, one, piece, EMPTY);
          if (r === startRank && b[one + dir] === EMPTY) push(out, from, one + dir, piece, EMPTY, 0, FLAG_DOUBLE);
        }
      }
      for (const df of [-1, 1]) {
        const nf = f + df;
        if (nf < 0 || nf > 7) continue;
        const to = one + df;
        if (to < 0 || to > 63) continue;
        const target = b[to];
        if (target !== EMPTY && colorOf(target) === enemy) {
          if (to >> 3 === lastRank) {
            for (const pr of PROMOTIONS) push(out, from, to, piece, target, pr);
          } else {
            push(out, from, to, piece, target);
          }
        } else if (to === pos.ep && target === EMPTY) {
          push(out, from, to, piece, pieceOf(enemy, PAWN), 0, FLAG_EP);
        }
      }
      continue;
    }

    if (type === KNIGHT || type === KING) {
      const targets = type === KNIGHT ? KNIGHT_TARGETS[from] : KING_TARGETS[from];
      for (const to of targets) {
        const target = b[to];
        if (target === EMPTY) {
          if (!capturesOnly) push(out, from, to, piece, EMPTY);
        } else if (colorOf(target) === enemy) {
          push(out, from, to, piece, target);
        }
      }
      if (type === KING && !capturesOnly) genCastling(pos, from, piece, out);
      continue;
    }

    const rays = RAYS[from];
    const start = type === BISHOP ? 4 : 0;
    const end = type === ROOK ? 4 : 8;
    for (let d = start; d < end; d++) {
      for (const to of rays[d]) {
        const target = b[to];
        if (target === EMPTY) {
          if (!capturesOnly) push(out, from, to, piece, EMPTY);
          continue;
        }
        if (colorOf(target) === enemy) push(out, from, to, piece, target);
        break;
      }
    }
  }
  return out;
}

function genCastling(pos: Position, from: number, piece: number, out: Move[]): void {
  const b = pos.board;
  const side = pos.side;
  const enemy = side === WHITE ? BLACK : WHITE;
  const home = side === WHITE ? 4 : 60;
  if (from !== home) return;
  const kRight = side === WHITE ? CASTLE_WK : CASTLE_BK;
  const qRight = side === WHITE ? CASTLE_WQ : CASTLE_BQ;
  if (!(pos.castling & (kRight | qRight))) return;
  if (pos.isAttacked(home, enemy)) return;
  const rook = pieceOf(side, ROOK);
  if (
    pos.castling & kRight &&
    b[home + 3] === rook &&
    b[home + 1] === EMPTY &&
    b[home + 2] === EMPTY &&
    !pos.isAttacked(home + 1, enemy) &&
    !pos.isAttacked(home + 2, enemy)
  ) {
    push(out, home, home + 2, piece, EMPTY, 0, FLAG_CASTLE_K);
  }
  if (
    pos.castling & qRight &&
    b[home - 4] === rook &&
    b[home - 1] === EMPTY &&
    b[home - 2] === EMPTY &&
    b[home - 3] === EMPTY &&
    !pos.isAttacked(home - 1, enemy) &&
    !pos.isAttacked(home - 2, enemy)
  ) {
    push(out, home, home - 2, piece, EMPTY, 0, FLAG_CASTLE_Q);
  }
}

/** O lance deixa o rei de quem moveu a salvo? */
export function isLegalAfter(pos: Position, m: Move): boolean {
  const next = makeMove(pos, m);
  return !next.isAttacked(next.kings[pos.side], next.side);
}

/** Todos os lances legais da posição. */
export function legalMoves(pos: Position, capturesOnly = false): Move[] {
  const pseudo = pseudoMoves(pos, capturesOnly);
  const out: Move[] = [];
  for (const m of pseudo) if (isLegalAfter(pos, m)) out.push(m);
  return out;
}

/** Contagem de nós folha (perft) para validar o gerador. */
export function perft(pos: Position, depth: number): number {
  if (depth === 0) return 1;
  const moves = legalMoves(pos);
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) n += perft(makeMove(pos, m), depth - 1);
  return n;
}
