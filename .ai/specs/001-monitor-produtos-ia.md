# 001 · Monitor de produtos gerais com IA opcional

- Estado · Arquivada. O roadmap e as especificações canónicas estão em [features/](../../features/README.md).
- Data · 23 de novembro de 2026
- Contexto · [Memória do projeto](../MEMORY.md) e [runbook Black Friday](../BLACK-FRIDAY.md)

## Problema

O monitor funciona para variantes de consolas conhecidas. A identidade de um produto e o limite de preço dependem hoje desse catálogo. Novas categorias precisam de outras propriedades, unidades e identificadores. As lojas também podem mudar títulos e estruturas, gerando observações inconclusivas ou obrigando a ajustar um adaptador.

## Objetivo

Adicionar produtos de outras categorias a partir de URLs oficiais validados, com histórico, limite de preço, evidência e alertas. Manter a operação pessoal no Windows e os acessos LAN atuais. Acrescentar IA opcional para sugerir a normalização de títulos e explicar divergências de extração.

O primeiro ensaio deve abranger uma categoria fora de consolas e uma loja suportada. A categoria e os SKUs serão escolhidos a partir dos produtos que o utilizador quer acompanhar. A primeira entrega mantém compra automática, publicação pública e descoberta de URLs por texto livre fora do âmbito.

## Contratos

| Entidade | Dados principais |
| --- | --- |
| Produto acompanhado | ID estável, categoria, marca, nome, preferências de alerta |
| Variante | Referência do fabricante ou GTIN quando publicado, tamanho, volume, cor, capacidade, condição e composição do bundle quando aplicável |
| Anúncio | Produto e variante associados, retalhista, mercado, URL canónico e identificador do anúncio |
| Observação | Anúncio, vendedor, condição, canal, moeda, preço atual, destino, estado, hora e evidências |
| Sugestão de IA | Observação de origem, campos candidatos, referências aos fragmentos fornecidos, motivo, modelo e versão da regra |

O preço pertence à mesma oferta que o estado e o vendedor. Guarda o valor em unidades monetárias mínimas. Distingue condições de compra, como subscrição, cupão, quantidade mínima, recolha ou entrega limitada. Mantém o histórico SQLite das consolas e os seus identificadores válidos após a transição.

## Fluxo de dados proposto

1. A lista pessoal fornece URLs a partir do catálogo ou da interface. O servidor confirma o domínio, o caminho, o vendedor e a relação com a variante antes de ativar o anúncio.
2. O adaptador usa evidência oficial, dados estruturados e estado da oferta. O agendamento atual limita concorrência e honra pausas de acesso.
3. O normalizador produz a observação e inclui proveniência por campo. Evidências insuficientes ficam em `UNKNOWN`, `BLOCKED`, `LISTING_UNAVAILABLE` ou `ERROR` conforme o caso.
4. O SQLite persiste a observação. O WebSocket publica o novo estado e a fila de alertas aplica as condições atuais de confirmação e deduplicação.
5. Uma fila independente pode enviar fragmentos estritamente necessários à IA para observações inconclusivas. O resultado é validado com Zod, associado à evidência e mostrado como sugestão. A monitorização continua se a inferência falhar ou estiver desligada.

## Estratégia de IA

- **Ollama local primeiro.** Limitar o endpoint a loopback, usar JSON Schema derivado de Zod e validar novamente cada resposta. O ensaio não dá acesso a ferramentas, browser, cookies ou credenciais. [API local do Ollama](https://docs.ollama.com/api/introduction) · [Saídas estruturadas](https://docs.ollama.com/capabilities/structured-outputs)
- **Hugging Face Hub** como fonte de modelos que possam correr localmente. Registar modelo, versão, licença e requisitos antes de o testar. Usar os mesmos casos de comparação para avaliar um modelo diferente. [Uso local de modelos do Hub](https://huggingface.co/docs/hub/local-apps)
- **Hugging Face alojado** só em comparação separada e explicitamente autorizada. Selecionar o fornecedor, limitar o orçamento e enviar fragmentos redigidos. Credenciais ficam na configuração local. [Hugging Face Inference Providers](https://huggingface.co/docs/huggingface_hub/guides/inference)

Trata texto de lojas e saídas de modelo como dados não confiáveis. Uma sugestão deve referir-se a evidência já recolhida. Valida referências, variante e vendedor antes de aceitar campos. Respostas que tentem mudar as regras, introduzam URLs ou invoquem ações são descartadas. Uma sugestão não cria tarefas, ativa alertas nem decide stock.

## Plano incremental

1. **Antes da Black Friday.** Completar a revisão de estabilidade do monitor atual. Resolver primeiro regressões de consulta, filtros e alertas. Manter a IA desligada.
2. **Catálogo extensível.** Introduzir o contrato de produto, variante e anúncio por uma migração aditiva e versionada. Adaptar os dados atuais e confirmar que preferências, histórico e deduplicação sobrevivem à atualização. Entregar o primeiro SKU de outra categoria pelo adaptador existente.
3. **Lista pessoal.** Adicionar edição de URLs e regras de alerta com validação de domínio e SKU. Ligar histórico e WebSocket ao novo contrato.
4. **Inferência em modo de observação.** Criar uma amostra rotulada com variantes próximas, acessórios, usados, bundles, vendedores terceiros e casos inconclusivos. Comparar regras atuais com Ollama local em precisão por campo, falsos positivos, abstenção, latência e memória.
5. **Revisão humana das sugestões.** Mostrar proveniência, mudança sugerida e motivos. Avaliar se a redução de trabalho justifica o custo antes de alargar categorias ou operadores.

## Critérios de aceitação

- [ ] Iniciar com a base existente preserva o histórico, os limites, os anúncios de consolas e as chaves de deduplicação.
- [ ] Um SKU fora de consolas pode ser adicionado por URL oficial validado e apresenta preço e stock pelo fluxo normal.
- [ ] Dois SKUs semelhantes, um bundle, um usado e um vendedor de marketplace permanecem distintos na observação e no histórico.
- [ ] Um erro da fonte ou da IA preserva o último estado confirmado com a respetiva hora e regista a falha separadamente.
- [ ] Desligar ou interromper o Ollama durante uma ronda permite obter observações, publicar o estado e enviar os alertas determinísticos.
- [ ] Uma resposta de IA inválida, sem evidência ou com instruções embutidas é rejeitada. Nenhum alerta de stock é promovido apenas por IA na amostra rotulada.
- [ ] O dashboard recebe o resultado por WebSocket, e a versão usada e os critérios medidos ficam registados na validação.

## Validação ainda pendente

Escolher o primeiro produto real, recolher os exemplos rotulados, definir a meta de precisão e medir o desempenho na máquina do utilizador. Rever o plano de migração com uma cópia SQLite antes de aplicar alterações à base principal.
