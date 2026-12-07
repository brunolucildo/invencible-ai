# Invencible IA

Uma rede neural que **aprende xadrez no próprio navegador**, com todas as regras (roque, en passant,
promoção, xeque-mate, afogamento, repetição tripla, 50 lances, material insuficiente). Zero
dependências: só Bun + TypeScript + APIs do navegador.

À esquerda, o tabuleiro em canvas. À direita, o painel de treino: iniciar/parar, slider de
velocidade, estatísticas em tempo real, grafo da rede, gráficos de evolução, ranking dos jogadores e
os botões **Jogar manualmente** e **Melhor IA joga**.

> Pacote de entrega (spec, evidências, postmortem, roteiro de validação): [ENTREGA.md](ENTREGA.md).

## Como rodar

```bash
bun run dev        # build + servidor em http://localhost:3000
bun run build      # só gera dist/index.html (arquivo único, abre com duplo clique)
bun test           # 46 testes (perft, regras, busca, rede, treinador)
```

## Como funciona

### O treino (infinito até você parar)

1. **Vários jogadores.** São 6 redes (cada uma com ~375 mil pesos) criadas com sementes diferentes.
2. **Aprendem com um professor.** O professor é uma busca alfa-beta com avaliação clássica. Ele rotula
   posições; cada rede aprende o lance dele (cabeça de *política*, 4096 saídas) e a nota (cabeça de
   *valor*). A retropropagação é escrita à mão, e só toca os lances legais e as entradas ativas.
3. **Torneio por geração.** Depois de N passos de treino por jogador, todos jogam entre si e contra um
   **bot de referência**, usando só a rede (busca em feixe de 2 lances: política escolhe candidatos,
   valor avalia). O Elo é atualizado a cada partida.
4. **Seleção e mutação.** Mede-se a precisão em posições inéditas, elege-se o melhor e a cada 3
   gerações o pior vira uma cópia mutada do melhor.
5. **Escada de bots.** O bot de referência sobe de nível (aleatório → guloso → busca 1…4) quando a
   população o vence com folga, para o progresso continuar visível.
6. Repete para sempre. O slider controla quanto tempo por quadro é dedicado ao treino. O treino roda
   num laço próprio (não depende de `requestAnimationFrame`) e continua com a aba em segundo plano. **⬇ Exportar métricas** baixa um JSON com todas as gerações, jogadores e o registro do treino; **⏺ Gravar tela** grava a aba em vídeo (.webm).

### Quando a IA joga

“Melhor IA joga” e o modo manual usam uma **cópia congelada da melhor rede** com busca alfa-beta
(aprofundamento iterativo, quiescence, killers, histórico). A rede ordena os lances na raiz e dá um
bônus de até 25 centipeões ao lance que prefere; a avaliação das folhas é a clássica. Níveis de
força: Rápida (prof. 4), Forte (prof. 6), Máxima (prof. 8), limitados por orçamento de nós.

### Honestidade sobre “invencível”

Xadrez não está resolvido: nenhuma IA garante nunca perder. Na prática a força vem da **busca**; a rede
sozinha ainda joga mal (vence o bot aleatório, mas perde de buscas reais), e o painel mostra isso — o
Elo dela é medido contra a escada de bots. O que o treino melhora, de forma medida, é a precisão da
política em relação ao professor, o erro do valor e o rating no torneio.

## Mapa do código

```text
src/chess/     tipos, Position (FEN, ataques), movegen, Game (regras/fim de jogo/SAN),
               evaluation (clássica), search (alfa-beta)
src/net/       features (codificação esparsa, visão de quem joga), ChessNet (política+valor, Adam)
src/training/  Trainer: população, professor, torneio incremental, Elo, escada de bots, evolução
src/ui/        boardView, networkView (grafo), chartView, main (laços e controles)
scripts/       build.ts (empacota e embute no index.html), serve.ts
tests/         chess (perft), search, net/trainer
```

## Decisões de projeto

- **Rede à mão em vez do autograd do `mini-claude`.** A cabeça de 4096 saídas só calcula/atualiza as
  linhas dos lances legais e a 1ª camada só as entradas ativas (~38 de 781): ~16 mil multiplicações por
  amostra, sem alocação, ~1000 passos/s no navegador. O autograd genérico alocaria megabytes por passo.
- **Entrada vista de quem joga.** O tabuleiro é espelhado quando jogam as pretas; a rede aprende uma
  vez só.
- **Determinismo.** Todo sorteio vem de `mulberry32`; a busca usa limite de nós em vez de relógio.
- **Perft validado** (inclusive profundidade 4 da posição inicial: 197 281) para garantir as regras.
