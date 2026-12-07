/** Avaliação estática clássica (professor da rede): material, tabelas de casas e estrutura. */
import { Position } from "./position.ts";
import { BISHOP, BLACK, EMPTY, KING, KNIGHT, PAWN, QUEEN, ROOK, WHITE, colorOf, typeOf } from "./types.ts";

export const PIECE_VALUE = [0, 100, 320, 330, 500, 900, 0];

const centerDist = (sq: number): number => Math.max(Math.abs((sq & 7) - 3.5), Math.abs((sq >> 3) - 3.5));

/** Tabelas na ótica das brancas (casa 0 = a1); as pretas espelham com `sq ^ 56`. */
const PST: number[][] = [[], [], [], [], [], [], []];
const KING_END: number[] = [];

(function buildTables() {
  const advance = [0, 0, 5, 12, 25, 45, 80, 0];
  const centerFile = [0, 0, 4, 9, 9, 4, 0, 0];
  for (let sq = 0; sq < 64; sq++) {
    const f = sq & 7;
    const r = sq >> 3;
    const cd = centerDist(sq);
    PST[PAWN][sq] = advance[r] + (r >= 2 && r <= 4 ? centerFile[f] : 0);
    PST[KNIGHT][sq] = Math.round((3.5 - cd) * 16 - 25);
    PST[BISHOP][sq] = Math.round((3.5 - cd) * 8 - 8);
    PST[ROOK][sq] = (r === 6 ? 15 : 0) + (f === 3 || f === 4 ? 4 : 0);
    PST[QUEEN][sq] = Math.round((3.5 - cd) * 4 - 6);
    PST[KING][sq] = Math.round(-12 * r + 9 * Math.abs(f - 3.5));
    KING_END[sq] = Math.round((3.5 - cd) * 14 - 10);
  }
  // Bônus para o rei roqueado (g1/c1).
  PST[KING][6] += 22;
  PST[KING][2] += 14;
})();

const PASSED_BONUS = [0, 0, 10, 20, 35, 60, 100, 0];
const MAX_PHASE_MATERIAL = 6400;

/** Avaliação em centipeões do ponto de vista de quem joga. */
export function evaluate(pos: Position): number {
  const b = pos.board;
  let mgScore = 0;
  let egKing = 0;
  let material = 0;
  let nonPawn = 0;
  const bishops = [0, 0];
  const pawnsOnFile = [new Int8Array(8), new Int8Array(8)];
  const maxRank = [new Int8Array(8).fill(-1), new Int8Array(8).fill(-1)];
  const minRank = [new Int8Array(8).fill(8), new Int8Array(8).fill(8)];
  let minors = 0;
  let heavy = 0;
  const rooks: number[][] = [[], []];

  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq];
    if (p === EMPTY) continue;
    const color = colorOf(p);
    const t = typeOf(p);
    const sign = color === WHITE ? 1 : -1;
    const idx = color === WHITE ? sq : sq ^ 56;
    material += sign * PIECE_VALUE[t];
    if (t === KING) {
      mgScore += sign * PST[KING][idx];
      egKing += sign * KING_END[idx];
      continue;
    }
    mgScore += sign * PST[t][idx];
    if (t === PAWN) {
      const f = sq & 7;
      const r = sq >> 3;
      pawnsOnFile[color][f]++;
      if (r > maxRank[color][f]) maxRank[color][f] = r;
      if (r < minRank[color][f]) minRank[color][f] = r;
    } else {
      nonPawn += PIECE_VALUE[t];
      if (t === BISHOP) {
        bishops[color]++;
        minors++;
      } else if (t === KNIGHT) minors++;
      else heavy++;
      if (t === ROOK) rooks[color].push(sq & 7);
    }
  }

  // Sem peões, torres ou damas e com no máximo uma peça menor: não há mate possível.
  if (heavy === 0 && minors <= 1 && pawnsOnFile[0].every((n, i) => n === 0 && pawnsOnFile[1][i] === 0)) return 0;

  const phase = Math.min(1, nonPawn / MAX_PHASE_MATERIAL);
  let score = material + mgScore;
  // O rei ativo vale mais no final: troca a tabela de meio-jogo pela de final.
  score += Math.round((1 - phase) * egKing);

  if (bishops[0] >= 2) score += 30;
  if (bishops[1] >= 2) score -= 30;

  for (const color of [WHITE, BLACK] as const) {
    const sign = color === WHITE ? 1 : -1;
    const enemy = color === WHITE ? BLACK : WHITE;
    const own = pawnsOnFile[color];
    const opp = pawnsOnFile[enemy];
    for (let f = 0; f < 8; f++) {
      const n = own[f];
      if (n === 0) continue;
      if (n > 1) score -= sign * 12 * (n - 1);
      const left = f > 0 ? own[f - 1] : 0;
      const right = f < 7 ? own[f + 1] : 0;
      if (left === 0 && right === 0) score -= sign * 10;
      // Peão passado: nenhum peão inimigo à frente nas colunas vizinhas.
      let passed = true;
      for (let g = Math.max(0, f - 1); g <= Math.min(7, f + 1) && passed; g++) {
        if (opp[g] === 0) continue;
        if (color === WHITE ? maxRank[enemy][g] > maxRank[color][f] : minRank[enemy][g] < minRank[color][f]) passed = false;
      }
      if (passed) {
        const rank = color === WHITE ? maxRank[color][f] : 7 - minRank[color][f];
        score += sign * PASSED_BONUS[rank];
      }
    }
    for (const f of rooks[color]) {
      if (own[f] === 0) score += sign * (opp[f] === 0 ? 14 : 7);
    }
  }

  score += pos.side === WHITE ? 8 : -8;
  return pos.side === WHITE ? score : -score;
}
