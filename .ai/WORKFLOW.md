# Fluxo SDD e postmortems

SDD neste repositório significa desenvolvimento orientado por especificação. Os critérios determinam o que implementar, como provar o resultado e quando dar a mudança por concluída.

## Fluxo de uma mudança

| Etapa | O que produzir | Critério de saída |
| --- | --- | --- |
| Contexto | Problema, comportamento atual e evidência datada | A mudança tem uma observação reproduzível ou um pedido concreto |
| Especificação | Objetivo, fora do âmbito, casos de aceitação e regra de fallback | Cada resultado pode ser demonstrado por um teste ou observação |
| Plano | Ficheiros, fluxo de dados, compatibilidade e ordem de entrega | Migrações e efeitos na instância ativa estão claros |
| Implementação | Uma fatia funcional pelo caminho real do produto | A fatia reutiliza a infraestrutura que já funciona |
| Validação | Comandos, resultados, evidência real e limitações | É possível distinguir testes, simulações e observações live |
| Entrega | Commit coerente, documentação e memória atualizadas | Critérios cumpridos ou pendências identificadas |

Cria especificações em [features/](../features/README.md) a partir do [modelo](templates/SPEC.md). Usa o estado **Proposta**, **Em curso**, **Validada** ou **Arquivada**. Uma proposta descreve o comportamento pretendido. A memória guarda o comportamento observado e as decisões adotadas.

## Validação prática

1. Usa `bun run typecheck`, `bun test ./test` e `bun run build` depois de alterações de runtime, UI ou contratos.
2. Usa um perfil Chromium isolado e uma instância com `PS5_PORT` e `PS5_DATA_DIR` próprios para testes que escrevem. Testes de stock com fixtures não provam disponibilidade real.
3. Exercita o caminho que mudou. Para o dashboard, inclui WebSocket, reconexão, estado da fila e retenção de filtros. Para os adaptadores, inclui variante, vendedor, moeda, evidência e uma observação real quando acessível.
4. Classifica cada verificação real como confirmada, indisponível, bloqueada, erro ou inconclusiva segundo o sinal observado. Assinala explicitamente quando faltou acesso a um dispositivo ou a uma fonte.
5. Regista estado e próxima ação em [MEMORY.md](MEMORY.md) apenas quando a informação for útil numa sessão futura. Mantém detalhes técnicos de cada verificação no [VALIDATION.md](../VALIDATION.md) ou na especificação.

## Quando fazer postmortem

Abre um registo em `postmortems/AAAA-MM-DD-assunto.md` após regressões que impedem o arranque, causam alertas errados, perdem estado ou deixam uma fonte a falhar de forma recorrente. Usa o [modelo](templates/POSTMORTEM.md) e separa a causa confirmada das hipóteses.

Começa pelo impacto e pelos horários de Lisboa. Regista como o problema foi detetado, qual a mitigação, como foi revalidado e quais ações ainda estão abertas. Cada ação tem um resultado observável. Corrige a especificação ou o teste que deixou escapar a regressão.

## Sessões assistidas por IA

- Passa ao agente o objetivo atual, a especificação, um recorte dos resultados relevantes e a instância que pode usar. A memória substitui resumos repetidos de conversas anteriores.
- Dá preferência a um agente proprietário da alteração e a revisões com âmbito explícito. Regista no commit a decisão, o teste e o comportamento esperado.
- Distingue a IA de desenvolvimento da IA do produto. Um assistente pode propor código e testes. Inferência sobre páginas de lojas exige contrato validado, evidência e isolamento.
