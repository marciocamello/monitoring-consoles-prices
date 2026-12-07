# Stock físico após falhas de consulta

- O card apresenta a contagem de lojas reportadas para os filtros de produto e loja. Quando há raio ativo, indica também quantas ficam dentro desse raio. A lista de até cinco lojas continua a respeitar a distância. O detalhe oferece a opção de ver todas as distâncias.

- Na Darty Portugal, o monitor distingue stock imediato por loja e disponibilidade online. Usa a lista de stock da própria ficha, exclui o armazém online e conserva a morada publicada pela Darty.

- Uma tentativa parcial, bloqueada ou inconclusiva mostra um aviso na secção física. Quando a fonte indica um prazo para voltar a consultar, esse prazo fica na evidência.
- Uma consulta inconclusiva sem resultados indica que não foi possível confirmar o stock. Uma consulta bem-sucedida sem stock mantém a indicação de ausência de stock confirmado.
- O painel menciona o raio de distância no estado vazio apenas se a última tentativa tiver lojas que esse filtro esconde. Nesse caso, o utilizador pode limpar o raio com um botão.
- Cada ficha física dá acesso ao histórico do produto. As observações anteriores mostram a data e as lojas comunicadas nessa data, sem as incluir nos resultados atuais nem no mapa.
- Na Worten, uma falha temporária numa consulta regional deixa o resultado parcial. Quando a resposta inclui `Retry-After`, só essa região espera até ao prazo indicado, inclusive nas consultas de outros produtos e após reiniciar. Uma restrição na fonte de stock físico afeta as consultas a essa fonte. As verificações online continuam independentes.
- Na Worten, quando a ficha já identifica a oferta própria, o monitor consulta diretamente a fonte regional. Se o identificador estiver em falta e a ficha estiver acessível, tenta recuperá-lo numa sessão Chromium isolada e abrir «Ver stock em loja». Só aceita a resposta da oferta própria identificada para a ficha. Uma divergência na disponibilidade da mesma loja fica por confirmar. Perante bloqueio explícito ou CAPTCHA, termina a consulta.
