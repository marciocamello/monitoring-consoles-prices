# NNN · Título

- Estado · Proposta
- Data · AAAA-MM-DD
- Relacionados · issue, postmortem ou commit quando existir

## Problema e evidência

Descreve o comportamento atual, o impacto e como o observaste. Para retalhistas, inclui data, variante, fonte e resultado.

## Objetivo e âmbito

Especifica o resultado pretendido, o que fica fora e o comportamento esperado em caso de falha.

## Contratos e plano

Identifica a entrada, saída, evidência, persistência, pontos de integração e compatibilidade. Divide em fatias utilizáveis. Explica como reverter uma mudança que afetar dados existentes.

## Critérios de aceitação

- [ ] Dado um estado inicial concreto, uma ação produz um resultado observável.
- [ ] Uma entrada inválida ou evidência insuficiente mantém um estado seguro e explícito.
- [ ] Os dados, histórico e preferências existentes continuam utilizáveis após reiniciar.

## Validação e entrega

Regista comandos, testes, fonte live, lacunas e commit. Atualiza a memória quando a decisão for duradoura.
