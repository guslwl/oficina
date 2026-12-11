# Referência das Ferramentas — Oficina MCP

Contrato completo correspondente a `src-tauri/src/mcp/tools.rs`. Todos os nomes de campos seguem `camelCase` e todos os valores monetários são inteiros em **centavos** (`15000` = `R$ 150,00`).

---

## Configuração `mcp_config.json`

```json
{
  "mcpServers": {
    "oficina": {
      "url": "http://127.0.0.1:47821/mcp"
    }
  }
}
```

Endpoints auxiliares no mesmo host/porta:
- `POST /mcp` — JSON-RPC 2.0 (Streamable HTTP; versões suportadas: `2025-06-18`, `2025-03-26`, `2024-11-05`)
- `GET /health` — `{ "status": "ok", "service": "oficina-mcp", "readOnly": boolean }`

---

## Enums do Domínio

| Enum | Valores válidos | Significado |
| :--- | :--- | :--- |
| `ServiceOrderStatus` | `open` | OS aberta |
| | `in_progress` | Em execução |
| | `waiting_parts` | Aguardando peças |
| | `completed` | Concluída (preenche `completedAt`) |
| | `canceled` | Cancelada |
| `ServiceOrderItemKind` | `service` | Mão de obra / serviço |
| | `part` | Peça / material |
| `ServiceSide` | `right`, `left`, `both` | Direito, esquerdo ou ambos os lados |
| `ServicePosition` | `front`, `rear` | Dianteiro ou traseiro |
| `ServiceHistoryVehicleMatch` | `same_vehicle`, `same_model`, `same_brand`, `none` | Afinidade do histórico retornado por `search_service_history` |

---

## 1. Ferramentas de Leitura (10 ferramentas — sempre ativas)

| Ferramenta | Parâmetros (`*` = obrigatório) | Retorno / Observações |
| :--- | :--- | :--- |
| `get_dashboard_summary` | *(nenhum)* | Contadores de OS por status (`openCount`, `inProgressCount`, `waitingPartsCount`, `completedCount`), totais de clientes/veículos ativos e `recentOrders` (até 5). |
| `get_workshop_settings` | *(nenhum)* | Dados cadastrais da oficina (`legalName`, `tradeName`, `cnpj`, `address`, `phone`, `email`). **Somente leitura.** |
| `list_clients` | `search?: string`, `includeArchived?: boolean` | Lista clientes; busca em nome, telefone (com/sem máscara), CPF/CNPJ (com/sem máscara) e e-mail. |
| `get_client` | `id*: integer` | Detalhes de um cliente **ativo** (`archivedAt == null`). |
| `list_vehicles` | `clientId?: integer`, `search?: string`, `includeArchived?: boolean` | Lista veículos (`VehicleWithClient`, inclui `clientName`). Busca por placa (com/sem hífen), marca, modelo ou nome do cliente. |
| `get_vehicle` | `id*: integer` | Detalhes de um veículo **ativo** cujo cliente também esteja ativo. |
| `lookup_vehicle_by_plate` | `plate*: string` | Consulta placa (`ABC1234`, `ABC-1234` ou `ABC1D23`) no cache local e integração externa (`found`, `not_found` ou `not_configured`). |
| `list_service_orders` | `status?: ServiceOrderStatus`, `search?: string`, `includeArchived?: boolean` | Lista OS (`ServiceOrderListItem` com placa, cliente e `totalCents`). |
| `get_service_order_detail` | `id*: integer` | Detalhes completos da OS (`order`, `vehicle`, `client`, `items`, `totals`). Os itens incluem `side`, `position`, `customerSupplied` e `isUsed`. |
| `search_service_history` | `query*: string`, `vehicleId?: integer`, `excludeOrderId?: integer`, `limit?: integer` | Sugestões deduplicadas de serviços + peças vinculadas a partir de OS anteriores (`query` mínimo 2 caracteres; `limit` entre `1` e `50`, padrão `8`). |

---

## 2. Ferramentas de Escrita (16 ferramentas — apenas com `readOnly = false`)

> **Atenção:** Quando `readOnly = true`, estas ferramentas não aparecem em `tools/list` e qualquer chamada direta retorna `isError: true` com código `READ_ONLY_MODE`.

### Clientes

| Ferramenta | Parâmetros (`*` = obrigatório) | Regras e comportamento |
| :--- | :--- | :--- |
| `create_client` | `name*: string`, `phone?: string`, `document?: string`, `email?: string`, `notes?: string` | `name` não pode ser vazio. Retorna `Client`. |
| `update_client` | `id*: integer`, `name*: string`, `phone?: string`, `document?: string`, `email?: string`, `notes?: string` | Atualiza cliente ativo (Read-Modify-Write). |
| `archive_client` | `id*: integer` | Soft delete (`archivedAt`). Retorna `CONFLICT` se houver veículos ativos vinculados. |
| `unarchive_client` | `id*: integer` | Restaura cliente arquivado. |

### Veículos

| Ferramenta | Parâmetros (`*` = obrigatório) | Regras e comportamento |
| :--- | :--- | :--- |
| `create_vehicle` | `clientId*: integer`, `plate*: string`, `brand*: string`, `model*: string`, `year?: integer`, `color?: string`, `mileage?: integer`, `notes?: string` | `clientId` deve ser cliente ativo; `plate` normalizada (`ABC1234` / `ABC1D23`) e única inclusive entre arquivados; `year` em `1900..=2100`; `mileage >= 0`. |
| `update_vehicle` | `id*: integer`, `clientId*: integer`, `plate*: string`, `brand*: string`, `model*: string`, `year?: integer`, `color?: string`, `mileage?: integer`, `notes?: string` | Atualiza veículo ativo (Read-Modify-Write). |
| `archive_vehicle` | `id*: integer` | Soft delete. Retorna `CONFLICT` se houver OS ativas vinculadas. |
| `unarchive_vehicle` | `id*: integer` | Restaura veículo arquivado. Retorna `CONFLICT` se o cliente vinculado estiver arquivado. |

### Ordens de Serviço

| Ferramenta | Parâmetros (`*` = obrigatório) | Regras e comportamento |
| :--- | :--- | :--- |
| `create_service_order` | `vehicleId*: integer`, `description*: string`, `diagnosis?: string`, `discountCents?: integer`, `footerNotes?: string`, `dueAt?: string`, `items?: ItemInput[]` | Cria OS com status inicial `open` e itens em transação única. Retorna `ServiceOrderDetail`. |
| `update_service_order` | `id*: integer`, `vehicleId?: integer`, `status*: ServiceOrderStatus`, `description*: string`, `diagnosis?: string`, `discountCents*: integer`, `footerNotes?: string`, `dueAt?: string`, `items?: ItemInput[]` | Atualiza OS ativa. **Se `items` for enviado, substitui todos os itens atuais; se omitido (`null`/ausente), mantém os itens existentes.** |
| `update_service_order_status` | `id*: integer`, `status*: ServiceOrderStatus` | Atualiza apenas o status (e `completedAt` se `completed`). |
| `archive_service_order` | `id*: integer` | Soft delete da OS. |
| `unarchive_service_order` | `id*: integer` | Restaura OS arquivada. Retorna `CONFLICT` se veículo ou cliente estiverem arquivados. |

#### Estrutura de `ItemInput` (para `create_service_order` / `update_service_order`)

```json
{
  "kind": "service",
  "description": "Troca dos amortecedores",
  "quantity": 1,
  "unitPriceCents": 18000,
  "discountCents": 0,
  "side": "both",
  "position": "front"
}
```

- `quantity > 0`, `unitPriceCents >= 0`, `discountCents >= 0` e `discountCents <= quantity * unitPriceCents`.
- `parentItemIndex` (0-based) só é válido para `kind: "part"` referenciando um item anterior no mesmo array com `kind: "service"`.
- Não informe `parentItemId` e `parentItemIndex` ao mesmo tempo.

#### Campos opcionais por tipo de item

| Campo | Itens | Valores |
| :--- | :--- | :--- |
| `side` | Serviço | `right`, `left`, `both` ou `null`. |
| `position` | Serviço | `front`, `rear` ou `null`. Pode ser preenchido independentemente do lado. |
| `customerSupplied` | Peça | Booleano. `true` para peça fornecida pelo cliente. Padrão `false`. |
| `isUsed` | Peça | Booleano. `true` para peça usada. Padrão `false`. |

Exemplo de peça vinculada ao primeiro serviço do mesmo array `items`:

```json
{
  "kind": "part",
  "description": "Amortecedor dianteiro",
  "quantity": 2,
  "unitPriceCents": 0,
  "parentItemIndex": 0,
  "customerSupplied": true,
  "isUsed": true
}
```

As duas marcações podem ser usadas juntas. Qualquer uma delas gera um aviso de garantia para aquela peça. Em `update_service_order_item` ou ao reenviar `items` em `update_service_order`, consulte a OS e reenvie os campos de localização e de classificação que devem ser preservados. Use `null` para limpar lado ou posição e `false` para desmarcar a classificação de uma peça.

### Itens de Ordem de Serviço

| Ferramenta | Parâmetros (`*` = obrigatório) | Regras e comportamento |
| :--- | :--- | :--- |
| `add_service_order_item` | `serviceOrderId*: integer`, `kind*: ServiceOrderItemKind`, `description*: string`, `quantity*: integer`, `unitPriceCents*: integer`, `discountCents?: integer`, `parentItemId?: integer`, campos opcionais por tipo de item | Adiciona item à OS ativa e retorna `ServiceOrderDetail` atualizado. `parentItemId` só pode apontar para um `service` da mesma OS quando `kind == "part"`. |
| `update_service_order_item` | `itemId*: integer`, `kind*: ServiceOrderItemKind`, `description*: string`, `quantity*: integer`, `unitPriceCents*: integer`, `discountCents?: integer`, `parentItemId?: integer`, campos opcionais por tipo de item | Atualiza item existente. Não permite mudar um `service` para `part` se já houver peças vinculadas a ele. |
| `remove_service_order_item` | `itemId*: integer` | Remove o item e retorna `ServiceOrderDetail`. **Atenção:** remover um `service` remove em cascata todas as peças (`part`) vinculadas a ele (`ON DELETE CASCADE`). |

---

## 3. Códigos de Erro Retornados (`isError: true`)

Quando uma tool falha em regra de negócio, o conteúdo retorna um JSON `{ "code": "...", "message": "...", "field"?: "..." }`:

- `READ_ONLY_MODE` — tentativa de escrita com modo somente leitura ativo.
- `VALIDATION_ERROR` — parâmetro inválido (campo específico em `field`).
- `NOT_FOUND` — cliente, veículo, OS ou item não encontrado (ou arquivado).
- `CONFLICT` — placa duplicada ou violação de dependência ao arquivar/desarquivar.
- `DATABASE_ERROR` / `INTERNAL_ERROR` — erro interno de persistência.
- Códigos externos em `lookup_vehicle_by_plate`: `INVALID_API_KEY`, `INSUFFICIENT_BALANCE`, `EMAIL_NOT_VERIFIED`, `TERMS_NOT_ACCEPTED`, `RATE_LIMIT_EXCEEDED`, `VEHICLE_API_UNAVAILABLE`.
