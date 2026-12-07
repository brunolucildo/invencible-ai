# AGENTS.md

Instruções para agentes de IA (e pessoas) que forem alterar este repositório.

## Missão

Invencible IA: redes neurais treinadas **no navegador** para jogar xadrez, com busca alfa-beta,
painel de treino e tabuleiro em canvas. Veja [README.md](README.md).

## Restrições invioláveis

1. **Zero dependências externas.** Não rode `npm install`, não adicione pacotes. Só Bun, TypeScript
   e APIs nativas/Web. Tipos de Bun/Node ficam declarados à mão em `types.d.ts`.
2. **O treino é real.** Não troque a rede por mock, tabela ou API externa. O professor (busca +
   avaliação clássica) só rotula dados; quem aprende é a rede.
3. **Regras completas do xadrez.** Qualquer mudança em `src/chess/` deve manter o perft verde
   (`tests/chess.test.ts`).
4. **Idioma:** comentários, mensagens e documentação em português; identificadores em inglês.
5. **Determinismo:** use `mulberry32`; não use `Math.random()`. A busca limita por **nós**, não por
   tempo. Relógio (`performance.now`) só para orçamento de fatia e métricas de exibição.
6. **A interface nunca trava:** o treino é incremental (`Trainer.tick(budgetMs)`) e roda em laço
   próprio, independente de `requestAnimationFrame`.

## Comandos

```bash
bun test          # obrigatório antes de concluir
bun run build     # gera dist/index.html (arquivo único)
bun run dev       # build + http://localhost:3000
```

## Convenções

- TypeScript ESM; imports **com extensão `.ts`**; 2 espaços, ponto e vírgula, aspas duplas.
- Pesos da rede: um `Float32Array` plano com deslocamentos em `OFF` (`ChessNet.ts`). Mudou o formato?
  Atualize `OFF`, o teste de tamanho e o README.
- Mudou a codificação (`features.ts`)? Redes antigas ficam incompatíveis; não há checkpoint em disco.
- Depois de mexer na busca, rode o teste de regressão “bônus da política” (`tests/search.test.ts`):
  bônus/ruído na raiz devem entrar na **janela** alfa-beta, nunca somados depois.
