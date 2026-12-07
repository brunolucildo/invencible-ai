/** Tipos e constantes do motor de xadrez. Casa 0 = a1, casa 63 = h8 (sq = rank * 8 + file). */

export type Color = 0 | 1;

export const WHITE: Color = 0;
export const BLACK: Color = 1;

export const EMPTY = 0;
export const PAWN = 1;
export const KNIGHT = 2;
export const BISHOP = 3;
export const ROOK = 4;
export const QUEEN = 5;
export const KING = 6;

/** Direitos de roque (bits). */
export const CASTLE_WK = 1;
export const CASTLE_WQ = 2;
export const CASTLE_BK = 4;
export const CASTLE_BQ = 8;

/** Flags de lance (bits). */
export const FLAG_DOUBLE = 1;
export const FLAG_EP = 2;
export const FLAG_CASTLE_K = 4;
export const FLAG_CASTLE_Q = 8;

export interface Move {
  from: number;
  to: number;
  /** Peça que se move (código com cor). */
  piece: number;
  /** Peça capturada (código com cor) ou 0. No en passant, é o peão capturado. */
  captured: number;
  /** Tipo da peça de promoção (KNIGHT..QUEEN) ou 0. */
  promotion: number;
  flags: number;
}

export type GameResult = "1-0" | "0-1" | "1/2-1/2" | "*";

export interface GameStatus {
  over: boolean;
  result: GameResult;
  /** Motivo em português (vazio enquanto a partida segue). */
  reason: string;
  check: boolean;
}

export const pieceOf = (color: Color, type: number): number => type | (color === BLACK ? 8 : 0);
export const colorOf = (piece: number): Color => ((piece & 8) !== 0 ? BLACK : WHITE);
export const typeOf = (piece: number): number => piece & 7;
export const fileOf = (sq: number): number => sq & 7;
export const rankOf = (sq: number): number => sq >> 3;

export const FILES = "abcdefgh";
export const squareName = (sq: number): string => FILES[sq & 7] + String((sq >> 3) + 1);
export const squareFromName = (name: string): number => {
  const f = FILES.indexOf(name[0]);
  const r = Number(name[1]) - 1;
  if (f < 0 || !(r >= 0 && r < 8)) return -1;
  return r * 8 + f;
};

export const moveToUci = (m: Move): string =>
  squareName(m.from) + squareName(m.to) + (m.promotion ? "nbrq"[m.promotion - 2] : "");
