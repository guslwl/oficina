import { Archive, ArchiveRestore, Pencil, Plus, Printer, Search } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { listClients } from "../api/clients";
import {
  archiveServiceOrder,
  createServiceOrder,
  getServiceOrderDetail,
  listServiceOrders,
  unarchiveServiceOrder,
  updateServiceOrder,
} from "../api/serviceOrders";
import { listVehicles } from "../api/vehicles";
import { ServiceOrderItemsEditor } from "../components/serviceOrders/ServiceOrderItemsEditor";
import {
  computeDraftTotals,
  createInitialDraftItemsState,
  type DraftItemsState,
  draftStateToItemInputs,
  itemsToDraftState,
} from "../components/serviceOrders/serviceOrderDraft";
import { Badge, ServiceOrderStatusBadge, STATUS_LABELS } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { VehicleComboBox } from "../components/vehicles/VehicleComboBox";
import type { Client } from "../types/client";
import { AppError } from "../types/error";
import type {
  ServiceOrderDetail,
  ServiceOrderListItem,
  ServiceOrderStatus,
} from "../types/serviceOrder";
import type { VehicleWithClient } from "../types/vehicle";
import { formatDateTime, formatPlate, toOptionalTrimmed } from "../utils/format";
import { centsToInputValue, formatCurrencyCents, parseCurrencyToCents } from "../utils/money";

export interface ServiceOrdersPageProps {
  onPrintOrder: (detail: ServiceOrderDetail) => void;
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

export function ServiceOrdersPage({ onPrintOrder }: ServiceOrdersPageProps) {
  const [orders, setOrders] = useState<ServiceOrderListItem[]>([]);
  const [vehicles, setVehicles] = useState<VehicleWithClient[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [statusFilter, setStatusFilter] = useState<ServiceOrderStatus | "">("");
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createVehicleInlineOpen, setCreateVehicleInlineOpen] = useState(false);
  const [createForm, setCreateForm] = useState<OrderFormState>({
    vehicleId: "",
    status: "open",
    description: "",
    diagnosis: "",
    discount: "0,00",
    dueAt: "",
    footerNotes: "",
  });
  const [createDraft, setCreateDraft] = useState<DraftItemsState>(createInitialDraftItemsState);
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
  const [editDraft, setEditDraft] = useState<DraftItemsState>(createInitialDraftItemsState);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Archive modal state
  const [archiveTarget, setArchiveTarget] = useState<ServiceOrderListItem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  // Unarchive modal state
  const [unarchiveTarget, setUnarchiveTarget] = useState<ServiceOrderListItem | null>(null);
  const [unarchiving, setUnarchiving] = useState(false);
  const [unarchiveError, setUnarchiveError] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setPageError(null);
    try {
      const [ordersData, vehiclesData] = await Promise.all([
        listServiceOrders({
          status: statusFilter || null,
          search,
          includeArchived: showArchived,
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
  }, [statusFilter, search, showArchived]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const loadClientsForModal = useCallback(async () => {
    try {
      const data = await listClients();
      if (Array.isArray(data)) {
        setClients(data);
      }
    } catch {
      // Keep existing clients list; user can still register a client inline
    }
  }, []);

  function handleInlineVehicleCreated(vehicle: VehicleWithClient) {
    setVehicles((prev) => [vehicle, ...prev.filter((v) => v.id !== vehicle.id)]);
  }

  function handleInlineClientCreated(client: Client) {
    setClients((prev) =>
      [...prev.filter((c) => c.id !== client.id), client].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR"),
      ),
    );
  }

  function openCreateModal() {
    setCreateVehicleInlineOpen(false);
    setCreateForm({
      vehicleId: "",
      status: "open",
      description: "",
      diagnosis: "",
      discount: "0,00",
      dueAt: "",
      footerNotes: "",
    });
    setCreateDraft(createInitialDraftItemsState());
    setCreateError(null);
    setCreateOpen(true);
    void loadClientsForModal();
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

    const parsedItems = draftStateToItemInputs(createDraft);
    if (typeof parsedItems === "string") {
      setCreateError(parsedItems);
      return;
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
    void loadClientsForModal();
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
    setEditDraft(itemsToDraftState(detail.items));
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

    const parsedItems = draftStateToItemInputs(editDraft);
    if (typeof parsedItems === "string") {
      setEditError(parsedItems);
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
        items: parsedItems,
      });
      syncEditState(updated);
      await loadOrders();
    } catch (err) {
      setEditError(err instanceof AppError ? err.message : "Erro ao atualizar Ordem de Serviço.");
    } finally {
      setSavingEdit(false);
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

  async function handleConfirmUnarchive() {
    if (!unarchiveTarget) {
      return;
    }
    setUnarchiving(true);
    setUnarchiveError(null);
    try {
      await unarchiveServiceOrder(unarchiveTarget.id);
      setUnarchiveTarget(null);
      await loadOrders();
    } catch (err) {
      setUnarchiveError(
        err instanceof AppError ? err.message : "Não foi possível desarquivar a Ordem de Serviço.",
      );
    } finally {
      setUnarchiving(false);
    }
  }

  // Live totals preview for create and edit modals
  const createTotalsPreview = computeDraftTotals(createDraft, createForm.discount);
  const editTotalsPreview = computeDraftTotals(editDraft, editForm.discount);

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

        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 select-none hover:bg-slate-50">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>Mostrar arquivados</span>
        </label>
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
                {orders.map((order) => {
                  const isArchived = order.archivedAt !== null;
                  return (
                    <tr
                      key={order.id}
                      className={
                        isArchived
                          ? "bg-slate-50/80 text-slate-500 hover:bg-slate-100/70"
                          : "hover:bg-slate-50/70"
                      }
                    >
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        <span className={isArchived ? "text-slate-500" : undefined}>
                          #{order.id}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800">{order.clientName}</td>
                      <td className="px-4 py-3 text-slate-600">
                        {order.vehicleBrand} {order.vehicleModel}{" "}
                        <span className="font-mono text-xs text-slate-500">
                          ({formatPlate(order.vehiclePlate)})
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <ServiceOrderStatusBadge status={order.status} />
                          {isArchived ? <Badge variant="neutral">Arquivado</Badge> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">
                        {formatCurrencyCents(order.totalCents)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {formatDateTime(order.updatedAt)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {isArchived ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<ArchiveRestore className="h-3.5 w-3.5 text-emerald-700" />}
                              onClick={() => {
                                setUnarchiveError(null);
                                setUnarchiveTarget(order);
                              }}
                              className="text-emerald-700 hover:bg-emerald-50"
                            >
                              Desarquivar
                            </Button>
                          ) : (
                            <>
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
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className={createVehicleInlineOpen ? "sm:col-span-3" : "sm:col-span-2"}>
              <VehicleComboBox
                id="create-os-vehicle"
                label="Veículo *"
                required
                vehicles={vehicles}
                clients={clients}
                value={createForm.vehicleId}
                onChange={(vehicleId) => setCreateForm((prev) => ({ ...prev, vehicleId }))}
                onVehicleCreated={handleInlineVehicleCreated}
                onClientCreated={handleInlineClientCreated}
                onInlineCreateOpenChange={setCreateVehicleInlineOpen}
              />
            </div>

            <div className="sm:col-span-1">
              <Input
                label="Previsão de entrega"
                type="date"
                value={createForm.dueAt}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, dueAt: e.target.value }))}
              />
            </div>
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

          <ServiceOrderItemsEditor
            value={createDraft}
            onChange={setCreateDraft}
            active={createOpen}
            disabled={creating}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Desconto geral da OS (R$)"
              value={createForm.discount}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, discount: e.target.value }))}
            />

            <div className="flex flex-col justify-end gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
              <div className="flex justify-between text-xs text-slate-600">
                <span>Mão de obra (líquido):</span>
                <span className="tabular-nums">
                  {formatCurrencyCents(createTotalsPreview.servicesTotalCents)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-slate-600">
                <span>Peças (líquido):</span>
                <span className="tabular-nums">
                  {formatCurrencyCents(createTotalsPreview.partsTotalCents)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-slate-600">
                <span>Subtotal dos itens:</span>
                <span className="tabular-nums">
                  {formatCurrencyCents(createTotalsPreview.itemsSubtotalCents)}
                </span>
              </div>
              <div className="flex justify-between border-t border-slate-200 pt-1 font-bold text-slate-900">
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
              <VehicleComboBox
                id="edit-os-vehicle"
                label="Veículo *"
                required
                vehicles={vehicles}
                clients={clients}
                value={editForm.vehicleId}
                onChange={(vehicleId) => setEditForm((prev) => ({ ...prev, vehicleId }))}
                onVehicleCreated={handleInlineVehicleCreated}
                onClientCreated={handleInlineClientCreated}
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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

              <Input
                label="Diagnóstico"
                value={editForm.diagnosis}
                onChange={(e) => setEditForm((prev) => ({ ...prev, diagnosis: e.target.value }))}
              />

              <ServiceOrderItemsEditor
                value={editDraft}
                onChange={setEditDraft}
                active={editDetail !== null}
                disabled={savingEdit}
              />

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Desconto geral da OS (R$)"
                  value={editForm.discount}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, discount: e.target.value }))}
                />

                <div className="flex flex-col justify-end gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Mão de obra (líquido):</span>
                    <span className="tabular-nums">
                      {formatCurrencyCents(editTotalsPreview.servicesTotalCents)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Peças (líquido):</span>
                    <span className="tabular-nums">
                      {formatCurrencyCents(editTotalsPreview.partsTotalCents)}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-600">
                    <span>Subtotal dos itens:</span>
                    <span className="tabular-nums">
                      {formatCurrencyCents(editTotalsPreview.itemsSubtotalCents)}
                    </span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-1 font-bold text-slate-900">
                    <span>Total estimado:</span>
                    <span className="tabular-nums">
                      {formatCurrencyCents(editTotalsPreview.totalCents)}
                    </span>
                  </div>
                </div>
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

      {/* Unarchive confirmation */}
      <Modal
        open={unarchiveTarget !== null}
        onClose={() => setUnarchiveTarget(null)}
        title="Desarquivar Ordem de Serviço"
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setUnarchiveTarget(null)}
              disabled={unarchiving}
            >
              Cancelar
            </Button>
            <Button onClick={handleConfirmUnarchive} loading={unarchiving}>
              Desarquivar OS
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Deseja desarquivar a <strong>OS #{unarchiveTarget?.id}</strong> (
            {unarchiveTarget?.clientName})? Ela voltará a aparecer nas listagens ativas e no painel.
          </p>
          {unarchiveError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {unarchiveError}
            </div>
          ) : null}
        </div>
      </Modal>
    </div>
  );
}
