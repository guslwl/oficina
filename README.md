# Oficina

Sistema desktop de gestão para oficinas mecânicas. Controle ordens de serviço, clientes e veículos, imprima em A4 e consulte as OS pelo celular, tudo com dados locais no seu computador.

🌐 **Site:** https://oficina.guslwl.dev · ⬇️ **[Baixar a versão portable mais recente](https://github.com/guslwl/oficina/releases/latest/download/oficina_x64-portable.exe)**

## Recursos

- **Ordens de serviço** com serviços, peças vinculadas, desconto, prazo e status (aberta, em andamento, aguardando peças, concluída, cancelada).
- **Consulta de placa** Integração com a [API Simples](simplesapi.com.br) para preencher marca, modelo, ano e cor, com cache e alerta de saldo.
- **Histórico e autocompletar**: reaproveita serviços e peças de ordens anteriores.
- **Multi-banco**: bases SQLite locais com extensão `.oficina`
- **Portal mobile**: consulta de OS pelo celular, protegida por senha, instalável como PWA, com compartilhamento em PDF ou resumo para WhatsApp.
- **Servidor MCP embutido**: expõe 26 ferramentas para assistentes de IA operarem clientes, veículos e OS em linguagem natural. Desligado por padrão e iniciado em modo somente leitura.

## Download

Os releases publicam **apenas a versão portátil**, para Windows 10 ou superior (64 bits):

- Sempre a mais recente: `https://github.com/guslwl/oficina/releases/latest/download/oficina_x64-portable.exe`

Para atualizar o programa, basta excluir o `.exe` antigo, baixar o novo e passar a usá-lo.

## Abrir arquivos `.oficina` com um duplo clique

No Windows, clique com o botão direito em um arquivo `.oficina`, selecione **Abrir com → Escolher outro aplicativo** e escolha o executável do Oficina. Se necessário, use **Procurar outro aplicativo neste PC** para localizar o `.exe` portable. Escolha **Sempre** ou marque a opção para usar esse aplicativo por padrão, conforme a versão do Windows. Mantenha o executável no local selecionado para preservar a associação.

Ao dar um duplo clique, o Oficina abre o arquivo e o torna o banco ativo, inclusive quando o aplicativo já está aberto. Instalações que já têm `oficina.db` continuam usando esse arquivo como banco padrão. Em instalações novas, o banco padrão é `oficina.oficina`, salvo dentro de AppData.

## Integração com IA (MCP)

Em **Configurações da Mecânica → Integração IA (MCP)** ative o servidor local (padrão `http://127.0.0.1:47821/mcp`). O app precisa ficar aberto. A skill para agentes está em [`.agents/skills/oficina-mcp`](.agents/skills/oficina-mcp/SKILL.md), com a [referência das ferramentas](.agents/skills/oficina-mcp/references/tools.md).

## Stack

Tauri 2 (Rust, SQLite via `rusqlite`, `axum`) · React 19 · TypeScript · Tailwind CSS 4 · Vite · Vitest · Biome.

## Desenvolvimento

Requisitos: Node.js 24, [Rust](https://rustup.rs/) estável e os [pré-requisitos do Tauri](https://tauri.app/start/prerequisites/).

```bash
npm ci
npm run tauri dev      # app desktop em desenvolvimento
npm run tauri build    # build local
```

Qualidade:

```bash
npm run test:all       # Vitest + testes Rust
npm run check:all      # Biome, tsc, rustfmt e clippy
```

## Releases

Para publicar uma versão, abra **Actions → Release → Run workflow** no GitHub, selecione a branch `main` e clique em **Run workflow**. O workflow [`release.yml`](.github/workflows/release.yml) executa os checks, compila com `tauri build --no-bundle` e cria a release com o portable versionado e a cópia de nome fixo `oficina_x64-portable.exe`.
