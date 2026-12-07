import { describe, expect, test } from "bun:test";
import { Game } from "../src/chess/game.ts";
import { legalMoves } from "../src/chess/movegen.ts";
import { Position } from "../src/chess/position.ts";
import { ChessNet, H1, H2, OFF, VALUE_WEIGHT } from "../src/net/ChessNet.ts";
import { INPUT_DIM, encodeFeatures, moveIndex } from "../src/net/features.ts";
import { buildReport } from "../src/training/export.ts";
import { Trainer } from "../src/training/trainer.ts";
import { mulberry32 } from "../src/utils/rng.ts";

describe("features", () => {
  test("posição inicial: 32 peças + 4 roques, índices válidos e únicos", () => {
    const f = encodeFeatures(Position.initial());
    expect(f.n).toBe(36);
    const seen = new Set<number>();
    for (let i = 0; i < f.n; i++) {
      expect(f.idx[i]).toBeGreaterThanOrEqual(0);
      expect(f.idx[i]).toBeLessThan(INPUT_DIM);
      seen.add(f.idx[i]);
    }
    expect(seen.size).toBe(f.n);
  });

  test("é simétrica: a posição inicial vista pelas pretas é igual à das brancas", () => {
    const w = encodeFeatures(Position.initial());
    const b = encodeFeatures(Position.fromFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1"));
    expect(Array.from(b.idx.slice(0, b.n)).sort()).toEqual(Array.from(w.idx.slice(0, w.n)).sort());
  });

  test("índice do lance é espelhado para as pretas", () => {
    const white = legalMoves(Position.initial()).find((m) => m.from === 12 && m.to === 28)!; // e2e4
    const black = legalMoves(Position.fromFen("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1")).find(
      (m) => m.from === 52 && m.to === 36,
    )!; // e7e5
    expect(moveIndex(white, 0)).toBe(moveIndex(black, 1));
  });
});

describe("ChessNet", () => {
  const rng = mulberry32(7);

  test("tamanho do vetor de pesos bate com as camadas", () => {
    const net = ChessNet.random(rng);
    expect(net.w.length).toBe(OFF.total);
    expect(OFF.total).toBe(INPUT_DIM * H1 + H1 + H1 * H2 + H2 + 4096 * H2 + 4096 + H2 + 1);
  });

  test("política soma 1 sobre os lances legais e valor fica em (-1, 1)", () => {
    const net = ChessNet.random(rng);
    const pos = Position.initial();
    const moves = legalMoves(pos);
    const p = net.policyProbs(pos, moves);
    expect(p.length).toBe(20);
    expect(Array.from(p).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    expect(Math.abs(net.evaluate(pos))).toBeLessThan(1);
  });

  test("subpromoções recebem probabilidade 0", () => {
    const net = ChessNet.random(rng);
    const pos = Position.fromFen("8/P6k/8/8/8/8/8/K7 w - - 0 1");
    const moves = legalMoves(pos);
    const p = net.policyProbs(pos, moves);
    moves.forEach((m, i) => {
      if (m.promotion && m.promotion !== 5) expect(p[i]).toBe(0);
    });
    expect(Array.from(p).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
  });

  test("clone é independente e mutação altera os pesos", () => {
    const a = ChessNet.random(rng);
    const b = a.clone();
    expect(b.w).toEqual(a.w);
    b.mutate(rng, 0.05);
    expect(b.w).not.toEqual(a.w);
  });

  test("treino reduz a perda e memoriza um pequeno conjunto (backprop correto)", () => {
    const trainer = new Trainer({ players: 1, teacherDepth: 1 });
    const samples = [];
    const r = mulberry32(3);
    for (let i = 0; i < 12; i++) {
      let pos = Position.initial();
      for (let k = 0; k < 4 + i; k++) {
        const mv = legalMoves(pos);
        const m = mv[Math.floor(r() * mv.length)];
        const g = new Game(pos);
        g.playMove(m);
        pos = g.position;
      }
      const s = trainer.label(pos);
      if (s) samples.push(s);
    }
    expect(samples.length).toBeGreaterThan(8);
    const net = ChessNet.random(mulberry32(11));
    const first = net.trainBatch(samples, 0.003);
    let last = first;
    for (let i = 0; i < 250; i++) last = net.trainBatch(samples, 0.003);
    expect(last.loss).toBeLessThan(first.loss * 0.3);
    expect(last.accuracy).toBeGreaterThanOrEqual(0.9);
    expect(net.validate(samples).accuracy).toBeGreaterThanOrEqual(0.9);
  });

  test("gradiente numérico concorda com a retropropagação", () => {
    // Um passo de SGD "puro" via Adam com lr minúsculo move cada peso na direção -sinal(grad).
    const trainer = new Trainer({ players: 1, teacherDepth: 1 });
    const s = trainer.label(Position.initial())!;
    const net = ChessNet.random(mulberry32(5));
    const loss = (n: ChessNet) => {
      const m = n.clone().trainBatch([s], 0); // lr 0: só mede a perda
      return m.policyLoss + VALUE_WEIGHT * m.valueLoss;
    };
    const before = net.w.slice();
    const base = loss(net);
    // Perturba alguns pesos de cada bloco e compara a variação prevista com a medida.
    const probes: number[] = [];
    for (let j = 0; j < 16; j++) probes.push(OFF.b1 + j, OFF.W1 + s.idx[0] * H1 + j, OFF.Wv + j, OFF.b2 + j);
    for (let j = 0; j < 40; j++) probes.push(OFF.W2 + j * 37, OFF.Wp + s.legal[s.target] * H2 + j, OFF.Wp + s.legal[(s.target + 1) % s.legal.length] * H2 + j);
    const eps = 1e-2;
    const moved = net.clone();
    net.trainBatch([s], 1e-4); // aplica um passo minúsculo
    let checked = 0;
    for (const i of probes) {
      const delta = net.w[i] - before[i]; // = -lr * sinal(grad) (Adam no primeiro passo)
      if (Math.abs(delta) < 1e-9) continue;
      const plus = moved.clone();
      plus.w[i] += eps;
      const minus = moved.clone();
      minus.w[i] -= eps;
      const numeric = (loss(plus) - loss(minus)) / (2 * eps);
      // Sinal do gradiente numérico deve ser o oposto do deslocamento aplicado.
      expect(Math.sign(numeric)).toBe(-Math.sign(delta));
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(30);
    expect(base).toBeGreaterThan(0);
  });
});

describe("Trainer", () => {
  test("ticks coletam dados, treinam, jogam torneio e completam gerações", () => {
    const t = new Trainer({ players: 3, minBuffer: 60, validationSize: 24, bufferSize: 400, maxPlies: 60 });
    let guard = 0;
    while (t.generation < 1 && guard++ < 4000) t.tick(30);
    const s = t.stats();
    expect(s.phase).toBe("treinando");
    expect(s.generation).toBeGreaterThanOrEqual(1);
    expect(s.trainSteps).toBeGreaterThan(10);
    expect(s.games).toBeGreaterThanOrEqual(6); // 3 pares + 3 contra o bot
    expect(s.history.length).toBe(s.generation);
    expect(s.best.accuracy).toBeGreaterThan(0);
    const total = s.players.reduce((a, p) => a + p.games, 0);
    expect(total).toBeGreaterThan(0);
  }, 120000);

  test("é determinístico dado o mesmo seed (a menos do relógio)", () => {
    const run = () => {
      const t = new Trainer({ players: 2, minBuffer: 30, validationSize: 12, seed: 99 });
      // Dados de treino não dependem do relógio: gera as mesmas amostras e passos.
      for (let i = 0; i < 20; i++) (t as unknown as { collectSample(): void }).collectSample();
      return t.samplesCollected;
    };
    expect(run()).toBe(run());
  });
});

describe("exportação de métricas", () => {
  test("relatório traz todas as gerações, o resumo e o registro, e é JSON válido", () => {
    const t = new Trainer({ players: 3, minBuffer: 60, validationSize: 24, bufferSize: 400, maxPlies: 60 });
    let guard = 0;
    while (t.generation < 2 && guard++ < 6000) t.tick(30);
    const r = buildReport(t, "2026-01-01T00:00:00.000Z");
    expect(r.geracoes.length).toBe(t.generation);
    expect(r.geracoes[r.geracoes.length - 1].generation).toBe(t.generation);
    expect(r.geracoes[0].trainSteps).toBeGreaterThan(0);
    expect(r.resumo.geracoes).toBe(t.generation);
    expect(r.resumo.passosDeTreino).toBe(t.trainSteps);
    expect(r.resumo.tempoAtivoSegundos).toBeGreaterThan(0);
    expect(r.jogadores.length).toBe(3);
    expect(r.registro.length).toBeGreaterThanOrEqual(t.log.length);
    expect(JSON.parse(JSON.stringify(r)).formato).toBe("invencible-ia/metricas-v1");
  }, 120000);
});

describe("busca em feixe da rede", () => {
  test("devolve sempre um lance legal, em posições variadas", () => {
    const net = ChessNet.random(mulberry32(21));
    for (const fen of [
      "6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1",
      "4k3/8/2p5/3p4/8/8/3Q4/4K3 w - - 0 1",
      "8/P6k/8/8/8/8/8/K7 w - - 0 1",
      "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1",
    ]) {
      const pos = Position.fromFen(fen);
      const moves = legalMoves(pos);
      expect(moves).toContain(net.pickMoveBeam(pos, moves));
    }
  });

  test("dá o mate em 1 quando a rede já o prefere ou o valor o reconhece", () => {
    // Treina a rede um pouco no próprio mate em 1 para checar que o feixe o encontra.
    const trainer = new Trainer({ players: 1, teacherDepth: 2 });
    const pos = Position.fromFen("6k1/5ppp/8/8/8/8/8/R3K3 w - - 0 1");
    const s = trainer.label(pos)!;
    const net = ChessNet.random(mulberry32(4));
    for (let i = 0; i < 80; i++) net.trainBatch([s], 0.003);
    const moves = legalMoves(pos);
    const m = net.pickMoveBeam(pos, moves);
    expect(m.from).toBe(0); // torre em a1
    expect(m.to).toBe(56); // a8#
  });
});
