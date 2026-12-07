/** Posição de xadrez (imutável por convenção: makeMove devolve uma nova). */
import {
  BISHOP,
  BLACK,
  CASTLE_BK,
  CASTLE_BQ,
  CASTLE_WK,
  CASTLE_WQ,
  type Color,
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
  squareFromName,
  squareName,
  typeOf,
} from "./types.ts";

// ---------- Tabelas pré-computadas ----------

/** Raios: 0..3 ortogonais (N,S,E,W), 4..7 diagonais (NE,NW,SE,SW). */
const DIRS: [number, number][] = [
  [0, 1],
  [0, -1],
  [1, 0],
  [-1, 0],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1],
];

export const RAYS: number[][][] = [];
export const KNIGHT_TARGETS: number[][] = [];
export const KING_TARGETS: number[][] = [];

for (let sq = 0; sq < 64; sq++) {
  const f = sq & 7;
  const r = sq >> 3;
  RAYS.push(
    DIRS.map(([df, dr]) => {
      const ray: number[] = [];
      let nf = f + df;
      let nr = r + dr;
      while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
        ray.push(nr * 8 + nf);
        nf += df;
        nr += dr;
      }
      return ray;
    }),
  );
  const kn: number[] = [];
  for (const [df, dr] of [
    [1, 2],
    [2, 1],
    [-1, 2],
    [-2, 1],
    [1, -2],
    [2, -1],
    [-1, -2],
    [-2, -1],
  ] as [number, number][]) {
    const nf = f + df;
    const nr = r + dr;
    if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) kn.push(nr * 8 + nf);
  }
  KNIGHT_TARGETS.push(kn);
  const kg: number[] = [];
  for (const [df, dr] of DIRS) {
    const nf = f + df;
    const nr = r + dr;
    if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) kg.push(nr * 8 + nf);
  }
  KING_TARGETS.push(kg);
}

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const FEN_PIECES = "pnbrqk";

export class Position {
  board: Uint8Array;
  side: Color;
  castling: number;
  /** Casa de en passant (alvo da captura) ou -1. */
  ep: number;
  halfmove: number;
  fullmove: number;
  /** Casas dos reis [branco, preto]. */
  kings: [number, number];

  constructor(
    board: Uint8Array,
    side: Color,
    castling: number,
    ep: number,
    halfmove: number,
    fullmove: number,
    kings: [number, number],
  ) {
    this.board = board;
    this.side = side;
    this.castling = castling;
    this.ep = ep;
    this.halfmove = halfmove;
    this.fullmove = fullmove;
    this.kings = kings;
  }

  static initial(): Position {
    return Position.fromFen(START_FEN);
  }

  static fromFen(fen: string): Position {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) throw new Error(`FEN inválido: "${fen}"`);
    const board = new Uint8Array(64);
    const kings: [number, number] = [-1, -1];
    const rows = parts[0].split("/");
    if (rows.length !== 8) throw new Error(`FEN inválido (linhas): "${fen}"`);
    for (let i = 0; i < 8; i++) {
      const rank = 7 - i;
      let file = 0;
      for (const ch of rows[i]) {
        if (ch >= "1" && ch <= "8") {
          file += Number(ch);
          continue;
        }
        const lower = ch.toLowerCase();
        const type = FEN_PIECES.indexOf(lower) + 1;
        if (type === 0 || file > 7) throw new Error(`FEN inválido (peça): "${fen}"`);
        const color: Color = ch === lower ? BLACK : WHITE;
        const sq = rank * 8 + file;
        board[sq] = pieceOf(color, type);
        if (type === KING) kings[color] = sq;
        file++;
      }
      if (file !== 8) throw new Error(`FEN inválido (colunas): "${fen}"`);
    }
    if (kings[0] < 0 || kings[1] < 0) throw new Error(`FEN inválido (reis): "${fen}"`);
    const side: Color = parts[1] === "b" ? BLACK : WHITE;
    let castling = 0;
    if (parts[2].includes("K")) castling |= CASTLE_WK;
    if (parts[2].includes("Q")) castling |= CASTLE_WQ;
    if (parts[2].includes("k")) castling |= CASTLE_BK;
    if (parts[2].includes("q")) castling |= CASTLE_BQ;
    const ep = parts[3] === "-" ? -1 : squareFromName(parts[3]);
    const halfmove = parts[4] !== undefined ? Number(parts[4]) : 0;
    const fullmove = parts[5] !== undefined ? Number(parts[5]) : 1;
    return new Position(board, side, castling, ep, halfmove, fullmove, kings);
  }

  clone(): Position {
    return new Position(
      new Uint8Array(this.board),
      this.side,
      this.castling,
      this.ep,
      this.halfmove,
      this.fullmove,
      [this.kings[0], this.kings[1]],
    );
  }

  toFen(): string {
    const rows: string[] = [];
    for (let rank = 7; rank >= 0; rank--) {
      let row = "";
      let empty = 0;
      for (let file = 0; file < 8; file++) {
        const p = this.board[rank * 8 + file];
        if (p === EMPTY) {
          empty++;
          continue;
        }
        if (empty) {
          row += String(empty);
          empty = 0;
        }
        const ch = FEN_PIECES[typeOf(p) - 1];
        row += colorOf(p) === WHITE ? ch.toUpperCase() : ch;
      }
      if (empty) row += String(empty);
      rows.push(row);
    }
    let c = "";
    if (this.castling & CASTLE_WK) c += "K";
    if (this.castling & CASTLE_WQ) c += "Q";
    if (this.castling & CASTLE_BK) c += "k";
    if (this.castling & CASTLE_BQ) c += "q";
    return `${rows.join("/")} ${this.side === WHITE ? "w" : "b"} ${c || "-"} ${
      this.ep >= 0 ? squareName(this.ep) : "-"
    } ${this.halfmove} ${this.fullmove}`;
  }

  /** Chave de repetição (peças, lado, roque, en passant). */
  key(): string {
    let s = "";
    for (let i = 0; i < 64; i++) s += String.fromCharCode(48 + this.board[i]);
    return `${s}${this.side}${this.castling}${this.ep}`;
  }

  /** A casa `sq` é atacada por alguma peça da cor `by`? */
  isAttacked(sq: number, by: Color): boolean {
    const b = this.board;
    const f = sq & 7;
    const r = sq >> 3;
    // Peões: um peão branco em (r-1, f±1) ataca (r, f).
    if (by === WHITE) {
      if (r > 0) {
        if (f > 0 && b[sq - 9] === PAWN) return true;
        if (f < 7 && b[sq - 7] === PAWN) return true;
      }
    } else if (r < 7) {
      const bp = pieceOf(BLACK, PAWN);
      if (f > 0 && b[sq + 7] === bp) return true;
      if (f < 7 && b[sq + 9] === bp) return true;
    }
    const knight = pieceOf(by, KNIGHT);
    for (const t of KNIGHT_TARGETS[sq]) if (b[t] === knight) return true;
    const king = pieceOf(by, KING);
    for (const t of KING_TARGETS[sq]) if (b[t] === king) return true;
    const bishop = pieceOf(by, BISHOP);
    const rook = pieceOf(by, ROOK);
    const queen = pieceOf(by, QUEEN);
    const rays = RAYS[sq];
    for (let d = 0; d < 8; d++) {
      const slider = d < 4 ? rook : bishop;
      for (const t of rays[d]) {
        const p = b[t];
        if (p === EMPTY) continue;
        if (p === slider || p === queen) return true;
        break;
      }
    }
    return false;
  }

  inCheck(color: Color = this.side): boolean {
    return this.isAttacked(this.kings[color], color === WHITE ? BLACK : WHITE);
  }
}

const ROOK_CORNERS: Record<number, number> = {
  0: CASTLE_WQ,
  7: CASTLE_WK,
  56: CASTLE_BQ,
  63: CASTLE_BK,
};

/** Aplica um lance (assumido pseudo-legal) e devolve a nova posição. */
export function makeMove(pos: Position, m: Move): Position {
  const board = new Uint8Array(pos.board);
  const side = pos.side;
  const kings: [number, number] = [pos.kings[0], pos.kings[1]];
  let castling = pos.castling;

  board[m.from] = EMPTY;
  if (m.flags & FLAG_EP) {
    board[side === WHITE ? m.to - 8 : m.to + 8] = EMPTY;
  }
  board[m.to] = m.promotion ? pieceOf(side, m.promotion) : m.piece;

  if (m.flags & FLAG_CASTLE_K) {
    board[m.to + 1] = EMPTY;
    board[m.to - 1] = pieceOf(side, ROOK);
  } else if (m.flags & FLAG_CASTLE_Q) {
    board[m.to - 2] = EMPTY;
    board[m.to + 1] = pieceOf(side, ROOK);
  }

  if (typeOf(m.piece) === KING) {
    kings[side] = m.to;
    castling &= side === WHITE ? ~(CASTLE_WK | CASTLE_WQ) : ~(CASTLE_BK | CASTLE_BQ);
  }
  const fromRight = ROOK_CORNERS[m.from];
  if (fromRight) castling &= ~fromRight;
  const toRight = ROOK_CORNERS[m.to];
  if (toRight) castling &= ~toRight;

  const ep = m.flags & FLAG_DOUBLE ? (m.from + m.to) >> 1 : -1;
  const reset = typeOf(m.piece) === PAWN || m.captured !== EMPTY;
  return new Position(
    board,
    side === WHITE ? BLACK : WHITE,
    castling,
    ep,
    reset ? 0 : pos.halfmove + 1,
    side === BLACK ? pos.fullmove + 1 : pos.fullmove,
    kings,
  );
}
