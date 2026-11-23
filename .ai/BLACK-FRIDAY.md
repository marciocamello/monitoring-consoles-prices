# Operação na semana de Black Friday

Janela de acompanhamento · 23 a 30 de novembro de 2026, hora de Lisboa.

## Antes das campanhas

1. Confirma `bun --version` e usa uma versão igual ou superior a 1.4.5. Executa `bun run typecheck`, `bun test ./test` e `bun run build` para validar a revisão que vais usar.
2. Revê as lojas ativas, os modelos e os limites de preço em **Definições**. Confirma qual o canal de alerta desejado. Para testar apenas a entrega nativa, usa `bun run test:toast` na sessão Windows iniciada.
3. Inicia com `bun start`. Confirma que o dashboard abre por loopback e recebe uma observação sem F5. Se usares outro dispositivo, confirma o IPv4 da Wi-Fi do Windows e abre-o com `PS5_LAN=true`. O firewall deve permitir o acesso na rede privada.
4. Confirma uma ronda com lojas acessíveis. Nos resultados, vê vendedor, variante, preço, hora e evidência. No mapa, distingue exposição, últimas unidades e disponibilidade. O preço mostrado junto da loja física é o preço online.
5. Se precisares de uma cópia do histórico, agenda uma paragem segura, confirma que o processo terminou e copia a base SQLite. Volta a iniciar a instância de uso pessoal depois da cópia.

## Durante as campanhas

- Mantém concorrência e intervalos conservadores. Usa **Verificar agora** quando precisares de uma ronda manual. A fila e o estado da última verificação mostram quando um resultado é recente.
- Quando uma loja pausar acesso, aguarda até à hora apresentada. Para fichas redirecionadas, verifica o catálogo oficial antes de trocar o URL. Regista a evidência em [VALIDATION.md](../VALIDATION.md).
- Um preço online abaixo do limite ainda pode depender de portes, impostos, cupão ou confirmação para a morada de entrega. Confirma os termos no retalhista. Para lojas físicas, confirma as últimas unidades antes de te deslocares.
- Mantém o computador ligado e evita iniciar duas instâncias na mesma porta e base SQLite. O monitor funciona com o browser do utilizador fechado. Em caso de falha do dashboard, verifica primeiro o terminal, depois a ligação WebSocket.

## Em caso de incidente

Regista hora de Lisboa, produto e vendedor, URL oficial, estado anterior e observado, identificador do alerta quando existir e o impacto. Usa o [modelo de postmortem](templates/POSTMORTEM.md) para regressões que afetem stock, alertas ou disponibilidade do serviço. Prioriza correções pequenas e verificáveis enquanto as campanhas estiverem ativas.
