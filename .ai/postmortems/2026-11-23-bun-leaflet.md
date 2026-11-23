# 2026-11-23 · Crash do Bun ao compilar Leaflet

- Estado · Resolvido para o utilizador
- Fuso · Europe/Lisbon

## Impacto

Uma tentativa de arrancar o dashboard migrado compilou os ficheiros com Bun 1.2.23. O processo de build caiu ao visitar `node_modules/leaflet/dist/leaflet-src.js`. O watcher ficou à espera da próxima alteração e o dashboard não chegou a abrir nessa execução. O relato não indicou perda da base SQLite.

## Linha temporal

| Hora aproximada | Observação |
| --- | --- |
| 17:39 | Typecheck, build e 24 testes passaram com Bun 1.4.5. |
| 17:44 | Um teste isolado confirmou a execução por WebSocket e a paragem segura. |
| 17:47 | Bun 1.4.5 iniciou a instância local e serviu o dashboard no IPv4 privado. |
| 17:49 | A pedido do utilizador, a instância foi parada de forma segura. |
| Após a paragem | O utilizador partilhou o crash da versão global 1.2.23. As tentativas assistidas de atualização encontraram `EBUSY` no executável global. |
| Após atualização local | O utilizador confirmou que atualizou o Bun e que o monitor voltou a correr. |

## Causa e fatores contribuintes

O log identifica Bun 1.2.23 como o runtime usado no arranque que falhou. O mesmo projeto compilou com Bun 1.4.5. O defeito interno do bundler que provocou o crash ficou por investigar. O projeto declarava o requisito em `package.json`, mas o comando de arranque ainda conseguia alcançar o bundler com a versão anterior.

O comando `npm dev` também foi tentado. O comando desta aplicação em modo de desenvolvimento é `bun run dev`. Com npm, um script nomeado exigiria `npm run dev`.

## Mitigação e prevenção

- Atualizar Bun e confirmar a versão no mesmo terminal em que o monitor é iniciado.
- Validar o requisito mínimo antes de abrir o watcher ou compilar o dashboard. O erro mostra a versão encontrada e a ação para corrigir.
- Manter o procedimento de instalação e a versão mínima no [README](../../README.md). Repetir o teste de build e de execução em Windows antes de mudar o requisito.
