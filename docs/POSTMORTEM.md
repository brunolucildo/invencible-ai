# Postmortem — o que o fundamento de ML evitou de "chute"

Todos os números abaixo vêm de `evidence/` (rodada headless de 240 s, semente 20240607, reproduzível
em tendência com `bun run scripts/evidence.ts 240`; ver seção 2, linha "Determinismo"). Os números do treino que você deixou rodando no navegador
**não** estão aqui: anote-os em `VALIDACAO_HUMANA.md`.

## 1. Resultado em uma tabela

| Medida | Início | Fim (102 gerações, 154 290 passos) |
|---|---|---|
| Precisão da política na validação (melhor jogador) | 37,5 % (ger. 1) | ~49 % (pico 56 % na ger. 96; faixa típica 47–52 %) |
| Perda média de treino | 2,37 | 1,08 |
| Rating (Elo) do melhor | 527 | 604 (pico 793 na ger. 28) |
| Bot de referência atingido | aleatório | busca 1 |

**Leitura honesta.** A rede aprende (precisão e perda melhoram e depois estabilizam num platô). O
rating **não** sobe monotonicamente: ele atinge 793 (ger. 28) e cai, porque o bot de referência sobe de nível
(Elo 400 → 800 → 1000) e a população passa a perder para ele (`vs_bot_score` = 0,000 em 68 das 102
gerações, incluindo todas as últimas ~40). A queda reflete a régua ficando mais exigente, não a rede desaprendendo; mesmo assim,
é um sinal de que a rede sozinha não chega à força de "busca 1".

### Episódios (10 partidas por combinação, cores alternadas)

| Jogador | aleatório | guloso | busca 1 | busca 2 | busca 3 | busca 4 |
|---|---|---|---|---|---|---|
| Rede pura (feixe de 2 lances) | V8 E2 D0 | V4 E3 D3 | V0 E0 D10 | V0 E0 D10 | V0 E0 D10 | V0 E0 D10 |
| Rede + busca prof. 4 | V10 E0 D0 | V10 E0 D0 | V9 E1 D0 | V10 E0 D0 | V7 E2 D1 | V4 E1 D5 |

(V = vitória, E = empate, D = derrota; empate inclui partidas adjudicadas por material < 300.)

Conclusões que os números **permitem**: a rede pura vence o aleatório e fica no equilíbrio com o
guloso, mas perde toda partida para qualquer busca. A força real do "melhor IA joga" vem da **busca
alfa-beta**; com ela, o jogador vence as buscas 1–3 na maioria e perde para a busca 4 (4 V, 1 E,
5 D). **Não permitem** afirmar que a IA é invencível — e não é.

### Segunda rodada independente: treino no navegador (exportado pelo usuário)

Mesma semente (20240607), mesmo código, outra máquina de execução (a aba do app). Fonte:
`evidence/navegador/invencible-metricas-ger38.json`.

| Medida | Ger. 1 | Ger. 38 (fim) | Headless, ger. 38 (`metrics.csv`) |
|---|---|---|---|
| Precisão do melhor | 39,6 % | 49,0 % (pico 51,6 % na ger. 35) | 47,4 % |
| Perda média | 2,36 | 1,26 | 1,28 |
| Rating do melhor | 516 | 733 (pico 778 na ger. 37) | 700 (faixa 660–753 nas ger. 31–46) |
| Bot de referência | aleatório | busca 1 (Elo 1000), a partir da ger. 31 | busca 1 a partir da ger. 27 |

As duas rodadas contam a mesma história: precisão sobe de ~38–40 % para ~49 % e estabiliza, a perda cai de
~2,4 para ~1,2, e o rating acompanha até o bot de referência chegar ao Elo 1000. **Não** são idênticas
(ver "Determinismo" abaixo), o que é um motivo a mais para não tirar conclusões de uma rodada só. Esta rodada
terminou antes do ponto em que a rodada headless mostrou o rating caindo, então ela não confirma nem
descarta essa queda.

## 2. O que o fundamento de ML evitou de "chute"

| Risco de chute | Fundamento aplicado | O que aconteceu |
|---|---|---|
| "As regras parecem certas" | **Validação por contagem (perft)** contra valores publicados | Regras corretas até a profundidade 4 (197 281 nós) |
| "O backprop que escrevi deve estar certo" | **Verificação de gradiente numérico** (≥ 30 sondas) + teste de **decorar um conjunto pequeno** | Bugs de sinal/escala não passam; o teste de overfit prova que a rede consegue aprender |
| "A precisão subiu, logo aprendeu" | **Conjunto de validação separado** (192 posições fora do treino) | A precisão reportada é de posições nunca usadas em gradiente; ver a variação de 47–52 %: com 192 amostras o erro padrão é ~3,6 p.p., então diferenças pequenas entre gerações são ruído |
| "Peso 1 no valor está bom" | **Experimento controlado** variando `VALUE_WEIGHT` | Adotado 3 pela medição, não por intuição |
| "A IA ganhou do bot, então está forte" | **Medição contra uma escada de referência** com Elo ancorado | O "sucesso" inicial era um **bug** (bônus de política somado depois da janela alfa-beta); medir contra bots reais o expôs, e virou teste de regressão |
| "Precisão alta = joga bem" | Separar **precisão da imitação** de **força de jogo** | Precisão ~49 % convive com derrota para toda busca: imitar o professor em 1 lance não basta |
| "Rodou, funcionou" | **Determinismo** (`mulberry32`, busca por nós) | Sorteios e busca são determinísticos, mas **a rodada inteira não é idêntica bit a bit**: a mesma semente deu 37,5 % de precisão na ger. 1 na rodada headless e 39,6 % na do navegador, porque o treino é fatiado por tempo e a intercalação de coleta de dados e passos muda com a velocidade da máquina. Comparações entre experimentos exigem várias rodadas |
| "O rating subiu, a rede melhorou" | Reconhecer **régua móvel** | O rating caiu porque o bot ficou mais forte; o gráfico, sozinho, enganaria nos dois sentidos |

## 3. Conexão com conceitos de ML/LLM do módulo

- **Aprendizado supervisionado por destilação.** O professor (busca + avaliação clássica) gera os
  rótulos; a rede aprende a imitá-los — a mesma ideia do ajuste fino supervisionado de LLMs
  (imitar demonstrações).
- **Entropia cruzada com máscara.** A política é um softmax só sobre os lances legais, como a
  geração de tokens restrita por gramática.
- **Cabeça de valor (regressão, MSE)** junto da política: duas cabeças sobre o mesmo tronco, perda
  ponderada (`VALUE_WEIGHT`).
- **Otimização.** Retropropagação manual e Adam esparso; taxa de aprendizado, lote e *buffer* de
  replay como hiperparâmetros.
- **Generalização.** Divisão treino/validação, platô de precisão e checagem de sobreajuste.
- **Busca + modelo aprendido.** A rede é um *prior* que ordena lances; a busca verifica táticas —
  o mesmo padrão "modelo propõe, verificador confere" de agentes com LLM.
- **Seleção evolutiva** (população, torneio, mutação) como outro laço de melhoria por cima do
  gradiente.
- **Avaliação de agentes.** Episódios contra oponentes de referência, Elo e alternância de cores
  em vez de "impressão".

## 4. O que ficou fraco (sem maquiagem)

- A rede pura perde de qualquer busca, mesmo após 154 mil passos. Mais passos mostraram platô, não
  salto.
- O Elo do melhor decai quando a escada sobe; falta um indicador mais estável (ex.: pontuação
  fixa contra o mesmo bot).
- 10 partidas por combinação é amostra pequena: um 4 V/1 E/5 D contra a busca 4 não distingue
  "um pouco pior" de "equilibrado".
- O limite de 160 lances com adjudicação por material pode favorecer quem joga de forma cautelosa.
- A validação humana é declarada pelo usuário (ver `VALIDACAO_HUMANA.md`); o agente não observou a execução, e o
  nome na assinatura ainda não foi preenchido.
- O vídeo entregue é um trecho curto (~22 s) e a primeira gravação não está na pasta.
