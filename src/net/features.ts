/**
 * Codificação da posição para a rede.
 *
 * A posição é vista SEMPRE do ponto de vista de quem joga (o tabuleiro é espelhado quando
 * jogam as pretas), assim a rede aprende uma vez só em vez de duas (brancas e pretas).
 *
 * Entrada esparsa (781 entradas, ~38 ativas):
 *   0..767    12 planos de peças (6 minhas + 6 do adversário) x 64 casas
 *   768..771  direitos de roque: meu rei, minha dama, rei adversário, dama adversária
 *   772..779  coluna de en passant (one-hot)
 *   780       relógio dos 50 lances (valor escalar 0..1)
 */
import type { Position } from "../chess/position.ts";
import { CASTLE_BK, CASTLE_BQ, CASTLE_WK, CASTLE_WQ, EMPTY, type Move, WHITE, colorOf, typeOf } from "../chess/types.ts";

export const INPUT_DIM = 781;
export const POLICY_DIM = 4096;
export const MAX_ACTIVE = 48;

export interface Features {
  /** Índices das entradas ativas. */
  idx: Int32Array;
  /** Valor de cada entrada ativa (1 para one-hot). */
  val: Float32Array;
  n: number;
}

export function newFeatures(): Features {
  return { idx: new Int32Array(MAX_ACTIVE), val: new Float32Array(MAX_ACTIVE), n: 0 };
}

/** Copia compacta (para guardar em amostras de treino). */
export function copyFeatures(f: Features): Features {
  return { idx: f.idx.slice(0, f.n), val: f.val.slice(0, f.n), n: f.n };
}

const mirror = (sq: number, me: number): number => (me === WHITE ? sq : sq ^ 56);

export function encodeFeatures(pos: Position, out: Features = newFeatures()): Features {
  const me = pos.side;
  let n = 0;
  const b = pos.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq];
    if (p === EMPTY) continue;
    const plane = (colorOf(p) === me ? 0 : 6) + typeOf(p) - 1;
    out.idx[n] = plane * 64 + mirror(sq, me);
    out.val[n++] = 1;
  }
  const c = pos.castling;
  const own = me === WHITE ? [CASTLE_WK, CASTLE_WQ] : [CASTLE_BK, CASTLE_BQ];
  const opp = me === WHITE ? [CASTLE_BK, CASTLE_BQ] : [CASTLE_WK, CASTLE_WQ];
  if (c & own[0]) (out.idx[n] = 768), (out.val[n++] = 1);
  if (c & own[1]) (out.idx[n] = 769), (out.val[n++] = 1);
  if (c & opp[0]) (out.idx[n] = 770), (out.val[n++] = 1);
  if (c & opp[1]) (out.idx[n] = 771), (out.val[n++] = 1);
  if (pos.ep >= 0) (out.idx[n] = 772 + (pos.ep & 7)), (out.val[n++] = 1);
  if (pos.halfmove > 0) (out.idx[n] = 780), (out.val[n++] = Math.min(pos.halfmove, 100) / 100);
  out.n = n;
  return out;
}

/** Índice (0..4095) do lance na saída da política, na ótica de quem joga. */
export function moveIndex(m: Move, side: number): number {
  return mirror(m.from, side) * 64 + mirror(m.to, side);
}
