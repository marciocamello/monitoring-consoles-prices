# Arquitetura e dados

Dashboard React → HTTP autenticado por origem e token local → catálogo SQLite → fila por loja → adaptadores → observações → WebSocket e alertas.

- **Catálogo.** `catalog_families` agrupa categoria, marca e produto. `catalog_variants` identifica uma referência por família. `catalog_listings` liga a variante ao ID legado de `products`. Arquivar um anúncio suspende o agendamento e mantém as observações. O schema do catálogo usa `PRAGMA user_version = 1`.
- **Observação.** Cada check inclui anúncio, estado, vendedor, preço em unidades monetárias mínimas, moeda da loja, destino e evidência. O estado de loja física continua separado. O limite de cada anúncio geral usa a moeda da loja.
- **Campanha.** O relógio de calendário usa Lisboa. Da sexta-feira posterior à quarta quinta-feira de novembro até ao fim da segunda-feira seguinte. A referência de preço é o mínimo observado na mesma oferta e vendedor, com stock confirmado, dos 30 dias anteriores. Uma diferença favorável só é assinalada com amostras válidas.
- **Descoberta.** A interface pesquisa o catálogo local e pode solicitar leitura do catálogo oficial de SSDs. A pré-validação do URL confere host, rota, título, marca, oferta direta e referência quando publicada. O servidor emite um token temporário vinculado à observação. Selecionar e confirmar o anúncio é uma ação do utilizador.
- **Adaptação.** O adaptador lê a página. A fila de IA recebe fragmentos de texto e seletores potenciais, calcula uma sugestão e valida o formato. A regra continua vinculada ao anúncio, com evidência independente do mesmo URL. O detector usa as rondas normais. A decisão de stock e a notificação continuam a depender das regras de confirmação.

Os POSTs em `/api/catalog/search`, `/preview`, `/add` e `/settings` gerem a descoberta e os anúncios. `/api/campaign` e `/api/ai` alteram preferências. O WebSocket publica os resultados através do snapshot existente.
