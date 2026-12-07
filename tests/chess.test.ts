import { describe, expect, test } from "bun:test";
import { Game, insufficientMaterial } from "../src/chess/game.ts";
import { legalMoves, perft } from "../src/chess/movegen.ts";
import { Position } from "../src/chess/position.ts";
import { squareFromName } from "../src/chess/types.ts";

const KIWIPETE = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
const POS3 = "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1";
const POS4 = "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1";
const POS5 = "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8";

describe("perft (valida geração de lances e todas as regras especiais)", () => {
  test("posição inicial", () => {
    const p = Position.initial();
    expect(perft(p, 1)).toBe(20);
    expect(perft(p, 2)).toBe(400);
    expect(perft(p, 3)).toBe(8902);
    expect(perft(p, 4)).toBe(197281);
  });
  test("kiwipete (roque, en passant, promoção, clavagens)", () => {
    const p = Position.fromFen(KIWIPETE);
    expect(perft(p, 1)).toBe(48);
    expect(perft(p, 2)).toBe(2039);
    expect(perft(p, 3)).toBe(97862);
  });
  test("posição 3 (en passant com rei exposto)", () => {
    const p = Position.fromFen(POS3);
    expect(perft(p, 1)).toBe(14);
    expect(perft(p, 2)).toBe(191);
    expect(perft(p, 3)).toBe(2812);
    expect(perft(p, 4)).toBe(43238);
  });
  test("posição 4 (promoções e roque ilegal)", () => {
    const p = Position.fromFen(POS4);
    expect(perft(p, 1)).toBe(6);
    expect(perft(p, 2)).toBe(264);
    expect(perft(p, 3)).toBe(9467);
  });
  test("posição 5", () => {
    const p = Position.fromFen(POS5);
    expect(perft(p, 1)).toBe(44);
    expect(perft(p, 2)).toBe(1486);
    expect(perft(p, 3)).toBe(62379);
  });
});

describe("FEN", () => {
  test("ida e volta", () => {
    for (const fen of [KIWIPETE, POS3, POS4, POS5]) {
      expect(Position.fromFen(fen).toFen()).toBe(fen);
    }
  });
  test("lança erro em FEN inválido", () => {
    expect(() => Position.fromFen("lixo")).toThrow();
  });
});

const sq = squareFromName;

describe("regras da partida", () => {
  test("mate do louco", () => {
    const g = new Game();
    g.play(sq("f2"), sq("f3"));
    g.play(sq("e7"), sq("e5"));
    g.play(sq("g2"), sq("g4"));
    g.play(sq("d8"), sq("h4"));
    const s = g.status();
    expect(s.over).toBe(true);
    expect(s.result).toBe("0-1");
    expect(g.sans[g.sans.length - 1]).toBe("Qh4#");
  });

  test("afogamento é empate", () => {
    const g = new Game(Position.fromFen("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1"));
    const s = g.status();
    expect(s.over).toBe(true);
    expect(s.result).toBe("1/2-1/2");
    expect(s.reason).toContain("afogamento");
  });

  test("roque curto move rei e torre", () => {
    const g = new Game(Position.fromFen("r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1"));
    const m = g.play(sq("e1"), sq("g1"));
    expect(m).not.toBeNull();
    expect(g.position.board[sq("g1")]).toBe(6);
    expect(g.position.board[sq("f1")]).toBe(4);
    expect(g.sans[0]).toBe("O-O");
  });

  test("roque proibido atravessando casa atacada", () => {
    const p = Position.fromFen("4k3/8/8/8/8/8/5r2/R3K2R w KQ - 0 1");
    const moves = legalMoves(p).filter((m) => m.from === sq("e1"));
    expect(moves.some((m) => m.to === sq("g1"))).toBe(false);
    expect(moves.some((m) => m.to === sq("c1"))).toBe(true);
  });

  test("roque proibido com o rei em xeque", () => {
    const p = Position.fromFen("4k3/8/8/8/8/8/4r3/R3K2R w KQ - 0 1");
    const moves = legalMoves(p).filter((m) => m.from === sq("e1"));
    expect(moves.some((m) => Math.abs(m.to - m.from) === 2)).toBe(false);
  });

  test("en passant só no lance seguinte", () => {
    const g = new Game(Position.fromFen("4k3/8/8/8/3p4/8/4P3/4K3 w - - 0 1"));
    g.play(sq("e2"), sq("e4"));
    expect(g.legalMoves().some((m) => m.from === sq("d4") && m.to === sq("e3"))).toBe(true);
    g.play(sq("e8"), sq("d8"));
    g.play(sq("e1"), sq("e2"));
    g.play(sq("d8"), sq("e8"));
    expect(g.legalMoves().some((m) => m.flags & 2)).toBe(false);
  });

  test("en passant captura o peão certo", () => {
    const g = new Game(Position.fromFen("4k3/8/8/8/3p4/8/4P3/4K3 w - - 0 1"));
    g.play(sq("e2"), sq("e4"));
    g.play(sq("d4"), sq("e3"));
    expect(g.position.board[sq("e4")]).toBe(0);
    expect(g.position.board[sq("e3")]).toBe(9);
  });

  test("promoção em qualquer peça", () => {
    const p = Position.fromFen("8/P6k/8/8/8/8/8/K7 w - - 0 1");
    const promos = legalMoves(p).filter((m) => m.from === sq("a7"));
    expect(promos.map((m) => m.promotion).sort()).toEqual([2, 3, 4, 5]);
    const g = new Game(p);
    g.play(sq("a7"), sq("a8"), 2);
    expect(g.position.board[sq("a8")]).toBe(2);
  });

  test("material insuficiente", () => {
    expect(insufficientMaterial(Position.fromFen("8/8/4k3/8/8/3K4/8/8 w - - 0 1"))).toBe(true);
    expect(insufficientMaterial(Position.fromFen("8/8/4k3/8/8/3KB3/8/8 w - - 0 1"))).toBe(true);
    expect(insufficientMaterial(Position.fromFen("8/8/4k3/8/8/3KN3/8/8 w - - 0 1"))).toBe(true);
    expect(insufficientMaterial(Position.fromFen("8/8/4k3/8/8/3KP3/8/8 w - - 0 1"))).toBe(false);
    expect(insufficientMaterial(Position.fromFen("8/8/4k3/8/8/3KR3/8/8 w - - 0 1"))).toBe(false);
    expect(insufficientMaterial(Position.fromFen("8/8/4kn2/8/8/3KN3/8/8 w - - 0 1"))).toBe(false);
  });

  test("repetição tripla", () => {
    const g = new Game(Position.fromFen("4k3/8/8/8/8/8/8/R3K3 w - - 0 1"));
    const shuffle = () => {
      g.play(sq("a1"), sq("a2"));
      g.play(sq("e8"), sq("d8"));
      g.play(sq("a2"), sq("a1"));
      g.play(sq("d8"), sq("e8"));
    };
    shuffle();
    expect(g.status().over).toBe(false);
    shuffle();
    expect(g.status().over).toBe(true);
    expect(g.status().reason).toContain("repetição");
  });

  test("regra dos 50 lances", () => {
    const g = new Game(Position.fromFen("4k3/8/8/8/8/8/8/R3K3 w - - 100 80"));
    expect(g.status().over).toBe(true);
    expect(g.status().reason).toContain("50 lances");
  });

  test("desfazer restaura a posição", () => {
    const g = new Game();
    const fen = g.position.toFen();
    g.play(sq("e2"), sq("e4"));
    g.play(sq("e7"), sq("e5"));
    g.undo(2);
    expect(g.position.toFen()).toBe(fen);
    expect(g.moves.length).toBe(0);
  });

  test("SAN com desambiguação", () => {
    const g = new Game(Position.fromFen("4k3/8/8/8/8/8/4K3/R6R w - - 0 1"));
    g.play(sq("a1"), sq("d1"));
    expect(g.sans[0]).toBe("Rad1");
  });

  test("lance ilegal é recusado", () => {
    const g = new Game();
    expect(g.play(sq("e2"), sq("e5"))).toBeNull();
    expect(g.play(sq("e7"), sq("e5"))).toBeNull();
  });
});
