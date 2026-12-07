# Spec — Invencible IA (Game Agent de xadrez)

Spec usada para conduzir o agente de código. Reconstruída a partir do pedido original (primeira
sessão com o OpenCode) e das decisões tomadas depois. Ela é o contrato: cada item tem um critério
verificável e a coluna "Como foi verificado" aponta para teste ou evidência.

## 1. Objetivo

Um app web em que **redes neurais aprendem a jogar xadrez dentro do navegador**, seguindo todas as
regras, com treino contínuo e observável. A IA é um agente de jogo: observa a posição, escolhe um
lance e recebe um sinal de qualidade (professor, torneio, Elo).

## 2. Requisitos funcionais

| # | Requisito (pedido original) | Como foi verificado |
|---|---|---|
| F1 | Tabuleiro em canvas à esquerda | Verificação visual no navegador embutido |
| F2 | Painel de treino à direita | Idem |
| F3 | Botão **iniciar** treino: instancia vários jogadores | `tests/net.test.ts` (população de 6), evidência `metrics.csv` |
| F4 | Analisa o melhor resultado em tempo real | Painel: ranking, Elo, precisão; gráfico de evolução |
| F5 | Repete **infinitamente** até parar | Laço de gerações sem condição de parada; teste do `Trainer` |
| F6 | Botão **parar** treino | UI; o laço respeita `running` |
| F7 | Todas as informações do treino no painel | Gerações, passos, partidas, passos/s, precisão, rating, contra o bot, perda, fase, registro |
| F8 | **Grafo da rede** neural enquanto treina | `networkView.ts` (planos de peças → ocultas → política/valor) |
| F9 | Botão **jogar manualmente** | Verificado: e4 → resposta da IA, promoção a8=Q, desfazer |
| F10 | Botão **melhor IA joga** | Verificado: IA contra IA com a cópia congelada da melhor rede |
| F11 | **Slider** de velocidade do treino | Verificado: muda o orçamento de tempo por quadro |
| F12 | Xadrez com **todas as regras** | Perft (inclui prof. 4 = 197 281), roque, en passant, promoção, repetição, 50 lances, material insuficiente |

## 3. Requisitos não funcionais (restrições)

- **Zero dependências externas** (só Bun, TypeScript e APIs do navegador).
- **O treino é real**: backpropagation própria, sem mock nem API externa.
- **Determinismo**: `mulberry32`; busca limitada por **nós**, não por tempo.
- **A interface não trava**: treino incremental (`Trainer.tick(budgetMs)`), em laço próprio.
- **Idioma**: comentários e docs em português; identificadores em inglês.
- Entrega em **arquivo único** (`dist/index.html`).

## 4. Decisões de arquitetura (e por quê)

1. **Rede política+valor pequena** (781 → 128 → 64 → 4096 logits + valor `tanh`): cabe no navegador
   e treina a ~1000 passos/s porque só toca lances legais e entradas ativas.
2. **Professor = busca alfa-beta + avaliação clássica.** Rotula posições; a rede aprende por
   destilação. O professor nunca joga pela rede.
3. **População + torneio + Elo + escada de bots** para ter um sinal de progresso que não dependa do
   próprio professor (precisão ≠ força de jogo).
4. **Conjunto de validação separado** (192 posições) para medir precisão e erro de valor fora do
   treino.
5. **Quando a IA joga de verdade**: rede + busca alfa-beta. A rede ordena e dá bônus de política
   dentro da janela alfa-beta.

## 5. Critérios de aceitação

1. `bun test` verde (46 testes).
2. `bun run build` gera `dist/index.html` único.
3. Treino roda sem travar a interface e as métricas melhoram de forma mensurável.
4. Todas as afirmações de força vêm de partida medida contra bots de referência, não de impressão.
5. O README não promete "invencibilidade" que não existe.

## 6. Fora de escopo (declarado)

- Garantir nunca perder (xadrez não está resolvido).
- Persistir checkpoints em disco.
- Treino por autojogo estilo AlphaZero (custo de CPU inviável para o navegador nesta escala).
