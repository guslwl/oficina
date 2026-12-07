import { Archive, Pencil, Plus, Printer, Search, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
  addServiceOrderItem,
  archiveServiceOrder,
  createServiceOrder,
  getServiceOrderDetail,
  listServiceOrders,
  removeServiceOrderItem,
  updateServiceOrder,
  updateServiceOrderItem,
} from "../api/serviceOrders";
import { listVehicles } from "../api/vehicles";
import { ServiceOrderStatusBadge, STATUS_LABELS } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { AppError } from "../types/error";
import type {
  ServiceOrderDetail,
  ServiceOrderItem,
  ServiceOrderItemInput,
  ServiceOrderItemKind,
  ServiceOrderListItem,
  ServiceOrderStatus,
} from "../types/serviceOrder";
import type { VehicleWithClient } from "../types/vehicle";
import { formatDateTime, formatPlate, toOptionalTrimmed } from "../utils/format";
import {
  centsToInputValue,
  computeLineNetCents,
  computeServiceOrderTotals,
  formatCurrencyCents,
  parseCurrencyToCents,
} from "../utils/money";

export interface ServiceOrdersPageProps {
  onPrintOrder: (detail: ServiceOrderDetail) => void;
}

interface DraftItemRow {
  localKey: string;
  kind: ServiceOrderItemKind;
  description: string;
  quantity: string;
  unitPrice: string;
  discount: string;
}

interface OrderFormState {
  vehicleId: string;
  status: ServiceOrderStatus;
  description: string;
  diagnosis: string;
  discount: string;
  dueAt: string;
  footerNotes: string;
}

const ALL_STATUSES: ServiceOrderStatus[] = [
  "open",
  "in_progress",
  "waiting_parts",
  "completed",
  "canceled",
];

function createEmptyDraftRow(index: number): DraftItemRow {
  return {
    localKey: `draft-${Date.now()}-${index}`,
    kind: "service",
    description: "",
    quantity: "1",
    unitPrice: "0,00",
    discount: "0,00",
  };
}

export function ServiceOrdersPage({ onPrintOrder }: ServiceOrdersPageProps) {
  const [orders, setOrders] = useState<ServiceOrderListItem[]>([]);
  const [vehicles, setVehicles] = useState<VehicleWithClient[]>([]);
  const [statusFilter, setStatusFilter] = useState<ServiceOrderStatus | "">("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState<OrderFormState>({
    vehicleId: "",
    status: "open",
    description: "",
    diagnosis: "",
    discount: "0,00",
    dueAt: "",
    footerNotes: "",
  });
  const [createItems, setCreateItems] = useState<DraftItemRow[]>([createEmptyDraftRow(0)]);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Edit / Detail modal state
  const [editDetail, setEditDetail] = useState<ServiceOrderDetail | null>(null);
  const [editForm, setEditForm] = useState<OrderFormState>({
    vehicleId: "",
    status: "open",
    description: "",
    diagnosis: "",
    discount: "0,00",
    dueAt: "",
    footerNotes: "",
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Add/Edit item inside edit modal
  const [newItemKind, setNewItemKind] = useState<ServiceOrderItemKind>("service");
  const [newItemDesc, setNewItemDesc] = useState("");
  const [newItemQty, setNewItemQty] = useState("1");
  const [newItemPrice, setNewItemPrice] = useState("0,00");
  const [newItemDiscount, setNewItemDiscount] = useState("0,00");
  const [itemBusy, setItemBusy] = useState(false);
  const [editingItemId, setEditingItemId] = useState<number | null>(null);

  // Archive modal state
  const [archiveTarget, setArchiveTarget] = useState<ServiceOrderListItem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [ordersData, vehiclesData] = await Promise.all([
        listServiceOrders({
          status: statusFilter || null,
          search,
        }),
        listVehicles(),
      ]);
      setOrders(ordersData);
      setVehicles(vehiclesData);
    } catch (err) {
      setPageError(
        err instanceof AppError ? err.message : "Não foi possível carregar as ordens de serviço.",
      );
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  function openCreateModal() {
    setCreateForm({
      vehicleId: vehicles[0] ? String(vehicles[0].id) : "",
      status: "open",
      description: "",
      diagnosis: "",
      discount: "0,00",
      dueAt: "",
      footerNotes: "",
    });
    setCreateItems([createEmptyDraftRow(0)]);
    setCreateError(null);
    setCreateOpen(true);
  }

  function parseDraftRow(row: DraftItemRow): ServiceOrderItemInput | string {
    if (!row.description.trim()) {
      return "Informe a descrição de todos os itens adicionados.";
    }
    const qty = Number.parseInt(row.quantity, 10);
    if (!Number.isFinite(qty) || qty <= 0) {
      return `Quantidade inválida para "${row.description}".`;
    }
    const unitPriceCents = parseCurrencyToCents(row.unitPrice);
    if (unitPriceCents === null || unitPriceCents < 0) {
      return `Valor unitário inválido para "${row.description}".`;
    }
    const discountCents = parseCurrencyToCents(row.discount);
    if (discountCents === null || discountCents < 0) {
      return `Desconto inválido para "${row.description}".`;
    }
    if (discountCents > qty * unitPriceCents) {
      return `Desconto de "${row.description}" não pode ultrapassar o valor bruto do item.`;
    }
    return {
      kind: row.kind,
      description: row.description.trim(),
      quantity: qty,
      unitPriceCents,
      discountCents,
    };
  }

  async function handleCreateSubmit(event: FormEvent) {
    event.preventDefault();
    setCreateError(null);

    const vehicleId = Number.parseInt(createForm.vehicleId, 10);
    if (!Number.isFinite(vehicleId) || vehicleId <= 0) {
      setCreateError("Selecione um veículo ativo.");
      return;
    }
    if (!createForm.description.trim()) {
      setCreateError("Descrição da OS é obrigatória.");
      return;
    }

    const orderDiscountCents = parseCurrencyToCents(createForm.discount);
    if (orderDiscountCents === null || orderDiscountCents < 0) {
      setCreateError("Desconto da OS inválido.");
      return;
    }

    const parsedItems: ServiceOrderItemInput[] = [];
    for (const row of createItems) {
      if (
        createItems.length === 1 &&
        !row.description.trim() &&
        (row.unitPrice === "0,00" || !row.unitPrice.trim())
      ) {
        continue;
      }
      const result = parseDraftRow(row);
      if (typeof result === "string") {
        setCreateError(result);
        return;
      }
      parsedItems.push(result);
    }

    setCreating(true);
    try {
      await createServiceOrder({
        vehicleId,
        description: createForm.description.trim(),
        diagnosis: toOptionalTrimmed(createForm.diagnosis),
        discountCents: orderDiscountCents,
        footerNotes: toOptionalTrimmed(createForm.footerNotes),
        dueAt: toOptionalTrimmed(createForm.dueAt),
        items: parsedItems,
      });
      setCreateOpen(false);
      await loadOrders();
    } catch (err) {
      setCreateError(err instanceof AppError ? err.message : "Erro ao criar Ordem de Serviço.");
    } finally {
      setCreating(false);
    }
  }

  async function openEditModal(orderId: number) {
    setEditError(null);
    setEditingItemId(null);
    resetNewItemInputs();
    try {
      const detail = await getServiceOrderDetail(orderId);
      syncEditState(detail);
    } catch (err) {
      setPageError(
        err instanceof AppError ? err.message : "Não foi possível carregar os detalhes da OS.",
      );
    }
  }

  function syncEditState(detail: ServiceOrderDetail) {
    setEditDetail(detail);
    setEditForm({
      vehicleId: String(detail.order.vehicleId),
      status: detail.order.status,
      description: detail.order.description,
      diagnosis: detail.order.diagnosis ?? "",
      discount: centsToInputValue(detail.order.discountCents),
      dueAt: detail.order.dueAt ? detail.order.dueAt.slice(0, 10) : "",
      footerNotes: detail.order.footerNotes ?? "",
    });
  }

  function resetNewItemInputs() {
    setEditingItemId(null);
    setNewItemKind("service");
    setNewItemDesc("");
    setNewItemQty("1");
    setNewItemPrice("0,00");
    setNewItemDiscount("0,00");
  }

  async function handleSaveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editDetail) {
      return;
    }
    setEditError(null);

    const vehicleId = Number.parseInt(editForm.vehicleId, 10);
    if (!Number.isFinite(vehicleId) || vehicleId <= 0) {
      setEditError("Selecione um veículo ativo.");
      return;
    }
    if (!editForm.description.trim()) {
      setEditError("Descrição da OS é obrigatória.");
      return;
    }

    const discountCents = parseCurrencyToCents(editForm.discount);
    if (discountCents === null || discountCents < 0) {
      setEditError("Desconto da OS inválido.");
      return;
    }

    setSavingEdit(true);
    try {
      const updated = await updateServiceOrder(editDetail.order.id, {
        vehicleId,
        status: editForm.status,
        description: editForm.description.trim(),
        diagnosis: toOptionalTrimmed(editForm.diagnosis),
        discountCents,
        footerNotes: toOptionalTrimmed(editForm.footerNotes),
        dueAt: toOptionalTrimmed(editForm.dueAt),
      });
      syncEditState(updated);
      await loadOrders();
    } catch (err) {
      setEditError(err instanceof AppError ? err.message : "Erro ao atualizar Ordem de Serviço.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleSaveItem() {
    if (!editDetail) {
      return;
    }
    setEditError(null);
    if (!newItemDesc.trim()) {
      setEditError("Informe a descrição do item.");
      return;
    }
    const quantity = Number.parseInt(newItemQty, 10);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      setEditError("Quantidade do item deve ser maior que zero.");
      return;
    }
    const unitPriceCents = parseCurrencyToCents(newItemPrice);
    if (unitPriceCents === null || unitPriceCents < 0) {
      setEditError("Valor unitário do item inválido.");
      return;
    }
    const discountCents = parseCurrencyToCents(newItemDiscount);
    if (discountCents === null || discountCents < 0) {
      setEditError("Desconto do item inválido.");
      return;
    }
    if (discountCents > quantity * unitPriceCents) {
      setEditError("Desconto do item não pode ultrapassar o valor bruto.");
      return;
    }

    const payload: ServiceOrderItemInput = {
      kind: newItemKind,
      description: newItemDesc.trim(),
      quantity,
      unitPriceCents,
      discountCents,
    };

    setItemBusy(true);
    try {
      const updated = editingItemId
        ? await updateServiceOrderItem(editingItemId, payload)
        : await addServiceOrderItem(editDetail.order.id, payload);
      syncEditState(updated);
      resetNewItemInputs();
      await loadOrders();
    } catch (err) {
      setEditError(err instanceof AppError ? err.message : "Erro ao salvar item da OS.");
    } finally {
      setItemBusy(false);
    }
  }

  function startEditExistingItem(item: ServiceOrderItem) {
    setEditingItemId(item.id);
    setNewItemKind(item.kind);
    setNewItemDesc(item.description);
    setNewItemQty(String(item.quantity));
    setNewItemPrice(centsToInputValue(item.unitPriceCents));
    setNewItemDiscount(centsToInputValue(item.discountCents));
  }

  async function handleRemoveItem(itemId: number) {
    setEditError(null);
    setItemBusy(true);
    try {
      const updated = await removeServiceOrderItem(itemId);
      syncEditState(updated);
      if (editingItemId === itemId) {
        resetNewItemInputs();
      }
      await loadOrders();
    } catch (err) {
      setEditError(err instanceof AppError ? err.message : "Erro ao remover item da OS.");
    } finally {
      setItemBusy(false);
    }
  }

  async function handleOpenPrint(orderId: number) {
    setPageError(null);
    try {
      const detail = await getServiceOrderDetail(orderId);
      onPrintOrder(detail);
    } catch (err) {
      setPageError(
        err instanceof AppError ? err.message : "Não foi possível carregar a OS para impressão.",
      );
    }
  }

  async function handleConfirmArchive() {
    if (!archiveTarget) {
      return;
    }
    setArchiving(true);
    setArchiveError(null);
    try {
      await archiveServiceOrder(archiveTarget.id);
      setArchiveTarget(null);
      await loadOrders();
    } catch (err) {
      setArchiveError(
        err instanceof AppError ? err.message : "Não foi possível arquivar a Ordem de Serviço.",
      );
    } finally {
      setArchiving(false);
    }
  }

  // Live totals preview for create modal
  const createTotalsPreview = computeServiceOrderTotals(
    createItems.map((row) => ({
      kind: row.kind,
      quantity: Math.max(0, Number.parseInt(row.quantity, 10) || 0),
      unitPriceCents: parseCurrencyToCents(row.unitPrice) ?? 0,
      discountCents: parseCurrencyToCents(row.discount) ?? 0,
    })),
    parseCurrencyToCents(createForm.discount) ?? 0,
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Ordens de Serviço</h1>
          <p className="text-sm text-slate-500">
            Controle de serviços, peças, descontos e impressão de OS.
          </p>
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={openCreateModal}>
          Nova Ordem de Serviço
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por placa, cliente ou descrição..."
            aria-label="Buscar ordens de serviço"
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
        </div>

        <select
          aria-label="Filtrar por status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as ServiceOrderStatus | "")}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
        >
          <option value="">Todos os status</option>
          {ALL_STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </div>

      {pageError ? (
        <div
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          role="alert"
        >
          {pageError}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs">
        {loading && orders.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Carregando ordens de serviço...
          </div>
        ) : orders.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Nenhuma ordem de serviço encontrada.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">OS</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Cliente</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Veículo</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Status</th>
                  <th className="border-b border-slate-200 px-4 py-3 text-right font-medium">
                    Total
                  </th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Atualização</th>
                  <th className="border-b border-slate-200 px-4 py-3 text-right font-medium">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {orders.map((order) => (
                  <tr key={order.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-semibold text-slate-900">#{order.id}</td>
                    <td className="px-4 py-3 font-medium text-slate-800">{order.clientName}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {order.vehicleBrand} {order.vehicleModel}{" "}
                      <span className="font-mono text-xs text-slate-500">
                        ({formatPlate(order.vehiclePlate)})
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <ServiceOrderStatusBadge status={order.status} />
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">
                      {formatCurrencyCents(order.totalCents)}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {formatDateTime(order.updatedAt)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Printer className="h-3.5 w-3.5" />}
                          onClick={() => void handleOpenPrint(order.id)}
                        >
                          Imprimir / PDF
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Pencil className="h-3.5 w-3.5" />}
                          onClick={() => void openEditModal(order.id)}
                        >
                          Editar
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Archive className="h-3.5 w-3.5 text-red-600" />}
                          onClick={() => {
                            setArchiveError(null);
                            setArchiveTarget(order);
                          }}
                          className="text-red-600 hover:bg-red-50"
                        >
                          Arquivar
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Service Order Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nova Ordem de Serviço"
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)} disabled={creating}>
              Cancelar
            </Button>
            <Button type="submit" form="create-os-form" loading={creating}>
              Criar Ordem de Serviço
            </Button>
          </>
        }
      >
        <form id="create-os-form" onSubmit={handleCreateSubmit} className="space-y-4">
          {createError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {createError}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <label htmlFor="create-os-vehicle" className="text-sm font-medium text-slate-700">
                Veículo *
              </label>
              <select
                id="create-os-vehicle"
                value={createForm.vehicleId}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, vehicleId: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
                required
              >
                <option value="">Selecione um veículo...</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {formatPlate(v.plate)} — {v.brand} {v.model} ({v.clientName})
                  </option>
                ))}
              </select>
            </div>

            <Input
              label="Previsão de entrega"
              type="date"
              value={createForm.dueAt}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, dueAt: e.target.value }))}
            />
          </div>

          <Input
            label="Descrição / Solicitação *"
            value={createForm.description}
            onChange={(e) => setCreateForm((prev) => ({ ...prev, description: e.target.value }))}
            placeholder="Ex.: Revisão geral de freios e troca de óleo"
            required
          />

          <Input
            label="Diagnóstico inicial"
            value={createForm.diagnosis}
            onChange={(e) => setCreateForm((prev) => ({ ...prev, diagnosis: e.target.value }))}
            placeholder="Diagnóstico técnico opcional"
          />

          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-800">Itens (Serviços e Peças)</h3>
              <Button
                variant="secondary"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() =>
                  setCreateItems((prev) => [...prev, createEmptyDraftRow(prev.length)])
                }
              >
                Adicionar Item
              </Button>
            </div>

            <div className="space-y-2">
              {createItems.map((row, idx) => (
                <div
                  key={row.localKey}
                  className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:grid-cols-12 sm:items-end"
                >
                  <div className="sm:col-span-2">
                    <label
                      htmlFor={`create-item-kind-${idx}`}
                      className="text-xs font-medium text-slate-600"
                    >
                      Tipo
                    </label>
                    <select
                      id={`create-item-kind-${idx}`}
                      value={row.kind}
                      onChange={(e) => {
                        const kind = e.target.value as ServiceOrderItemKind;
                        setCreateItems((prev) =>
                          prev.map((r) => (r.localKey === row.localKey ? { ...r, kind } : r)),
                        );
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                    >
                      <option value="service">Serviço</option>
                      <option value="part">Peça</option>
                    </select>
                  </div>

                  <div className="sm:col-span-4">
                    <Input
                      label="Descrição"
                      value={row.description}
                      onChange={(e) => {
                        const description = e.target.value;
                        setCreateItems((prev) =>
                          prev.map((r) =>
                            r.localKey === row.localKey ? { ...r, description } : r,
                          ),
                        );
                      }}
                      placeholder="Ex.: Troca de óleo 5W30"
                    />
                  </div>

                  <div className="sm:col-span-1">
                    <Input
                      label="Qtd"
                      type="number"
                      min={1}
                      value={row.quantity}
                      onChange={(e) => {
                        const quantity = e.target.value;
                        setCreateItems((prev) =>
                          prev.map((r) => (r.localKey === row.localKey ? { ...r, quantity } : r)),
                        );
                      }}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <Input
                      label="Unit. (R$)"
                      value={row.unitPrice}
                      onChange={(e) => {
                        const unitPrice = e.target.value;
                        setCreateItems((prev) =>
                          prev.map((r) => (r.localKey === row.localKey ? { ...r, unitPrice } : r)),
                        );
                      }}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <Input
                      label="Desc. (R$)"
                      value={row.discount}
                      onChange={(e) => {
                        const discount = e.target.value;
                        setCreateItems((prev) =>
                          prev.map((r) => (r.localKey === row.localKey ? { ...r, discount } : r)),
                        );
                      }}
                    />
                  </div>

                  <div className="flex justify-end sm:col-span-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Remover item"
                      onClick={() =>
                        setCreateItems((prev) =>
                          prev.length > 1 ? prev.filter((r) => r.localKey !== row.localKey) : prev,
                        )
                      }
                      disabled={createItems.length <= 1}
                    >
                      <Trash2 className="h-4 w-4 text-red-600" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Desconto geral da OS (R$)"
              value={createForm.discount}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, discount: e.target.value }))}
            />

            <div className="flex flex-col justify-end rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <div className="flex justify-between text-xs text-slate-600">
                <span>Subtotal dos itens:</span>
                <span className="tabular-nums">
                  {formatCurrencyCents(createTotalsPreview.itemsSubtotalCents)}
                </span>
              </div>
              <div className="flex justify-between font-bold text-slate-900">
                <span>Total estimado:</span>
                <span className="tabular-nums">
                  {formatCurrencyCents(createTotalsPreview.totalCents)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="create-os-footer" className="text-sm font-medium text-slate-700">
              Observações de rodapé (exibidas na impressão)
            </label>
            <textarea
              id="create-os-footer"
              rows={2}
              value={createForm.footerNotes}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, footerNotes: e.target.value }))}
              placeholder="Garantia de 90 dias para mão de obra..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>
        </form>
      </Modal>

      {/* Edit / Detail Service Order Modal */}
      <Modal
        open={editDetail !== null}
        onClose={() => setEditDetail(null)}
        title={editDetail ? `Ordem de Serviço #${editDetail.order.id}` : "Ordem de Serviço"}
        description={
          editDetail
            ? `${editDetail.client.name} — ${editDetail.vehicle.brand} ${editDetail.vehicle.model} (${formatPlate(editDetail.vehicle.plate)})`
            : undefined
        }
        size="xl"
        footer={
          <>
            {editDetail ? (
              <Button
                variant="secondary"
                icon={<Printer className="h-4 w-4" />}
                onClick={() => onPrintOrder(editDetail)}
              >
                Imprimir / PDF
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setEditDetail(null)} disabled={savingEdit}>
              Fechar
            </Button>
            <Button type="submit" form="edit-os-form" loading={savingEdit}>
              Salvar Dados da OS
            </Button>
          </>
        }
      >
        {editDetail ? (
          <div className="space-y-5">
            {editError ? (
              <div
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                role="alert"
              >
                {editError}
              </div>
            ) : null}

            <form id="edit-os-form" onSubmit={handleSaveEdit} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="edit-os-vehicle" className="text-sm font-medium text-slate-700">
                    Veículo *
                  </label>
                  <select
                    id="edit-os-vehicle"
                    value={editForm.vehicleId}
                    onChange={(e) =>
                      setEditForm((prev) => ({ ...prev, vehicleId: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    required
                  >
                    {vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        {formatPlate(v.plate)} — {v.brand} {v.model}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="edit-os-status" className="text-sm font-medium text-slate-700">
                    Status *
                  </label>
                  <select
                    id="edit-os-status"
                    value={editForm.status}
                    onChange={(e) =>
                      setEditForm((prev) => ({
                        ...prev,
                        status: e.target.value as ServiceOrderStatus,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {ALL_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>

                <Input
                  label="Previsão"
                  type="date"
                  value={editForm.dueAt}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, dueAt: e.target.value }))}
                />
              </div>

              <Input
                label="Descrição *"
                value={editForm.description}
                onChange={(e) => setEditForm((prev) => ({ ...prev, description: e.target.value }))}
                required
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Diagnóstico"
                  value={editForm.diagnosis}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, diagnosis: e.target.value }))}
                />
                <Input
                  label="Desconto geral da OS (R$)"
                  value={editForm.discount}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, discount: e.target.value }))}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="edit-os-footer" className="text-sm font-medium text-slate-700">
                  Observações de rodapé
                </label>
                <textarea
                  id="edit-os-footer"
                  rows={2}
                  value={editForm.footerNotes}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, footerNotes: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </form>

            {/* Items manager */}
            <div className="space-y-3 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Itens da OS</h3>
                <span className="text-sm font-bold text-slate-900">
                  Total Atual: {formatCurrencyCents(editDetail.totals.totalCents)}
                </span>
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="border-b border-slate-200 px-3 py-2">Tipo</th>
                      <th className="border-b border-slate-200 px-3 py-2">Descrição</th>
                      <th className="border-b border-slate-200 px-3 py-2 text-right">Qtd</th>
                      <th className="border-b border-slate-200 px-3 py-2 text-right">Unit.</th>
                      <th className="border-b border-slate-200 px-3 py-2 text-right">Desc.</th>
                      <th className="border-b border-slate-200 px-3 py-2 text-right">Líquido</th>
                      <th className="border-b border-slate-200 px-3 py-2 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {editDetail.items.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-4 text-center text-slate-500">
                          Nenhum item cadastrado.
                        </td>
                      </tr>
                    ) : (
                      editDetail.items.map((item) => (
                        <tr key={item.id}>
                          <td className="px-3 py-2 font-medium">
                            {item.kind === "service" ? "Serviço" : "Peça"}
                          </td>
                          <td className="px-3 py-2">{item.description}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{item.quantity}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatCurrencyCents(item.unitPriceCents)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {formatCurrencyCents(item.discountCents)}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">
                            {formatCurrencyCents(computeLineNetCents(item))}
                          </td>
                          <td className="px-3 py-2">
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => startEditExistingItem(item)}
                                disabled={itemBusy}
                              >
                                Editar
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => void handleRemoveItem(item.id)}
                                disabled={itemBusy}
                                className="text-red-600 hover:bg-red-50"
                              >
                                Remover
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-12 sm:items-end">
                <div className="sm:col-span-2">
                  <label htmlFor="edit-item-kind" className="text-xs font-medium text-slate-600">
                    Tipo
                  </label>
                  <select
                    id="edit-item-kind"
                    value={newItemKind}
                    onChange={(e) => setNewItemKind(e.target.value as ServiceOrderItemKind)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs"
                  >
                    <option value="service">Serviço</option>
                    <option value="part">Peça</option>
                  </select>
                </div>
                <div className="sm:col-span-4">
                  <Input
                    label={editingItemId ? "Editar descrição" : "Novo item"}
                    value={newItemDesc}
                    onChange={(e) => setNewItemDesc(e.target.value)}
                    placeholder="Descrição do serviço ou peça"
                  />
                </div>
                <div className="sm:col-span-1">
                  <Input
                    label="Qtd"
                    type="number"
                    min={1}
                    value={newItemQty}
                    onChange={(e) => setNewItemQty(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input
                    label="Unit. (R$)"
                    value={newItemPrice}
                    onChange={(e) => setNewItemPrice(e.target.value)}
                  />
                </div>
                <div className="sm:col-span-2">
                  <Input
                    label="Desc. (R$)"
                    value={newItemDiscount}
                    onChange={(e) => setNewItemDiscount(e.target.value)}
                  />
                </div>
                <div className="flex gap-1 sm:col-span-1">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void handleSaveItem()}
                    loading={itemBusy}
                    className="w-full"
                  >
                    {editingItemId ? "Salvar" : "Add"}
                  </Button>
                </div>
              </div>
              {editingItemId ? (
                <div className="flex justify-end">
                  <Button variant="ghost" size="sm" onClick={resetNewItemInputs}>
                    Cancelar edição do item
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Archive confirmation */}
      <Modal
        open={archiveTarget !== null}
        onClose={() => setArchiveTarget(null)}
        title="Arquivar Ordem de Serviço"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setArchiveTarget(null)} disabled={archiving}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={handleConfirmArchive} loading={archiving}>
              Arquivar OS
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Deseja arquivar a <strong>OS #{archiveTarget?.id}</strong> ({archiveTarget?.clientName}
            )?
          </p>
          {archiveError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {archiveError}
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
