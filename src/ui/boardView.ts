/** Tabuleiro em canvas: casas, peças (glifos Unicode), destaques, lances legais e animação. */
import { EMPTY, type Move, WHITE, colorOf, typeOf } from "../chess/types.ts";
import type { Position } from "../chess/position.ts";

const LIGHT = "#e8dcc2";
const DARK = "#a9835f";
const GLYPH = ["", "♟", "♞", "♝", "♜", "♛", "♚"];

export interface BoardState {
  position: Position;
  lastMove: Move | null;
  selected: number;
  targets: number[];
  check: boolean;
}

interface Anim {
  from: number;
  to: number;
  piece: number;
  start: number;
  duration: number;
}

export class BoardView {
  private readonly ctx: CanvasRenderingContext2D;
  private size = 0;
  private dpr = 1;
  private anim: Anim | null = null;
  private dirty = true;
  flipped = false;
  state: BoardState | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly onSquare: (sq: number) => void,
  ) {
    this.ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    new ResizeObserver(() => this.resize()).observe(canvas);
    canvas.addEventListener("click", (e) => {
      const rect = canvas.getBoundingClientRect();
      const cell = rect.width / 8;
      const col = Math.floor((e.clientX - rect.left) / cell);
      const row = Math.floor((e.clientY - rect.top) / cell);
      if (col < 0 || col > 7 || row < 0 || row > 7) return;
      this.onSquare(this.toSquare(col, row));
    });
    this.resize();
  }

  /** Coluna/linha da tela -> casa (0 = a1). */
  private toSquare(col: number, row: number): number {
    return this.flipped ? row * 8 + (7 - col) : (7 - row) * 8 + col;
  }

  /** Casa -> coluna/linha da tela. */
  private toCell(sq: number): [number, number] {
    const f = sq & 7;
    const r = sq >> 3;
    return this.flipped ? [7 - f, r] : [f, 7 - r];
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.size = Math.max(160, Math.floor(rect.width));
    this.canvas.width = Math.floor(this.size * this.dpr);
    this.canvas.height = Math.floor(this.size * this.dpr);
    this.dirty = true;
  }

  set(state: BoardState): void {
    this.state = state;
    this.dirty = true;
  }

  invalidate(): void {
    this.dirty = true;
  }

  /** Anima a peça do lance recém-jogado. */
  animate(m: Move): void {
    this.anim = { from: m.from, to: m.to, piece: m.piece, start: performance.now(), duration: 170 };
    this.dirty = true;
  }

  /** Chamado a cada quadro; só redesenha se algo mudou ou há animação. */
  frame(now: number): void {
    if (this.anim && now - this.anim.start >= this.anim.duration) {
      this.anim = null;
      this.dirty = true;
    }
    if (!this.dirty && !this.anim) return;
    this.dirty = false;
    this.draw(now);
  }

  private draw(now: number): void {
    const ctx = this.ctx;
    const s = this.size;
    const cell = s / 8;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, s, s);
    const st = this.state;

    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const sq = this.toSquare(col, row);
        const light = ((sq >> 3) + (sq & 7)) % 2 === 1;
        ctx.fillStyle = light ? LIGHT : DARK;
        ctx.fillRect(col * cell, row * cell, cell, cell);
      }
    }

    if (st?.lastMove) {
      ctx.fillStyle = "rgba(255, 214, 10, 0.38)";
      for (const sq of [st.lastMove.from, st.lastMove.to]) {
        const [c, r] = this.toCell(sq);
        ctx.fillRect(c * cell, r * cell, cell, cell);
      }
    }
    if (st && st.selected >= 0) {
      const [c, r] = this.toCell(st.selected);
      ctx.fillStyle = "rgba(46, 204, 113, 0.5)";
      ctx.fillRect(c * cell, r * cell, cell, cell);
    }
    if (st?.check) {
      const k = st.position.kings[st.position.side];
      const [c, r] = this.toCell(k);
      const g = ctx.createRadialGradient((c + 0.5) * cell, (r + 0.5) * cell, cell * 0.1, (c + 0.5) * cell, (r + 0.5) * cell, cell * 0.7);
      g.addColorStop(0, "rgba(255, 60, 60, 0.85)");
      g.addColorStop(1, "rgba(255, 60, 60, 0)");
      ctx.fillStyle = g;
      ctx.fillRect(c * cell, r * cell, cell, cell);
    }

    // Coordenadas.
    ctx.font = `600 ${Math.max(9, cell * 0.17)}px "Segoe UI", sans-serif`;
    ctx.textBaseline = "top";
    const labelColor = (sq: number) => (((sq >> 3) + (sq & 7)) % 2 === 1 ? DARK : LIGHT);
    for (let i = 0; i < 8; i++) {
      // Número da linha na coluna esquerda; letra da coluna na linha de baixo.
      const left = this.toSquare(0, i);
      ctx.fillStyle = labelColor(left);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(String((left >> 3) + 1), 3, i * cell + 2);
      const bottom = this.toSquare(i, 7);
      ctx.fillStyle = labelColor(bottom);
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText("abcdefgh"[bottom & 7], (i + 1) * cell - 3, s - 2);
    }

    if (!st) return;
    const board = st.position.board;
    const anim = this.anim;
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (p === EMPTY) continue;
      if (anim && sq === anim.to) continue;
      const [c, r] = this.toCell(sq);
      this.drawPiece(p, (c + 0.5) * cell, (r + 0.5) * cell, cell);
    }
    if (anim) {
      const t = Math.min(1, (now - anim.start) / anim.duration);
      const e = t * (2 - t);
      const [c0, r0] = this.toCell(anim.from);
      const [c1, r1] = this.toCell(anim.to);
      const p = board[anim.to];
      this.drawPiece(p === EMPTY ? anim.piece : p, (c0 + (c1 - c0) * e + 0.5) * cell, (r0 + (r1 - r0) * e + 0.5) * cell, cell);
    }

    // Lances legais da peça selecionada.
    for (const sq of st.targets) {
      const [c, r] = this.toCell(sq);
      const x = (c + 0.5) * cell;
      const y = (r + 0.5) * cell;
      ctx.beginPath();
      if (board[sq] !== EMPTY) {
        ctx.strokeStyle = "rgba(20, 20, 20, 0.45)";
        ctx.lineWidth = cell * 0.09;
        ctx.arc(x, y, cell * 0.44, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = "rgba(20, 20, 20, 0.28)";
        ctx.arc(x, y, cell * 0.16, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  private drawPiece(piece: number, x: number, y: number, cell: number): void {
    const ctx = this.ctx;
    const white = colorOf(piece) === WHITE;
    ctx.font = `${cell * 0.8}px "Segoe UI Symbol", "Noto Sans Symbols 2", "Apple Symbols", serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const gy = y + cell * 0.04;
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(1.5, cell * 0.045);
    ctx.strokeStyle = white ? "#1b1b1b" : "#f5f1e6";
    ctx.strokeText(GLYPH[typeOf(piece)], x, gy);
    ctx.fillStyle = white ? "#fffaf0" : "#1b1b1b";
    ctx.fillText(GLYPH[typeOf(piece)], x, gy);
  }

  /** Glifo para botões de promoção. */
  static glyph(type: number): string {
    return GLYPH[type];
  }
}

