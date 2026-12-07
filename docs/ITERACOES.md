# Histórico de iteração com o agente de código

Registro honesto do caminho, incluindo o que deu errado. As fontes são o banco do OpenCode
(sessões 1 e 2) e a sessão atual do Claude Code.

## Sessão 1 — OpenCode (versão JavaScript)

Primeira tentativa a partir do pedido original. Ficou fora desta entrega por decisão do usuário
("basta esta"): a versão em TypeScript é a que vale.

## Sessão 2 — OpenCode (plano e esqueleto em TypeScript)

O agente esgotou a cota no meio do desenvolvimento. Deixou um plano e parte do código em
TypeScript (por exemplo `package.json` e `types.d.ts`). O trabalho foi retomado reconstruindo a
intenção a partir do estado salvo no banco do OpenCode e do projeto de referência (`mini-claude`);
o restante foi implementado e verificado na sessão 3.

## Sessão 3 — Claude Code (esta)

Ordem em que as coisas aconteceram, com o que cada passo ensinou:

1. **Motor de xadrez + perft.** Regras validadas por contagem de nós (perft), não por inspeção.
2. **Busca alfa-beta** (aprofundamento iterativo, quiescence, killers, histórico, limite por nós).
3. **Rede política+valor com retropropagação manual**, Adam esparso, softmax mascarado nos lances
   legais. Verificada por gradiente numérico e por teste de "decorar um conjunto pequeno".
4. **Treinador** (população, professor, torneio, Elo, mutação) e **interface** (canvas, painel,
   grafo, gráficos, slider, modo manual, "melhor IA joga").
5. Verificação no navegador embutido: treino, jogada manual, promoção, desfazer, IA contra IA.

### Problemas encontrados e corrigidos

| Problema | Como apareceu | Correção |
|---|---|---|
| **Bônus da política somado depois da busca** | A IA escolheu um lance que perdia material (`b5`) | Bônus e ruído entram **dentro da janela** alfa-beta; teste de regressão em `tests/search.test.ts` |
| **Sucesso aparente contra o bot** | A população "vencia" o bot logo no início | Era artefato do bug acima. Recalibrado com escada de bots, Elo ancorado (início 500) e medição |
| **Rede sozinha fraca** | Medição contra bots guloso/busca | `VALUE_WEIGHT=3` (experimento controlado) e busca em feixe de 2 lances (`pickMoveBeam`) |
| **Treino preso ao `requestAnimationFrame`** | Painel a ~1–3 quadros/s; aba oculta parava o treino | Laço próprio com `MessageChannel`, orçamento maior com aba oculta |
| Rótulos do tabuleiro invisíveis em metade das casas | Inspeção visual | Cor escolhida pela casa real |
| Testes frágeis (sondas de gradiente, limiar do treinador) | Falha intermitente | Mais sondas (≥30 verificadas) e limiar realista |
| FEN errado no teste de SAN | Teste falhava | FEN corrigido |

### Fechamento da entrega (ainda na sessão 3)

1. Rodada headless de 240 s com episódios contra os bots (`scripts/evidence.ts`, pasta `evidence/`).
2. A pedido do usuário, o app ganhou **⬇ Exportar métricas** (JSON com todas as gerações) e **⏺ Gravar tela**
   (`getDisplayMedia` + `MediaRecorder`), para que um treino feito no navegador virasse evidência. O Trainer passou a
   guardar o histórico completo (`records`) além da janela de 400 pontos dos gráficos; um teste cobre o relatório.
3. O JSON do usuário (38 gerações) foi comparado com a rodada headless. Resultado: mesma tendência, mas **não** idêntica
   com a mesma semente, o que corrigiu uma afirmação de reprodutibilidade que eu havia escrito no postmortem.
4. Validação humana declarada pelo usuário no chat e registrada, com a ressalva de que o agente não a observou.

### Lições do processo

- O que o agente "achou que funcionava" foi desmentido duas vezes por medição (bug da raiz e
  sucesso aparente contra o bot). Por isso a validação aqui é sempre por teste ou partida medida.
- Cada mudança na busca passou a exigir o teste de regressão da raiz (registrado em `AGENTS.md`).
