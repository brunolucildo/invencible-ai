import { describe, expect, test } from "bun:test";
import { evaluate } from "../src/chess/evaluation.ts";
import { Game } from "../src/chess/game.ts";
import { legalMoves } from "../src/chess/movegen.ts";
import { Position } from "../src/chess/position.ts";
import { MATE, search } from "../src/chess/search.ts";
import { moveToUci } from "../src/chess/types.ts";

const best = (fen: string, depth: number, maxNodes = 300000) => {
  const pos = Position.fromFen(fen);
  return search(pos, legalMoves(pos), { depth, maxNodes });
};

describe("avaliação", () => {
  test("posição inicial é equilibrada", () => {
    expect(Math.abs(evaluate(Position.initial()))).toBeLessThan(30);
  });
  test("ter uma dama a mais é muito bom, na ótica de quem joga", () => {
    const w = evaluate(Position.fromFen("4k3/8/8/8/8/8/8/3QK3 w - - 0 1"));
    const b = evaluate(Position.fromFen("4k3/8/8/8/8/8/8/3QK3 b - - 0 1"));
    expect(w).toBeGreaterThan(700);
    expect(b).toBeLessThan(-700);
  });
  test("material insuficiente avalia 0", () => {
    expect(evaluate(Position.fromFen("4k3/8/8/8/8/8/8/3NK3 w - - 0 1"))).toBe(0);
  });
});

describe("busca", () => {
  test("acha mate em 1", () => {
    const r = best("6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1", 2);
    expect(r.move && moveToUci(r.move)).toBe("a1a8");
    expect(r.score).toBeGreaterThan(MATE - 10);
  });
  test("captura a dama indefesa", () => {
    const r = best("4k3/8/8/3q4/8/8/8/3RK3 w - - 0 1", 2);
    expect(r.move && moveToUci(r.move)).toBe("d1d5");
  });
  test("não deixa a dama de graça (ve a recaptura)", () => {
    // Dxd5 perderia a dama para o peão em c6: a busca deve preferir outro lance.
    const r = best("4k3/8/2p5/3p4/8/8/3Q4/4K3 w - - 0 1", 3);
    expect(r.move && moveToUci(r.move)).not.toBe("d2d5");
  });
  test("mate em 2 (profundidade 4)", () => {
    // Rei preto no canto, duas torres: Ta7+ e Th8#.
    const r = best("7k/8/8/8/8/8/R7/1R2K3 w - - 0 1", 4);
    expect(r.score).toBeGreaterThan(MATE - 10);
  });
  test("evita afogar quando está ganhando", () => {
    const pos = Position.fromFen("7k/8/5K2/8/8/8/8/6Q1 w - - 0 1");
    const r = search(pos, legalMoves(pos), { depth: 3, maxNodes: 200000 });
    const g = new Game(pos);
    g.play(r.move!.from, r.move!.to);
    expect(g.status().reason).not.toContain("afogamento");
  });
  test("é determinístico", () => {
    const fen = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";
    const a = best(fen, 3);
    const b = best(fen, 3);
    expect(a.move && moveToUci(a.move)).toBe(b.move && moveToUci(b.move));
    expect(a.nodes).toBe(b.nodes);
  });
  test("respeita o orçamento de nós", () => {
    const r = best(Position.initial().toFen(), 8, 5000);
    expect(r.nodes).toBeLessThan(5100);
    expect(r.move).not.toBeNull();
  });
});

describe("bônus da política", () => {
  test("não faz a busca preferir um lance que perde material", async () => {
    const { ChessNet } = await import("../src/net/ChessNet.ts");
    const { mulberry32 } = await import("../src/utils/rng.ts");
    // Rede aleatória (seed 1) gosta de b7b5/f7f5, que entregam material depois de 1.e4.
    const net = ChessNet.random(mulberry32(1));
    const pos = Position.fromFen("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1");
    const moves = legalMoves(pos);
    const plain = search(pos, moves, { depth: 4, maxNodes: 1_000_000 });
    for (const depth of [2, 3, 4]) {
      const r = search(pos, moves, { depth, maxNodes: 1_000_000, policy: net, policyBonus: 25 });
      expect(r.move && moveToUci(r.move)).not.toBe("b7b5");
      // Com o bônus, a nota nunca passa da melhor nota sem rede por mais que o bônus máximo.
      expect(r.score).toBeLessThan(plain.score + 25 + 40);
    }
  });
});
