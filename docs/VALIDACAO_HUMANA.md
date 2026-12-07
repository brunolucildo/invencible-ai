# Validação humana

## A. Rodar e ver funcionando (10 min)

```powershell
bun test
bun run build
bun run dev
```

| ✔ | Passo | O que deve acontecer | Observação sua |
|---|---|---|---|
| ☑ | `bun test` | 46 testes passando | |
| ☑ | Clicar **Iniciar treinamento** | Fase muda; passos, partidas e gráficos sobem; a página continua responsiva | |
| ☑ | Mexer no **slider** | "passos/s" muda de acordo | |
| ☑ | Olhar o **grafo da rede** | Camadas e conexões mudam com a posição | |
| ☑ | Deixar ~10 min | Precisão e rating tendem a subir; o bot de referência sobe de nível | |
| ☑ | **Parar treinamento** | O treino pausa; o tabuleiro continua usável | |
| ☑ | **Jogar manualmente** | Fazer e4, a IA responde; testar roque, en passant e promoção | |
| ☑ | **Melhor IA joga** | IA contra IA, sem lance ilegal | |

## B. Tentar quebrar (a parte que o agente não faz por você)

| ✔ | Tentativa | Resultado esperado |
|---|---|---|
| ☑ | Jogar um lance que deixa seu rei em xeque | Não deve ser permitido |
| ☑ | Promover para cavalo/torre/bispo | Peça escolhida aparece |
| ☑ | Repetir posição 3 vezes | Empate por repetição |
| ☑ | Perder deliberadamente contra a IA | Xeque-mate detectado e mostrado |
| ☑ | Aba em segundo plano por 1 min | O treino continua (contadores avançaram) |

## C. Seus números do treino no navegador

| Métrica | Valor |
|---|---|
| Tempo ativo de treino/torneio | 76,7 s (~1 379 passos/s) |
| Gerações / passos / partidas | 38 / 57 806 / 1 026 |
| Precisão (melhor) | 49,0 % (39,6 % na ger. 1; pico 51,6 % na ger. 35) |
| Perda média | 2,36 (ger. 1) → 1,26 (ger. 38) |
| Rating (melhor) | 733 (516 na ger. 1; pico 778 na ger. 37) |
| Nível do bot de referência atingido | busca 1 (Elo 1000), a partir da ger. 31 |
| Gravação | `evidence/navegador/invencible-gravacao-ger25.webm` (4,5 MB, ≈22 s, ger. 18 → 25) |

Observações: o registro mostra **duas** gravações salvas (ger. 2→16 e ger. 18→25); só a segunda está na pasta.
A gravação presente é um trecho curto; o roteiro completo (jogada manual, promoção, IA contra IA) só conta como
demonstrada se aparecer nela, e quem confere isso é você ao assistir.

## D. Julgamento final (sua palavra, não a do agente)

Respostas do usuário (chat, 2026-12-07), registradas como ele as deu:

- A entrega é aceitável? ☑ sim — "acredito que é aceitável".
- A rede é boa o bastante para a proposta? **Sim** — "a rede é boa o bastante".
- Comportamento estranho observado: a queda do rating após o pico — "o bot de referencia derruba o rate quando o nivel sobe".

Validado por: Bruno Silva Data da declaração: 07/12/2026
