/** Gráfico de linhas simples em canvas (várias séries, linhas de referência, rótulos). */

export interface Series {
  label: string;
  color: string;
  data: number[];
  dashed?: boolean;
}

export interface ChartOptions {
  title: string;
  min?: number;
  max?: number;
  /** Formata os valores do eixo Y. */
  format?: (v: number) => string;
  refs?: { value: number; label: string; color: string }[];
}

function fit(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(120, Math.floor(rect.width));
  const h = Number(canvas.getAttribute("height")) || 120;
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.height = `${h}px`;
  }
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export { fit as fitCanvas };

export function drawChart(canvas: HTMLCanvasElement, series: Series[], opts: ChartOptions): void {
  const { ctx, w, h } = fit(canvas);
  ctx.clearRect(0, 0, w, h);
  const padL = 40;
  const padR = 10;
  const padT = 22;
  const padB = 18;
  const pw = w - padL - padR;
  const ph = h - padT - padB;

  let min = opts.min;
  let max = opts.max;
  const all = series.flatMap((s) => s.data).concat((opts.refs ?? []).map((r) => r.value));
  if (min === undefined) min = all.length ? Math.min(...all) : 0;
  if (max === undefined) max = all.length ? Math.max(...all) : 1;
  if (max - min < 1e-9) max = min + 1;
  const pad = (max - min) * 0.08;
  if (opts.min === undefined) min -= pad;
  if (opts.max === undefined) max += pad;
  const fmt = opts.format ?? ((v: number) => v.toFixed(0));

  ctx.font = '11px "Segoe UI", sans-serif';
  ctx.fillStyle = "#c3cbdb";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(opts.title, 8, 4);
  // Legenda.
  let lx = w - 8;
  ctx.textAlign = "right";
  for (const s of series.slice().reverse()) {
    ctx.fillStyle = s.color;
    ctx.fillText(s.label, lx, 4);
    lx -= ctx.measureText(s.label).width + 6;
    ctx.fillRect(lx - 8, 8, 8, 3);
    lx -= 16;
  }

  const y = (v: number) => padT + ph - ((v - (min as number)) / ((max as number) - (min as number))) * ph;

  ctx.strokeStyle = "#222b3d";
  ctx.lineWidth = 1;
  ctx.fillStyle = "#7d889f";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  for (let i = 0; i <= 3; i++) {
    const v = min + ((max - min) * i) / 3;
    const yy = y(v);
    ctx.beginPath();
    ctx.moveTo(padL, yy);
    ctx.lineTo(w - padR, yy);
    ctx.stroke();
    ctx.fillText(fmt(v), padL - 5, yy);
  }

  for (const r of opts.refs ?? []) {
    ctx.strokeStyle = r.color;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y(r.value));
    ctx.lineTo(w - padR, y(r.value));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = r.color;
    ctx.textAlign = "left";
    ctx.fillText(r.label, padL + 4, y(r.value) - 7);
  }

  const n = Math.max(...series.map((s) => s.data.length), 0);
  if (n < 2) {
    ctx.fillStyle = "#7d889f";
    ctx.textAlign = "center";
    ctx.fillText("aguardando gerações…", padL + pw / 2, padT + ph / 2);
    return;
  }
  const x = (i: number, len: number) => padL + (len <= 1 ? 0 : (i / (len - 1)) * pw);
  for (const s of series) {
    if (s.data.length < 2) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.8;
    ctx.setLineDash(s.dashed ? [5, 4] : []);
    ctx.beginPath();
    s.data.forEach((v, i) => {
      const px = x(i, s.data.length);
      const py = y(v);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.fillStyle = "#7d889f";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("geração 1", padL, h - padB + 4);
  ctx.textAlign = "right";
  ctx.fillText(`${n}`, w - padR, h - padB + 4);
}
