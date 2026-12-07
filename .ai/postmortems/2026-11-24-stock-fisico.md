# Stock físico oculto após consultas incompletas

Em 24 de novembro de 2026, a secção de stock físico deixou de mostrar as ofertas que apareciam antes. A tentativa da Worten às 07:59 foi parcial. Continente e Madeira responderam, mas o pedido dos Açores devolveu HTTP 502 identificado pelo adaptador como acesso restringido. O monitor suspendeu as consultas restantes da ronda, com pausa até às 08:59. A última ronda da FNAC devolveu HTTP 403, com pausa até às 23:27.

O painel mostrava apenas as observações da última tentativa e remetia os bloqueios para os detalhes de cada ficha. A leitura da API local encontrou no histórico da Worten nove lojas com stock para a PS5 Slim Digital de 825 GB às 07:58 e uma para a PS5 Pro de 2 TB na mesma ronda.

A secção física indica consultas incompletas e permite abrir diretamente o histórico com as lojas registadas por data. O monitor ativo e a base SQLite foram consultados através de pedidos de leitura durante o diagnóstico.

A causa da suspensão das outras regiões era o tratamento de todo o `Retry-After` como restrição geral de acesso. A correção passou a guardar o prazo apenas para a região da Worten que devolveu a falha temporária. O monitor conserva as respostas válidas e segue para os restantes produtos. A confirmação de stock na região afetada depende de uma nova resposta normal do retalhista.

Às 08:39, após a remoção das pausas antigas pedida pelo utilizador, uma ronda terminou na Worten sem uma nova pausa. A fonte física respondeu HTTP 200 nas três regiões para as variantes verificadas da PS5 Slim Digital e da PS5 Pro. O monitor registou zero lojas para a Slim Digital de 1 TB, nove para a Slim Digital de 825 GB e uma para a Pro de 2 TB. A FNAC voltou a devolver HTTP 403. A FNAC, o El Corte Inglés e a PcComponentes geraram pausas novas na ronda.

Às 09:30, a tentativa pelo navegador recebeu HTTP 403 na ficha da PS5 Slim Digital de 1 TB antes da consulta física. O monitor suspendeu a ronda. O histórico local das 09:15 ainda continha as nove lojas da Slim Digital de 825 GB, Lamego para a Pro e Oeiras e São João da Madeira para a edição com dois comandos, em concordância com as lojas visíveis no painel externo das 09:46. A consulta regional volta a ter prioridade quando a oferta própria já é conhecida. A pausa registada na ronda foi preservada.
