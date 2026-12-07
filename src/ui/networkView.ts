/**
 * Grafo da rede neural: mostra, para a posição do tabuleiro, como a informação flui.
 * Colunas: 12 planos de peças -> neurônios da camada 1 -> camada 2 -> melhores lances + valor.
 * Linhas = contribuição real (peso x ativação). Azul reforça, laranja inibe.
 */
import { encodeFeatures } from "../net/features.ts";
import { ChessNet, H1, H2, OFF } from "../net/ChessNet.ts";
import { moveIndex } from "../net/features.ts";
import type { Position } from "../chess/position.ts";
import { type Move, squareName } from "../chess/types.ts";
import { fitCanvas } from "./chartView.ts";

const SHOW_H1 = 14;
const SHOW_H2 = 10;
const SHOW_OUT = 6;
const PLANE_LABEL = ["♟", "♞", "♝", "♜", "♛", "♚"];

interface Edge {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  c: number;
}

function spread(n: number, total: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.floor(((i + 0.5) * total) / n));
  return out;
}

function nodeColor(a: number): string {
  const t = Math.max(0, Math.min(1, a));
  const r = Math.round(30 + t * 80);
  const g = Math.round(40 + t * 191);
  const b = Math.round(60 + t * 123);
  return `rgb(${r},${g},${b})`;
}

export function drawNetwork(
  canvas: HTMLCanvasElement,
  net: ChessNet,
  pos: Position,
  legal: Move[],
  timeMs: number,
): void {
  const { ctx, w, h } = fitCanvas(canvas);
  ctx.clearRect(0, 0, w, h);
  const w1 = net.w;
  const feat = encodeFeatures(pos);
  const act = net.inspect(pos);
  const probs = legal.length ? net.policyProbs(pos, legal) : new Float32Array(0);

  // Colunas (x) e linhas (y) de cada camada.
  const top = 36;
  const bottom = h - 12;
  const xs = [34, 34 + (w - 34 - 118) / 3, 34 + (2 * (w - 34 - 118)) / 3, w - 118];
  const layout = (n: number): number[] => {
    const step = (bottom - top) / n;
    return Array.from({ length: n }, (_, i) => top + step * (i + 0.5));
  };

  // Camada de entrada: 12 planos, agregados.
  const planeCount = new Float32Array(12);
  for (let k = 0; k < feat.n; k++) if (feat.idx[k] < 768) planeCount[Math.floor(feat.idx[k] / 64)]++;
  const inY = layout(12);
  const idx1 = spread(SHOW_H1, H1);
  const idx2 = spread(SHOW_H2, H2);
  const y1 = layout(SHOW_H1);
  const y2 = layout(SHOW_H2);

  // Saídas: melhores lances por probabilidade.
  const order = Array.from({ length: legal.length }, (_, i) => i)
    .filter((i) => probs[i] > 0)
    .sort((a, b) => probs[b] - probs[a])
    .slice(0, SHOW_OUT);
  const outY = layout(SHOW_OUT + 1);

  const layers: Edge[][] = [[], [], []];

  // entrada -> camada 1 (contribuição = soma dos pesos das entradas ativas do plano)
  for (let p = 0; p < 12; p++) {
    if (planeCount[p] === 0) continue;
    for (let j = 0; j < SHOW_H1; j++) {
      let c = 0;
      for (let k = 0; k < feat.n; k++) {
        if (feat.idx[k] >= 768 || Math.floor(feat.idx[k] / 64) !== p) continue;
        c += w1[OFF.W1 + feat.idx[k] * H1 + idx1[j]];
      }
      layers[0].push({ x0: xs[0], y0: inY[p], x1: xs[1], y1: y1[j], c: c / Math.sqrt(planeCount[p]) });
    }
  }
  // camada 1 -> camada 2
  for (let i = 0; i < SHOW_H1; i++) {
    const a = act.h1[idx1[i]];
    if (a <= 0) continue;
    for (let j = 0; j < SHOW_H2; j++) {
      layers[1].push({ x0: xs[1], y0: y1[i], x1: xs[2], y1: y2[j], c: a * w1[OFF.W2 + idx1[i] * H2 + idx2[j]] });
    }
  }
  // camada 2 -> saídas
  for (let j = 0; j < SHOW_H2; j++) {
    const a = act.h2[idx2[j]];
    if (a <= 0) continue;
    order.forEach((li, o) => {
      const k = moveIndex(legal[li], pos.side);
      layers[2].push({ x0: xs[2], y0: y2[j], x1: xs[3], y1: outY[o], c: a * w1[OFF.Wp + k * H2 + idx2[j]] });
    });
    layers[2].push({ x0: xs[2], y0: y2[j], x1: xs[3], y1: outY[SHOW_OUT], c: a * w1[OFF.Wv + idx2[j]] });
  }

  // Linhas.
  layers.forEach((edges, li) => {
    const maxC = Math.max(1e-6, ...edges.map((e) => Math.abs(e.c)));
    const strongest = edges.slice().sort((a, b) => Math.abs(b.c) - Math.abs(a.c)).slice(0, 5);
    for (const e of edges) {
      const t = Math.abs(e.c) / maxC;
      if (t < 0.06) continue;
      ctx.strokeStyle = e.c > 0 ? `rgba(110,160,255,${0.08 + 0.6 * t})` : `rgba(255,150,70,${0.08 + 0.6 * t})`;
      ctx.lineWidth = 0.4 + 1.4 * t;
      ctx.beginPath();
      ctx.moveTo(e.x0, e.y0);
      ctx.lineTo(e.x1, e.y1);
      ctx.stroke();
    }
    // Pulsos viajando pelas conexões mais fortes.
    strongest.forEach((e, k) => {
      const f = ((timeMs / 1600 + k * 0.23 + li * 0.11) % 1 + 1) % 1;
      ctx.fillStyle = e.c > 0 ? "#bcd2ff" : "#ffd1a6";
      ctx.beginPath();
      ctx.arc(e.x0 + (e.x1 - e.x0) * f, e.y0 + (e.y1 - e.y0) * f, 2.2, 0, Math.PI * 2);
      ctx.fill();
    });
  });

  // Nós.
  const dot = (x: number, y: number, a: number, r = 5.5) => {
    ctx.beginPath();
    ctx.fillStyle = nodeColor(a);
    ctx.strokeStyle = "rgba(255,255,255,0.18)";
    ctx.lineWidth = 1;
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  };
  const maxH1 = Math.max(1e-6, ...idx1.map((i) => act.h1[i]));
  const maxH2 = Math.max(1e-6, ...idx2.map((i) => act.h2[i]));
  ctx.font = '11px "Segoe UI Symbol", "Segoe UI", sans-serif';
  ctx.textBaseline = "middle";
  for (let p = 0; p < 12; p++) {
    dot(xs[0], inY[p], planeCount[p] / 8);
    ctx.fillStyle = p < 6 ? "#e6eaf2" : "#8c97ad";
    ctx.textAlign = "right";
    ctx.fillText(PLANE_LABEL[p % 6], xs[0] - 10, inY[p]);
  }
  for (let j = 0; j < SHOW_H1; j++) dot(xs[1], y1[j], act.h1[idx1[j]] / maxH1, 4.6);
  for (let j = 0; j < SHOW_H2; j++) dot(xs[2], y2[j], act.h2[idx2[j]] / maxH2, 4.8);
  ctx.textAlign = "left";
  order.forEach((li, o) => {
    const m = legal[li];
    dot(xs[3], outY[o], probs[li] / Math.max(1e-6, probs[order[0]]), 5.5);
    ctx.fillStyle = "#e6eaf2";
    ctx.fillText(`${squareName(m.from)}${squareName(m.to)}  ${(probs[li] * 100).toFixed(0)}%`, xs[3] + 11, outY[o]);
  });
  dot(xs[3], outY[SHOW_OUT], (act.value + 1) / 2, 6);
  ctx.fillStyle = "#e6eaf2";
  ctx.fillText(`valor ${act.value >= 0 ? "+" : ""}${act.value.toFixed(2)}`, xs[3] + 11, outY[SHOW_OUT]);

  // Títulos das colunas.
  ctx.fillStyle = "#8c97ad";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const titles = ["peças", `camada 1 (${SHOW_H1}/${H1})`, `camada 2 (${SHOW_H2}/${H2})`, "lances · valor"];
  titles.forEach((t, i) => {
    ctx.textAlign = i === 3 ? "left" : "center";
    ctx.fillText(t, i === 3 ? xs[3] - 6 : xs[i], 8);
  });
}
