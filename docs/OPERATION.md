# Instalação doméstica e publicação

1. Instala Bun 1.4.5 ou posterior e executa `./scripts/install.ps1` no PowerShell. Inicia com `bun start` e abre [localhost](http://127.0.0.1:4177/).
2. Em **Catálogo**, pesquisa ou cola uma página oficial, informa a categoria e a referência, valida e confirma. A monitorização funciona com a IA desligada.
3. Para outro dispositivo na mesma rede, define `PS5_LAN=true` localmente e reinicia. Usa o IPv4 da Wi-Fi do Windows e a porta 4177. Em HTTP na LAN, escolhe o ponto no mapa quando precisares de usar o filtro de distância.
4. Para atualizar, para a instância, copia `data/monitor.sqlite` para backup, instala com `bun install --frozen-lockfile`, executa `bun run build` e inicia. A primeira abertura migra o catálogo.

Antes de publicar, o titular escolhe a licença, verifica dependências e executa build, testes e a instalação a partir de um clone limpo. Mantém certificados, segredos, dados SQLite, logs e modelos fora do Git. Uma contribuição com nova loja deve trazer a especificação em [features/](../features/README.md), evidência de acesso público, casos de variante/vendedor e comandos de validação.

### Desktop

Quando a versão web estiver estável, o protótipo Tauri deve lançar o backend Bun uma única vez, usar loopback e mostrar erro útil se a porta estiver ocupada. O instalador Windows precisa de provar que preserva a base na atualização, controla o encerramento e mantém uma estratégia utilizável para Chromium/Playwright. Tauri permite embutir executáveis auxiliares. [Tauri sidecar](https://v2.tauri.app/develop/sidecar/)
