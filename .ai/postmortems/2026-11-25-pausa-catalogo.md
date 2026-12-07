# 2026-11-25 · Validação de anúncios recusada pelo agendador

- Estado · Mitigado
- Fuso · Europe/Lisbon

## Impacto

O Catálogo recusava validar uma ficha da Worten antes de a consultar. A mesma suspensão impedia verificações online e físicas do retalhista.

## Causa e correção

O monitor guardava um intervalo exponencial de uma a 24 horas após erros de acesso. O Catálogo lia o mesmo prazo, mesmo quando a falha vinha apenas do stock físico. A migração limpa os estados gerados pela regra antiga. O monitor mantém o intervalo normal e só guarda prazos explícitos da fonte. Uma restrição de stock físico permanece no canal físico, com prazos regionais isolados quando a resposta identifica a região.

## Validação

O estado do monitor em execução confirmou `retryAt=null` na Worten e na FNAC. Os testes cobrem a reapresentação de uma consulta após recusa sem `Retry-After`, a aplicação de prazos explícitos e a renderização da ficha dinâmica no Catálogo. A URL completa do portátil na imagem não estava visível.
