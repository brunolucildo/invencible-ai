/**
 * Rede neural de xadrez (política + valor), escrita à mão em typed arrays, sem dependências.
 *
 *   entrada esparsa (781) -> Dense 128 + ReLU -> Dense 64 + ReLU -+-> política (4096 logits: de x para)
 *                                                                 +-> valor (tanh, -1..1, ótica de quem joga)
 *
 * Por que não o autograd do mini-claude? A cabeça de política tem 4096 saídas, mas só os lances
 * LEGAIS (~35) importam: calculamos, treinamos e atualizamos apenas essas linhas. A primeira camada
 * também só toca as ~38 entradas ativas. Resultado: ~16 mil multiplicações por amostra, sem
 * alocar nada, o que deixa o treino rodar no navegador em tempo real.
 */
import { encodeFeatures, type Features, INPUT_DIM, moveIndex, newFeatures, POLICY_DIM } from "./features.ts";
import { legalMoves } from "../chess/movegen.ts";
import { type Position, makeMove } from "../chess/position.ts";
import { type Move, QUEEN } from "../chess/types.ts";
import type { PolicyProvider } from "../chess/search.ts";
import { type Rng, gaussian } from "../utils/rng.ts";

export const H1 = 128;
export const H2 = 64;

/** Deslocamentos de cada bloco no vetor plano de pesos. */
export const OFF = (() => {
  let o = 0;
  const take = (n: number) => {
    const at = o;
    o += n;
    return at;
  };
  return {
    W1: take(INPUT_DIM * H1),
    b1: take(H1),
    W2: take(H1 * H2),
    b2: take(H2),
    Wp: take(POLICY_DIM * H2),
    bp: take(POLICY_DIM),
    Wv: take(H2),
    bv: take(1),
    total: o,
  };
})();

export interface Sample {
  idx: Int32Array;
  val: Float32Array;
  n: number;
  /** Índices (0..4095) dos lances legais distintos. */
  legal: Int32Array;
  /** Posição do lance-alvo dentro de `legal`. */
  target: number;
  /** Valor-alvo em (-1, 1), ótica de quem joga. */
  value: number;
}

export interface TrainMetrics {
  loss: number;
  policyLoss: number;
  valueLoss: number;
  accuracy: number;
}

/** Peso da perda de valor frente à de política (medido: 3 melhora o valor sem piorar a política). */
export const VALUE_WEIGHT = 3;

export class ChessNet implements PolicyProvider {
  readonly w: Float32Array;
  // Buffers de ativação (reaproveitados).
  readonly h1 = new Float32Array(H1);
  readonly h2 = new Float32Array(H2);
  private readonly dh1 = new Float32Array(H1);
  private readonly dh2 = new Float32Array(H2);
  private logits = new Float32Array(128);
  private probs = new Float32Array(128);
  private readonly feat = newFeatures();
  value = 0;

  // Estado do Adam (criado sob demanda).
  private g: Float32Array | null = null;
  private m: Float32Array | null = null;
  private v: Float32Array | null = null;
  private step = 0;
  private touchedIn = new Uint8Array(INPUT_DIM);
  private touchedOut = new Uint8Array(POLICY_DIM);
  private listIn: number[] = [];
  private listOut: number[] = [];

  constructor(weights?: Float32Array) {
    this.w = weights ?? new Float32Array(OFF.total);
  }

  static random(rng: Rng): ChessNet {
    const net = new ChessNet();
    const fill = (off: number, n: number, std: number) => {
      for (let i = 0; i < n; i++) net.w[off + i] = gaussian(rng) * std;
    };
    fill(OFF.W1, INPUT_DIM * H1, 0.2);
    fill(OFF.W2, H1 * H2, Math.sqrt(2 / H1));
    fill(OFF.Wp, POLICY_DIM * H2, 0.05);
    fill(OFF.Wv, H2, Math.sqrt(1 / H2));
    return net;
  }

  clone(): ChessNet {
    return new ChessNet(this.w.slice());
  }

  /** Soma ruído gaussiano a todos os pesos (mutação evolutiva). */
  mutate(rng: Rng, std: number): void {
    for (let i = 0; i < this.w.length; i++) this.w[i] += gaussian(rng) * std;
    this.resetOptimizer();
  }

  resetOptimizer(): void {
    this.m = null;
    this.v = null;
    this.g = null;
    this.step = 0;
  }

  private ensureBuffers(n: number): void {
    if (this.logits.length < n) {
      this.logits = new Float32Array(n * 2);
      this.probs = new Float32Array(n * 2);
    }
  }

  /** Camadas ocultas e valor a partir de uma entrada esparsa. */
  private hidden(f: Features): void {
    const w = this.w;
    const h1 = this.h1;
    const h2 = this.h2;
    for (let j = 0; j < H1; j++) h1[j] = w[OFF.b1 + j];
    for (let k = 0; k < f.n; k++) {
      const base = OFF.W1 + f.idx[k] * H1;
      const x = f.val[k];
      for (let j = 0; j < H1; j++) h1[j] += x * w[base + j];
    }
    for (let j = 0; j < H1; j++) if (h1[j] < 0) h1[j] = 0;
    for (let j = 0; j < H2; j++) h2[j] = w[OFF.b2 + j];
    for (let i = 0; i < H1; i++) {
      const a = h1[i];
      if (a === 0) continue;
      const base = OFF.W2 + i * H2;
      for (let j = 0; j < H2; j++) h2[j] += a * w[base + j];
    }
    for (let j = 0; j < H2; j++) if (h2[j] < 0) h2[j] = 0;
    let z = w[OFF.bv];
    for (let j = 0; j < H2; j++) z += w[OFF.Wv + j] * h2[j];
    this.value = Math.tanh(z);
  }

  private logitOf(k: number): number {
    const w = this.w;
    const base = OFF.Wp + k * H2;
    let z = w[OFF.bp + k];
    for (let j = 0; j < H2; j++) z += w[base + j] * this.h2[j];
    return z;
  }

  /** Valor da posição (-1..1) para quem joga. */
  evaluate(pos: Position): number {
    this.hidden(encodeFeatures(pos, this.feat));
    return this.value;
  }

  /**
   * Probabilidades dos lances legais (softmax só entre eles), alinhadas a `moves`.
   * Subpromoções recebem 0: a rede só escolhe entre as demais.
   */
  policyProbs(pos: Position, moves: Move[]): Float32Array {
    const out = new Float32Array(moves.length);
    this.hidden(encodeFeatures(pos, this.feat));
    this.ensureBuffers(moves.length);
    let max = -Infinity;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (m.promotion && m.promotion !== QUEEN) continue;
      const z = this.logitOf(moveIndex(m, pos.side));
      this.logits[i] = z;
      if (z > max) max = z;
    }
    let sum = 0;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (m.promotion && m.promotion !== QUEEN) continue;
      const e = Math.exp(this.logits[i] - max);
      out[i] = e;
      sum += e;
    }
    if (sum > 0) for (let i = 0; i < out.length; i++) out[i] /= sum;
    return out;
  }

  /** Melhor lance segundo a política (temperatura 0 = argmax; >0 = amostragem). */
  pickMove(pos: Position, moves: Move[], rng?: Rng, temperature = 0): Move {
    const p = this.policyProbs(pos, moves);
    if (temperature <= 0 || !rng) {
      let best = 0;
      for (let i = 1; i < p.length; i++) if (p[i] > p[best]) best = i;
      return moves[best];
    }
    let sum = 0;
    const q = new Float32Array(p.length);
    for (let i = 0; i < p.length; i++) {
      q[i] = Math.pow(p[i], 1 / temperature);
      sum += q[i];
    }
    let r = rng() * sum;
    for (let i = 0; i < q.length; i++) {
      r -= q[i];
      if (r <= 0) return moves[i];
    }
    return moves[moves.length - 1];
  }

  /**
   * Busca em feixe de 2 lances, só com a rede: a política escolhe os `rootK` lances candidatos e, para
   * cada um, as respostas do adversário (as `replyK` mais prováveis + todas as capturas); a cabeça de
   * valor avalia as posições finais e o adversário escolhe a pior resposta para nós (minimax).
   * Enxerga recapturas e mates em 1, o que a política pura não consegue.
   */
  pickMoveBeam(pos: Position, moves: Move[], rootK = 8, replyK = 5): Move {
    const p = this.policyProbs(pos, moves);
    const order = moves.map((_, i) => i).filter((i) => p[i] > 0);
    order.sort((a, b) => p[b] - p[a]);
    // Capturas sempre entram entre os candidatos da raiz (senão a rede pode ignorar material de graça).
    const roots = order.slice(0, rootK);
    for (const i of order.slice(rootK)) if (moves[i].captured && roots.length < rootK + 4) roots.push(i);

    let best = roots[0] ?? 0;
    let bestScore = -Infinity;
    for (const i of roots) {
      const child = makeMove(pos, moves[i]);
      const replies = legalMoves(child);
      let score: number;
      if (replies.length === 0) {
        score = child.inCheck() ? 10 : 0; // mate dado vale muito; afogamento vale empate
      } else {
        const pr = this.policyProbs(child, replies);
        const idx = replies.map((_, k) => k).filter((k) => pr[k] > 0);
        idx.sort((a, b) => pr[b] - pr[a]);
        const chosen = idx.slice(0, replyK);
        for (const k of idx.slice(replyK)) if (replies[k].captured) chosen.push(k);
        score = Infinity;
        for (const k of chosen) {
          const grand = makeMove(child, replies[k]);
          // Valor do ponto de vista de quem joga em `grand` (= nós). O adversário minimiza.
          const v = this.evaluate(grand);
          if (v < score) score = v;
        }
      }
      score += 0.15 * Math.log(Math.max(p[i], 1e-6)); // desempate a favor da política
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return moves[best];
  }

  /** Treina um lote (gradiente médio + Adam esparso). Devolve as métricas do lote. */
  trainBatch(samples: Sample[], lr: number): TrainMetrics {
    if (samples.length === 0) return { loss: 0, policyLoss: 0, valueLoss: 0, accuracy: 0 };
    if (!this.g) {
      this.g = new Float32Array(OFF.total);
      this.m = new Float32Array(OFF.total);
      this.v = new Float32Array(OFF.total);
    }
    const g = this.g;
    const w = this.w;
    let policyLoss = 0;
    let valueLoss = 0;
    let correct = 0;
    const h1 = this.h1;
    const h2 = this.h2;
    const dh1 = this.dh1;
    const dh2 = this.dh2;

    for (const s of samples) {
      const f: Features = { idx: s.idx, val: s.val, n: s.n };
      this.hidden(f);
      const nl = s.legal.length;
      this.ensureBuffers(nl);
      // Softmax entre os lances legais.
      let max = -Infinity;
      let argmax = 0;
      for (let i = 0; i < nl; i++) {
        const z = this.logitOf(s.legal[i]);
        this.logits[i] = z;
        if (z > max) {
          max = z;
          argmax = i;
        }
      }
      let sum = 0;
      for (let i = 0; i < nl; i++) {
        const e = Math.exp(this.logits[i] - max);
        this.probs[i] = e;
        sum += e;
      }
      for (let i = 0; i < nl; i++) this.probs[i] /= sum;
      policyLoss += -Math.log(Math.max(this.probs[s.target], 1e-9));
      if (argmax === s.target) correct++;
      const dv = this.value - s.value;
      valueLoss += dv * dv;

      // Retropropagação.
      dh2.fill(0);
      for (let i = 0; i < nl; i++) {
        const k = s.legal[i];
        const d = this.probs[i] - (i === s.target ? 1 : 0);
        const base = OFF.Wp + k * H2;
        for (let j = 0; j < H2; j++) {
          g[base + j] += d * h2[j];
          dh2[j] += d * w[base + j];
        }
        g[OFF.bp + k] += d;
        if (!this.touchedOut[k]) {
          this.touchedOut[k] = 1;
          this.listOut.push(k);
        }
      }
      const dzv = VALUE_WEIGHT * 2 * dv * (1 - this.value * this.value);
      for (let j = 0; j < H2; j++) {
        g[OFF.Wv + j] += dzv * h2[j];
        dh2[j] += dzv * w[OFF.Wv + j];
      }
      g[OFF.bv] += dzv;
      for (let j = 0; j < H2; j++) if (h2[j] <= 0) dh2[j] = 0;
      for (let j = 0; j < H2; j++) g[OFF.b2 + j] += dh2[j];
      for (let i = 0; i < H1; i++) {
        const a = h1[i];
        if (a === 0) {
          dh1[i] = 0;
          continue;
        }
        const base = OFF.W2 + i * H2;
        let acc = 0;
        for (let j = 0; j < H2; j++) {
          g[base + j] += a * dh2[j];
          acc += w[base + j] * dh2[j];
        }
        dh1[i] = acc;
      }
      for (let j = 0; j < H1; j++) g[OFF.b1 + j] += dh1[j];
      for (let k = 0; k < s.n; k++) {
        const row = s.idx[k];
        const base = OFF.W1 + row * H1;
        const x = s.val[k];
        for (let j = 0; j < H1; j++) g[base + j] += x * dh1[j];
        if (!this.touchedIn[row]) {
          this.touchedIn[row] = 1;
          this.listIn.push(row);
        }
      }
    }
    this.applyAdam(lr, 1 / samples.length);
    const n = samples.length;
    return {
      loss: (policyLoss + VALUE_WEIGHT * valueLoss) / n,
      policyLoss: policyLoss / n,
      valueLoss: valueLoss / n,
      accuracy: correct / n,
    };
  }

  /** Adam denso nos blocos pequenos e esparso (só linhas tocadas) nos grandes. */
  private applyAdam(lr: number, scale: number): void {
    const g = this.g as Float32Array;
    const m = this.m as Float32Array;
    const v = this.v as Float32Array;
    const w = this.w;
    this.step++;
    const b1 = 0.9;
    const b2 = 0.999;
    const c1 = 1 - Math.pow(b1, this.step);
    const c2 = 1 - Math.pow(b2, this.step);
    const upd = (i: number) => {
      const gi = g[i] * scale;
      m[i] = b1 * m[i] + (1 - b1) * gi;
      v[i] = b2 * v[i] + (1 - b2) * gi * gi;
      w[i] -= (lr * (m[i] / c1)) / (Math.sqrt(v[i] / c2) + 1e-8);
      g[i] = 0;
    };
    for (let i = OFF.b1; i < OFF.b1 + H1; i++) upd(i);
    for (let i = OFF.W2; i < OFF.W2 + H1 * H2 + H2; i++) upd(i); // W2 e b2 são contíguos
    for (let i = OFF.Wv; i < OFF.Wv + H2 + 1; i++) upd(i); // Wv e bv
    for (const row of this.listIn) {
      const base = OFF.W1 + row * H1;
      for (let j = 0; j < H1; j++) upd(base + j);
      this.touchedIn[row] = 0;
    }
    for (const k of this.listOut) {
      const base = OFF.Wp + k * H2;
      for (let j = 0; j < H2; j++) upd(base + j);
      upd(OFF.bp + k);
      this.touchedOut[k] = 0;
    }
    this.listIn.length = 0;
    this.listOut.length = 0;
  }

  /** Acurácia da política e erro de valor num conjunto fixo (sem treinar). */
  validate(samples: Sample[]): { accuracy: number; valueError: number } {
    if (samples.length === 0) return { accuracy: 0, valueError: 0 };
    let correct = 0;
    let err = 0;
    for (const s of samples) {
      this.hidden({ idx: s.idx, val: s.val, n: s.n });
      let best = 0;
      let bestZ = -Infinity;
      for (let i = 0; i < s.legal.length; i++) {
        const z = this.logitOf(s.legal[i]);
        if (z > bestZ) {
          bestZ = z;
          best = i;
        }
      }
      if (best === s.target) correct++;
      const d = this.value - s.value;
      err += d * d;
    }
    return { accuracy: correct / samples.length, valueError: err / samples.length };
  }

  /** Ativações da posição para visualização (cópias). */
  inspect(pos: Position): { h1: Float32Array; h2: Float32Array; value: number } {
    this.hidden(encodeFeatures(pos, this.feat));
    return { h1: this.h1.slice(), h2: this.h2.slice(), value: this.value };
  }

  get paramCount(): number {
    return OFF.total;
  }
}
