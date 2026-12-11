---
name: oficina-mcp
description: >-
  Guides AI agents to query and modify workshop data (clients, vehicles, service
  orders, items, service history, and dashboard metrics) via the embedded Oficina
  MCP server. Use whenever the user asks to consult, register, update, archive, or
  manage workshop records in natural language through the oficina MCP tools.
---

# Oficina MCP — Guia de Operação para Agentes

Use esta skill sempre que o usuário pedir para consultar, cadastrar, atualizar, arquivar ou gerenciar clientes, veículos, ordens de serviço (OS), itens ou indicadores da oficina através das ferramentas MCP do servidor **Oficina**.

## Conexão e Pré-requisitos

- **Transporte**: MCP Streamable HTTP local em `http://127.0.0.1:47821/mcp` (porta configurável entre `1024` e `65535`).
- **Disponibilidade**: o aplicativo desktop **Oficina** precisa estar aberto com a opção **Ativar servidor MCP local** habilitada em **Configurações da Mecânica > Integração IA (MCP)**.
- **Modo somente leitura**: por padrão, o servidor inicia em modo somente leitura (`readOnly: true`). Nesse estado, apenas as 10 ferramentas de leitura ficam disponíveis em `tools/list` (e chamadas de escrita retornam erro `READ_ONLY_MODE`).
- **Atualização da tela**: toda mutação bem-sucedida atualiza automaticamente a interface aberta do app Oficina em tempo real.

---

## Regras Obrigatórias de Domínio

1. **Valores monetários sempre em CENTAVOS inteiros**
   - Campos `unitPriceCents`, `discountCents` e `totalCents` aceitam apenas inteiros em centavos (`R$ 180,00` = `18000`, `R$ 45,50` = `4550`). Nunca envie floats/reais para as ferramentas.
   - Ao responder ao usuário, converta e formate os valores em reais (`R$ 180,00`).

2. **Sempre buscar antes de criar (evitar duplicidade)**
   - Antes de chamar `create_client`, busque com `list_clients` (por nome, telefone ou CPF/CNPJ).
   - Antes de chamar `create_vehicle`, busque com `list_vehicles` (por placa ou `clientId`).
   - Se o usuário informar apenas a placa de um veículo novo, você pode usar `lookup_vehicle_by_plate` para tentar preencher marca, modelo, ano e cor automaticamente antes de chamar `create_vehicle`.

3. **Atualizações usam semântica PUT (Read-Modify-Write)**
   - `update_client`, `update_vehicle`, `update_service_order` e `update_service_order_item` gravam todos os campos recebidos — omitir um campo opcional pode limpar o valor salvo anteriormente.
   - **Sempre** leia o registro atual primeiro (`get_client`, `get_vehicle` ou `get_service_order_detail`) e reenvie os campos que não devem mudar.
   - Exceções práticas:
     - Para mudar apenas o status de uma OS, prefira `update_service_order_status`.
     - Em `update_service_order`, **omitir `items`** preserva os itens atuais; **enviar `items`** substitui integralmente toda a lista de itens da OS.

4. **Vínculo entre peças (`part`) e serviços (`service`)**
   - Itens têm `kind`: `"service"` (mão de obra) ou `"part"` (peça). Apenas peças podem ser vinculadas a um serviço pai.
   - Dentro de `create_service_order` ou `update_service_order` (criação em lote), use `parentItemIndex` (índice `0-based` de um item `"service"` anterior no mesmo array `items`).
   - Em `add_service_order_item` ou `update_service_order_item`, use `parentItemId` (ID real de um item `"service"` já existente na mesma OS). Nunca envie `parentItemId` e `parentItemIndex` juntos.
   - Registre lado e posição somente no serviço, em campos opcionais e independentes. Aceite “ambos” para o lado.
   - Registre `customerSupplied` e `isUsed` somente na peça, inclusive se ela for avulsa. As duas marcações podem estar ativas juntas e cada peça marcada gera um aviso de garantia na OS.
   - Em edições, preserve os valores atuais de localização e de classificação quando a solicitação tratar de outros campos. Ao usar sugestões do histórico para cadastrar novos itens, registre esses detalhes conforme o que foi informado para a nova OS.

5. **Placas e unicidade**
   - Aceita padrão antigo (`ABC1234` ou `ABC-1234`) e Mercosul (`ABC1D23`). A normalização remove o hífen e converte para maiúsculas.
   - A placa é única no banco **inclusive entre veículos arquivados**. Se retornar `CONFLICT`, verifique com `list_vehicles(includeArchived: true)` antes de orientar o usuário.

6. **Confirmação explícita em ações sensíveis**
   - Peça confirmação do usuário antes de executar:
     - `archive_client`, `archive_vehicle` ou `archive_service_order`;
     - `remove_service_order_item` — **avise se o item for um `service`**, pois remover um serviço exclui em cascata todas as peças vinculadas a ele;
     - mudança de status da OS para `completed` ou `canceled`.

7. **Limites do servidor MCP**
   - `get_workshop_settings` é **somente leitura** (dados cadastrais da oficina só podem ser editados pela interface).
   - Operações de troca/criação de arquivo `.db` e chave da integração de placas não são expostas no MCP.

---

## Fluxos Comuns Passo a Passo

### 1. Abrir uma OS a partir de linguagem natural
*Exemplo: "Abre uma OS pro Gol prata do João com troca de óleo a R$ 180 e filtro a R$ 45."*

1. Busque o cliente: `list_clients({ search: "João" })`.
   - Se houver mais de um João ou múltiplos veículos, pergunte qual é antes de prosseguir (ou filtre com `list_vehicles({ clientId })`).
   - Se não existir, confirme os dados mínimos (`name` obrigatório; `phone` recomendado) e chame `create_client`.
2. Busque o veículo: `list_vehicles({ clientId, search: "Gol" })`.
   - Se não existir, solicite a placa (se não informada), consulte opcionalmente `lookup_vehicle_by_plate` e crie com `create_vehicle`.
3. *(Opcional)* Se o usuário pedir referência de preço ou histórico, consulte `search_service_history({ query: "troca de óleo", vehicleId })`.
4. Crie a OS em uma única chamada com `create_service_order`:
   - Item `0`: `{ kind: "service", description: "Troca de óleo", quantity: 1, unitPriceCents: 18000 }`
   - Item `1`: `{ kind: "part", description: "Filtro de óleo", quantity: 1, unitPriceCents: 4500, parentItemIndex: 0 }`
5. Confirme ao usuário o **número da OS (`order.id`)**, veículo/placa, status (`open`) e o **total calculado (`totals.totalCents`)** em reais.

### 2. Atualizar status ou adicionar itens em OS existente
1. Localize a OS com `list_service_orders({ search })` ou `get_service_order_detail({ id })`.
2. Para alterar apenas o andamento (`open`, `in_progress`, `waiting_parts`, `completed`, `canceled`), chame `update_service_order_status` (confirmando antes se for `completed` ou `canceled`).
3. Para acrescentar serviço/peça, chame `add_service_order_item` (passando `parentItemId` se a peça pertencer a um serviço já existente na OS).

### 3. Arquivar e restaurar (cadeia de dependências)
- **Para arquivar**: primeiro arquive as OS ativas do veículo (`archive_service_order`), depois o veículo (`archive_vehicle`), e só então o cliente (`archive_client`).
- **Para restaurar**: faça o inverso — primeiro `unarchive_client`, depois `unarchive_vehicle`, e por último `unarchive_service_order`.

---

## Tratamento de Erros

- **Servidor MCP inacessível (connection refused / timeout)**: informe que o aplicativo Oficina precisa estar aberto com **Ativar servidor MCP local** marcado em **Configurações da Mecânica > Integração IA (MCP)**.
- **`READ_ONLY_MODE`**: informe que o servidor MCP está no modo somente leitura e oriente o usuário a desmarcar **Modo somente leitura** em **Configurações da Mecânica > Integração IA (MCP)** caso queira liberar alterações.
- **`VALIDATION_ERROR` / `CONFLICT` / `NOT_FOUND`**: leia `message` e `field` no JSON retornado, explique o motivo em português claro e corrija os parâmetros (ou peça o dado faltante ao usuário).
- **Erros externos em `lookup_vehicle_by_plate`** (`INVALID_API_KEY`, `INSUFFICIENT_BALANCE`, `RATE_LIMIT_EXCEEDED`, `VEHICLE_API_UNAVAILABLE`): não bloqueie o cadastro; peça marca e modelo manualmente ao usuário e siga com `create_vehicle`.

---

## Referência Completa de Ferramentas

Para a lista exata das **26 ferramentas** (10 de leitura + 16 de escrita), parâmetros, tipos, enums e códigos de erro, consulte:

- [Referência completa das ferramentas](./references/tools.md)
