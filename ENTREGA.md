# Entrega — Game Agent: Invencible IA

Índice da entrega e mapa dos critérios de aceitação.

| Item pedido | Onde está |
|---|---|
| Repositório / pasta do projeto | esta pasta (`src/`, `tests/`, `scripts/`, `dist/index.html`) |
| Spec utilizada | [docs/SPEC.md](docs/SPEC.md) |
| Evidências de teste/demo (episódios, métricas, logs) | [evidence/](evidence/) |
| Histórico de iteração com o agente de código | [docs/ITERACOES.md](docs/ITERACOES.md) |
| Postmortem: o que o fundamento de ML evitou de "chute" | [docs/POSTMORTEM.md](docs/POSTMORTEM.md) |
| Treino no navegador (JSON + vídeo) | [evidence/navegador/](evidence/navegador/) |
| Validação humana explícita | [docs/VALIDACAO_HUMANA.md](docs/VALIDACAO_HUMANA.md) — declarada pelo usuário; falta o nome |

## Critérios de aceitação

| Critério | Estado |
|---|---|
| Demonstrável de ponta a ponta | App roda (`bun run dev`); o agente verificou treino, jogo manual, IA contra IA no navegador embutido. Há uma gravação de ≈22 s do seu treino em `evidence/navegador/` (o agente não assistiu; conferir o conteúdo é com você). |
| Spec e histórico de iteração | Feitos (`docs/SPEC.md`, `docs/ITERACOES.md`). A sessão 1 do OpenCode (JS) ficou de fora por decisão sua. |
| Validação humana explícita | **Declarada pelo usuário** em 2026-12-07 (checklist A/B executado, julgamento D dado). O agente não observou a execução; falta o nome na assinatura. |
| Conexão com conceitos de ML/LLM | Seção 3 de `docs/POSTMORTEM.md` |

## Treino feito no navegador

O botão **⬇ Exportar métricas** (painel de treinamento) baixa um JSON com resumo, todas as gerações, jogadores
e registro. O botão **⏺ Gravar tela** grava a aba em `.webm`. Coloque o JSON e o vídeo em `evidence/navegador/`.

## Conteúdo de `evidence/`

| Arquivo | O que é |
|---|---|
| `metrics.csv` | Uma linha por geração: passos, partidas, precisão, rating, Elo do bot, perda |
| `training-log.txt` | Registro de treino (líderes, substituições por mutação) |
| `episodes.txt` | Os 2 primeiros PGNs de cada combinação jogador × bot |
| `summary.json` | Resumo: população, resultados V/E/D das 120 partidas |
| `run-output.txt` | Saída do console da rodada |

Reproduzir: `bun run scripts/evidence.ts 240` (semente 20240607). Sorteios e busca são determinísticos, mas o fatiamento por tempo faz
cada rodada diferir em detalhes (mesma tendência); o número de gerações em 240 s depende da velocidade da máquina.

## Comandos

```powershell
bun test
bun run build
bun run dev
bun run scripts/evidence.ts 240
```
