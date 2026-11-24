# Stock físico após falhas de consulta

- Uma tentativa parcial, bloqueada ou inconclusiva mostra um aviso na secção física com a loja e a hora de fim da pausa, quando disponível.
- Uma consulta inconclusiva sem resultados indica que não foi possível confirmar o stock. Uma consulta bem-sucedida sem stock mantém a indicação de ausência de stock confirmado.
- Cada ficha física dá acesso ao histórico do produto. As observações anteriores mostram a data e as lojas comunicadas nessa data, sem as incluir nos resultados atuais nem no mapa.
- Na Worten, uma falha temporária numa consulta regional deixa o resultado parcial. Quando a resposta inclui `Retry-After`, só essa região espera até ao prazo indicado, inclusive nas consultas de outros produtos e após reiniciar. As restantes regiões e fichas continuam a ser consultadas. Uma restrição de acesso explícita mantém a pausa da loja.
- Na Worten, o monitor tenta abrir «Ver stock em loja» na ficha oficial através de uma sessão Chromium isolada. Só aceita a resposta da oferta própria identificada para a ficha. Conserva a consulta regional para cobertura nacional quando o botão não entrega a lista completa. Uma divergência na disponibilidade da mesma loja fica por confirmar. Perante bloqueio explícito ou CAPTCHA, termina a consulta.
