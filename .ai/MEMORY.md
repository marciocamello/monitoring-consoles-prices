# Memória do projeto

Última revisão em 23 de novembro de 2026, hora de Lisboa.

## Estado atual

- O monitor acompanha PS5 e Xbox em Portugal, na UE e nos EUA. Ofertas internacionais qualificadas exigem evidência de entrega em Portugal. Os adaptadores da Worten e FNAC também consultam stock físico quando as respetivas fontes respondem.
- O dashboard é uma grelha de cards por produto: melhor preço confirmado, indicadores de stock online e em loja física que abrem o detalhe em abas, as 5 lojas mais próximas e mapa só desse produto. O mapa geral fica na secção. As tabelas por retalhista estão no modal Lojas e os alertas num dropdown do cabeçalho com contador de novos (`alerts-seen` no browser).
- O dashboard tem filtros múltiplos por modelo, mercado, produto no mapa e distância. Filtros, localização e rascunhos ficam no armazenamento local do browser. O botão Guardar envia preferências e definições de lojas para SQLite.
- Bun serve o dashboard React, compilado com Tailwind, e valida pedidos com Zod. O WebSocket envia observações e estados de fila. O botão de verificação fica desativado até receber os resultados da ronda. O browser reconecta quando perde a comunicação.
- O Bun reaproveita o histórico e o esquema SQLite. O monitor inclui timeout, concorrência, retry limitado, confirmação de observações positivas, pausa por retalhista e deduplicação de alertas. Windows e Telegram continuam a usar os canais existentes.
- O acesso habitual é por loopback. `PS5_LAN=true` permite acesso por IPv4 privado, com origem exata no WebSocket, token nas escritas e paragem por loopback. Em HTTP no telemóvel, o filtro de distância aceita coordenadas manuais.
- O commit base da versão anterior à migração é `2110e7c`. A migração está no commit `f5e389f`. O remoto `origin` já está configurado.

## Mapa do código

| Área | Fonte |
| --- | --- |
| Catálogo, mercados e URLs permitidos | `src/catalog.ts` |
| Adaptadores e extração | `src/retail.ts`, `src/extract.ts`, `src/worten.ts`, `src/radio.ts`, `src/amazon.ts` |
| Stock físico e estados de acesso | `src/physical.ts`, `src/access.ts` |
| Fila, persistência e alertas | `src/monitor.ts`, `src/db.ts`, `src/notify.ts` |
| HTTP, WebSocket e validação | `src/api.ts`, `src/api-schemas.ts` |
| Dashboard e configurações do utilizador | `web/`, `public/app.css` |
| Arranque, instalação e tarefas Windows | `src/main.ts`, `scripts/` |

## Evidência e limitações

- Bun 1.4.5, instalação com lockfile congelado, typecheck, build e 24 testes passaram. No Chromium, uma verificação real da Rádio Popular produziu atualizações por WebSocket sem sondagem de estado. Os três URLs redirecionaram para a página inicial. O estado registado foi ficha indisponível, com consulta ao catálogo oficial.
- A versão Bun foi servida no IPv4 Wi-Fi do Windows. Uma observação live recuperou 12 lojas Worten com stock físico para a Slim Digital de 825 GB. A validação de rede foi feita a partir do próprio Windows. Falta teste num dispositivo separado.
- O Bun 1.2.23 apresentou crash ao compilar Leaflet. A versão mínima foi fixada em 1.4.5 e há verificação antes do build. O utilizador confirmou que atualizou o Bun e voltou a iniciar o monitor. Vê o [postmortem](postmortems/2026-11-23-bun-leaflet.md).
- O stock é temporal. Consulta [VALIDATION.md](../VALIDATION.md) para evidências históricas e recolhe novas observações antes de afirmar disponibilidade atual.
- A secção física assinala consultas incompletas e abre o histórico de cada produto com as lojas observadas por data. O mapa usa apenas a última tentativa. Ver [incidente de 24 de novembro](postmortems/2026-11-24-stock-fisico.md).
- A Worten pode consultar a oferta através do botão oficial em Chromium. A tentativa tem um prazo limitado e a consulta regional conserva a cobertura quando o botão não devolve dados. Estados divergentes da mesma loja ficam por confirmar.

## Próximas decisões

- Priorizar estabilidade e compras reais nesta semana de Black Friday. Usar o [runbook](BLACK-FRIDAY.md) para testar o caminho de observação a alerta.
- O catálogo geral, campanhas, descoberta e inferência local estão implementados. Ver o [roadmap](../docs/ROADMAP.md) e as [features](../features/README.md). O SSD Kingston NV1 de 1 TB foi validado em consulta real à Worten.
- A pesquisa tem fichas oficiais conhecidas do Kingston NV1 de 1 TB na Worten e na PcComponentes. São candidatos à validação mesmo quando os catálogos ao vivo falham. O catálogo da Rádio Popular pode redirecionar para uma página de indisponibilidade.
- A pesquisa geral consulta Worten e Continente por defeito, mantém os catálogos de SSD para consultas relevantes e oferece um link do Google filtrado pelas lojas aceites. Na validação, Continente devolveu fichas ao vivo e a pesquisa da Worten recebeu apenas a estrutura da página.
- Avaliar um modelo local ativo contra um corpus rotulado antes de difundir promoção automática. O fornecedor vem desligado e a promoção é opt-in.
- Escolher a licença e validar distribuição em outro PC. O [procedimento de operação](../docs/OPERATION.md) regista os critérios para o protótipo desktop.
