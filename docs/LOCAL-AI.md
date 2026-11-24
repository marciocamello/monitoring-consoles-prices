# IA local

Em **Definições → IA local**, escolhe o fornecedor e escreve o identificador do modelo carregado. Guarda as definições e usa **Testar IA guardada** para verificar a ligação e a saída estruturada. A opção para aplicar regras corroboradas é independente da seleção do fornecedor.

| Fornecedor | Preparação | Endpoint usado |
| --- | --- | --- |
| Ollama | Iniciar Ollama e descarregar `qwen3:4b` com `ollama pull qwen3:4b`. Para uma máquina com menos memória, experimentar `qwen3:1.7b`. | `127.0.0.1:11434/api/chat` |
| LM Studio | Carregar um modelo compatível com saída estruturada, ativar o servidor local e copiar o identificador do modelo. | `127.0.0.1:1234/v1/chat/completions` |
| Hugging Face Hub | Descarregar pesos compatíveis com o runtime local e verificar a licença e a revisão. O Qwen3-4B-GGUF é um ponto de partida para LM Studio. | Inferência através do runtime escolhido |

[Catálogo Qwen3 do Ollama](https://ollama.com/library/qwen3/tags) · [Saída estruturada no LM Studio](https://lmstudio.ai/docs/developer/openai-compat/structured-output) · [Pesos Qwen3-4B-GGUF](https://huggingface.co/Qwen/Qwen3-4B-GGUF)

O monitor usa uma inferência de cada vez, com timeout de 15 segundos. Se o modelo estiver indisponível, a pesquisa devolve a ordenação local e os adaptadores continuam a trabalhar. A busca envia ao modelo a pesquisa e os títulos já obtidos de fontes permitidas. A IA devolve uma ordem desses candidatos.

Quando o layout muda, uma ficha inconclusiva pode gerar uma proposta de seletor simples. A regra precisa de passar casos de divergência, contexto excluído e correspondência múltipla e de coincidir com uma oferta estruturada independente em duas consultas separadas. Com promoção automática ligada, a segunda observação válida ativa a regra para consultas seguintes. Se deixar de corroborar, é desativada. O dashboard mostra o histórico de versões e motivos. Outros tipos de mudança continuam a exigir ajuste do adaptador.

Para comparar modelos, reutiliza um conjunto rotulado com produtos corretos, variantes próximas, bundles, usados, marketplace e respostas inconclusivas. Regista acerto por campo, abstenções, falsos positivos, latência e memória na mesma máquina antes de escolher um modelo para uso diário.

`bun run ai:benchmark ollama qwen3:4b` e `bun run ai:benchmark lmstudio <modelo>` executam um teste inicial de seletores e abstenção. O resultado JSON inclui acertos e latência por caso. Mede a memória do processo do fornecedor no Windows ao correr o benchmark e usa uma amostra real rotulada para a decisão final.
