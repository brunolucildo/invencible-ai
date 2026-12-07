/** Relatório exportável de um treino: números reais do painel num único arquivo JSON. */
import { type HistoryPoint, type Trainer } from "./trainer.ts";

export interface TrainingReport {
  formato: "invencible-ia/metricas-v1";
  exportadoEm: string;
  resumo: {
    semente: number;
    geracoes: number;
    passosDeTreino: number;
    partidas: number;
    posicoesRotuladas: number;
    tempoAtivoSegundos: number;
    passosPorSegundo: number;
    melhorJogador: string;
    precisaoDoMelhor: number;
    ratingDoMelhor: number;
    botDeReferencia: string;
    botElo: number;
  };
  configuracao: Trainer["cfg"];
  jogadores: { nome: string; rating: number; precisao: number; erroDoValor: number; vitorias: number; empates: number; derrotas: number }[];
  /** Uma linha por geração, desde a primeira (sem o corte de 400 dos gráficos). */
  geracoes: HistoryPoint[];
  registro: string[];
}

export function buildReport(trainer: Trainer, exportedAt: string): TrainingReport {
  const s = trainer.stats();
  return {
    formato: "invencible-ia/metricas-v1",
    exportadoEm: exportedAt,
    resumo: {
      semente: trainer.cfg.seed,
      geracoes: s.generation,
      passosDeTreino: s.trainSteps,
      partidas: s.games,
      posicoesRotuladas: s.samples,
      tempoAtivoSegundos: Math.round(trainer.activeMs / 100) / 10,
      passosPorSegundo: Math.round(s.stepsPerSec),
      melhorJogador: s.best.name,
      precisaoDoMelhor: s.best.accuracy,
      ratingDoMelhor: Math.round(s.best.rating),
      botDeReferencia: s.botName,
      botElo: s.baselineRating,
    },
    configuracao: trainer.cfg,
    jogadores: s.players.map((p) => ({
      nome: p.name,
      rating: Math.round(p.rating),
      precisao: p.accuracy,
      erroDoValor: p.valueError,
      vitorias: p.wins,
      empates: p.draws,
      derrotas: p.losses,
    })),
    geracoes: trainer.records.slice(),
    registro: trainer.fullLog.slice(),
  };
}
