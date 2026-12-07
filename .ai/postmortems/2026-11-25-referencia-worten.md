# 2026-11-25 · Oferta Worten caiu para zero no painel

- Estado · Resolvido
- Fuso · Europe/Lisbon

## Impacto

Um bundle Lenovo guardado com o código Worten 8931760 perdeu a oferta online no cartão. O último preço confirmado permaneceu no histórico.

## Causa e correção

A validação passou a comparar a referência do fabricante com um código interno guardado como referência. A oferta própria da Worten identifica o SKU e confirma a variante da própria ficha. O código fica restrito a essa oferta para que a descoberta entre lojas continue a exigir MPN ou EAN confirmado.

## Validação

O monitor em execução voltou a devolver `IN_STOCK` e EUR 999.99 para o anúncio guardado. A regressão cobre a divergência de MPN e exige evidência da oferta nativa para aceitar um SKU antigo.
