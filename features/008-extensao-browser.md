# Extensão de navegador (Chrome / Edge MV3)

- Estado · Validada

## Objetivo

Disponibilizar uma extensão Manifest V3 para Chrome e Edge (preparada para Firefox) que liga ao backend Bun local (`http://127.0.0.1:4177`) para:
1. Mostrar o estado do monitor, melhores preços confirmados e alertas recentes em Popup ou Side Panel.
2. Permitir adicionar em 1 clique a ficha aberta na aba atual do navegador real, validada pelas mesmas regras determinísticas do servidor (`fromHtml`, `listingUrl`, vendedor direto e referência do fabricante).
3. Permitir atualizar a observação de uma ficha já monitorizada a partir do HTML já renderizado na aba aberta (útil em lojas que limitam acesso headless como FNAC, PcComponentes, El Corte Inglés ou MEO).

## Fronteiras e segurança

- Permissões mínimas na Fase 1: `activeTab`, `scripting`, `storage`, `sidePanel` e `host_permissions` restritas a `http://127.0.0.1/*` e `http://localhost/*`.
- Autenticação local: o backend gera e persiste `extension-token` (64 caracteres hexadecimais) em SQLite. Os endpoints `/api/extension/*` exigem ligação em loopback (`127.0.0.1`), origem `chrome-extension://` ou `moz-extension://` e cabeçalho `x-extension-token` verificado em tempo constante.
- Sem CORS aberto (`*`): apenas a origem de extensão validada é devolvida em `Access-Control-Allow-Origin`.
- O HTML enviado pela extensão é tratado exclusivamente como dado externo e validado pelas mesmas regras determinísticas do monitor; nunca é injetado em HTML ou executado.
- A extensão não abre abas ocultas nem contorna CAPTCHAs ou desafios de acesso.

## Critérios de aceitação

- Pedidos a `/api/extension/*` sem token, com token inválido ou com origem web arbitrária são recusados com HTTP 403.
- `POST /api/extension/preview` + `POST /api/extension/add` valida uma ficha oficial, rejeita vendedores terceiros ou URLs não suportados e adiciona o anúncio ao catálogo SQLite.
- `POST /api/extension/observe` atualiza um produto monitorizado no SQLite com evidência `"Extensão · página no navegador"` e dispara alertas quando aplicável.
- `POST /api/extension/token/rotate` invalida o token anterior imediatamente.
- `bun run build` gera `dist/extension/` pronto a carregar em `chrome://extensions` e `edge://extensions`.
