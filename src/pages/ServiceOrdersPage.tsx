import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Info,
  Pencil,
  Plus,
  Printer,
  Search,
  X,
} from "lucide-react";
import { type FormEvent, type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { listClients } from "../api/clients";
import {
  archiveServiceOrder,
  createServiceOrder,
  getServiceOrderDetail,
  listServiceOrders,
  unarchiveServiceOrder,
  updateServiceOrder,
  updateServiceOrderStatus,
} from "../api/serviceOrders";
import { listVehicles } from "../api/vehicles";
import { ServiceOrderItemsEditor } from "../components/serviceOrders/ServiceOrderItemsEditor";
import {
  computeDraftTotals,
  createInitialDraftItemsState,
  type DraftItemsState,
  type DraftPartRow,
  draftStateToItemInputs,
  itemsToDraftState,
} from "../components/serviceOrders/serviceOrderDraft";
import { Badge, ServiceOrderStatusBadge, STATUS_LABELS } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { CurrencyInput } from "../components/ui/CurrencyInput";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { useToast } from "../components/ui/Toast";
import { VehicleComboBox } from "../components/vehicles/VehicleComboBox";
import type { Client } from "../types/client";
import { AppError } from "../types/error";
import type { ScreenNavigationContext } from "../types/navigation";
import type {
  ServiceOrderDetail,
  ServiceOrderItemInput,
  ServiceOrderListItem,
  ServiceOrderStatus,
  ServiceOrderTotals,
} from "../types/serviceOrder";
import type { VehicleWithClient } from "../types/vehicle";
import { capitalizeEditedFieldWords, capitalizeFieldWords } from "../utils/capitalizeFieldWords";
import { celebrateCompletion } from "../utils/celebrateCompletion";
import { formatDate, formatDateTime, formatPlate, toOptionalTrimmed } from "../utils/format";
import { centsToInputValue, formatCurrencyCents, parseCurrencyToCents } from "../utils/money";

export interface ServiceOrdersPageProps {
  onPrintOrder: (detail: ServiceOrderDetail) => void;
  initialContext?: ScreenNavigationContext | null;
  onConsumeContext?: () => void;
  refreshVersion?: number;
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

interface ParsedOrderPayload {
  vehicleId: number;
  description: string;
  discountCents: number;
  items: ServiceOrderItemInput[];
}

interface OrderFormRefs {
  vehicleWrapperRef: RefObject<HTMLDivElement | null>;
  descriptionRef: RefObject<HTMLInputElement | null>;
  itemsWrapperRef: RefObject<HTMLDivElement | null>;
  discountRef: RefObject<HTMLInputElement | null>;
}

const ALL_STATUSES: ServiceOrderStatus[] = [
  "open",
  "in_progress",
  "waiting_parts",
  "completed",
  "canceled",
];

const STATUS_FILTER_PILLS: Array<{ value: ServiceOrderStatus | ""; label: string }> = [
  { value: "", label: "Todas" },
  { value: "open", label: "Abertas" },
  { value: "in_progress", label: "Em andamento" },
  { value: "waiting_parts", label: "Aguardando peças" },
  { value: "completed", label: "Concluídas" },
  { value: "canceled", label: "Canceladas" },
];

const ACTIVE_ORDER_STATUSES = new Set<ServiceOrderStatus>(["open", "in_progress", "waiting_parts"]);

const KNOWN_FORM_FIELDS = new Set(["vehicleId", "description", "discountCents", "items"]);

function createEmptyOrderForm(vehicleId = ""): OrderFormState {
  return {
    vehicleId,
    status: "open",
    description: "",
    diagnosis: "",
    discount: "0,00",
    dueAt: "",
    footerNotes: "",
  };
}

function getLocalTodayIsoDate(): string {
  const now = new Date();
  const year = String(now.getFullYear());
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isOrderDueOverdue(order: ServiceOrderListItem): boolean {
  if (order.archivedAt !== null || !ACTIVE_ORDER_STATUSES.has(order.status) || !order.dueAt) {
    return false;
  }
  const datePart = order.dueAt.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    return false;
  }
  return datePart < getLocalTodayIsoDate();
}

function serializeOrderSnapshot(form: OrderFormState, draft: DraftItemsState): string {
  const partSnapshot = (part: DraftPartRow) => ({
    description: part.description,
    quantity: part.quantity,
    unitPrice: part.unitPrice,
    discount: part.discount,
    customerSupplied: part.customerSupplied ?? false,
    isUsed: part.isUsed ?? false,
  });

  return JSON.stringify({
    vehicleId: form.vehicleId,
    status: form.status,
    description: form.description,
    diagnosis: form.diagnosis,
    discount: form.discount,
    dueAt: form.dueAt,
    footerNotes: form.footerNotes,
    services: draft.services.map((svc) => ({
      description: svc.description,
      laborPrice: svc.laborPrice,
      discount: svc.discount,
      side: svc.side ?? null,
      position: svc.position ?? null,
      parts: svc.parts.map(partSnapshot),
    })),
    standaloneParts: draft.standaloneParts.map(partSnapshot),
  });
}

function validateOrderForm(
  form: OrderFormState,
  draft: DraftItemsState,
): { fieldErrors: Record<string, string>; parsed?: ParsedOrderPayload } {
  const fieldErrors: Record<string, string> = {};

  const vehicleId = Number.parseInt(form.vehicleId, 10);
  if (!Number.isFinite(vehicleId) || vehicleId <= 0) {
    fieldErrors.vehicleId = "Selecione um veículo ativo.";
  }

  const trimmedDescription = form.description.trim();
  if (!trimmedDescription) {
    fieldErrors.description = "Descrição da OS é obrigatória.";
  }

  const discountCents = parseCurrencyToCents(form.discount);
  if (discountCents === null || discountCents < 0) {
    fieldErrors.discountCents = "Desconto da OS inválido.";
  }

  const parsedItems = draftStateToItemInputs(draft);
  if (typeof parsedItems === "string") {
    fieldErrors.items = parsedItems;
  }

  if (
    Object.keys(fieldErrors).length > 0 ||
    discountCents === null ||
    typeof parsedItems === "string"
  ) {
    return { fieldErrors };
  }

  return {
    fieldErrors,
    parsed: {
      vehicleId,
      description: trimmedDescription,
      discountCents,
      items: parsedItems,
    },
  };
}

function focusFirstOrderError(errors: Record<string, string>, refs: OrderFormRefs) {
  if (errors.vehicleId) {
    const input = refs.vehicleWrapperRef.current?.querySelector<HTMLInputElement>("input");
    refs.vehicleWrapperRef.current?.scrollIntoView?.({ block: "nearest" });
    input?.focus();
    return;
  }
  if (errors.description) {
    refs.descriptionRef.current?.scrollIntoView?.({ block: "nearest" });
    refs.descriptionRef.current?.focus();
    return;
  }
  if (errors.items) {
    refs.itemsWrapperRef.current?.scrollIntoView?.({ block: "nearest" });
    const inputs = Array.from(
      refs.itemsWrapperRef.current?.querySelectorAll<HTMLInputElement>("input:not([disabled])") ??
        [],
    );
    const firstBlank = inputs.find((el) => el.value.trim() === "");
    (firstBlank ?? inputs[0])?.focus();
    return;
  }
  if (errors.discountCents) {
    refs.discountRef.current?.scrollIntoView?.({ block: "nearest" });
    refs.discountRef.current?.focus();
  }
}

function OrderFinancialSummary({ totals }: { totals: ServiceOrderTotals }) {
  const discountExceedsSubtotal = totals.orderDiscountCents > totals.itemsSubtotalCents;

  return (
    <div className="flex flex-col justify-end gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm">
      <div className="flex justify-between text-xs text-slate-600">
        <span>Mão de obra (líquido):</span>
        <span className="tabular-nums">{formatCurrencyCents(totals.servicesTotalCents)}</span>
      </div>
      <div className="flex justify-between text-xs text-slate-600">
        <span>Peças (líquido):</span>
        <span className="tabular-nums">{formatCurrencyCents(totals.partsTotalCents)}</span>
      </div>
      <div className="flex justify-between text-xs text-slate-600">
        <span>Subtotal dos itens:</span>
        <span className="tabular-nums">{formatCurrencyCents(totals.itemsSubtotalCents)}</span>
      </div>
      {totals.orderDiscountCents > 0 ? (
        <div className="flex justify-between text-xs font-medium text-red-700">
          <span>Desconto geral:</span>
          <span className="tabular-nums">- {formatCurrencyCents(totals.orderDiscountCents)}</span>
        </div>
      ) : null}
      <div className="flex justify-between border-t border-slate-200 pt-1.5 font-bold text-slate-900">
        <span>Total estimado:</span>
        <span className="tabular-nums">{formatCurrencyCents(totals.totalCents)}</span>
      </div>
      {discountExceedsSubtotal ? (
        <p
          role="status"
          className="mt-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800"
        >
          O desconto geral excede o subtotal dos itens; o total será limitado a R$ 0,00.
        </p>
      ) : null}
    </div>
  );
}

interface UnsavedChangesBannerProps {
  bannerRef: RefObject<HTMLDivElement | null>;
  continueButtonRef: RefObject<HTMLButtonElement | null>;
  disabled: boolean;
  onContinue: () => void;
  onDiscard: () => void;
}

function UnsavedChangesBanner({
  bannerRef,
  continueButtonRef,
  disabled,
  onContinue,
  onDiscard,
}: UnsavedChangesBannerProps) {
  return (
    <div
      ref={bannerRef}
      role="alert"
      className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 shadow-xs"
    >
      <div className="flex items-center gap-2 font-medium">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
        <span>Há alterações não salvas. Deseja descartar?</span>
      </div>
      <div className="flex items-center gap-2">
        <Button
          ref={continueButtonRef}
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={onContinue}
        >
          Continuar editando
        </Button>
        <Button variant="danger" size="sm" disabled={disabled} onClick={onDiscard}>
          Descartar
        </Button>
      </div>
    </div>
  );
}

interface OrderActionButtonsProps {
  order: ServiceOrderListItem;
  loadingOrderId: number | null;
  loadingAction: "edit" | "print" | null;
  onOpenPrint: (orderId: number) => void;
  onOpenEdit: (orderId: number) => void;
  onRequestArchive: (order: ServiceOrderListItem) => void;
  onRequestUnarchive: (order: ServiceOrderListItem) => void;
}

function OrderActionButtons({
  order,
  loadingOrderId,
  loadingAction,
  onOpenPrint,
  onOpenEdit,
  onRequestArchive,
  onRequestUnarchive,
}: OrderActionButtonsProps) {
  const isArchived = order.archivedAt !== null;
  const isRowBusy = loadingOrderId === order.id;
  const isAnyOrderLoading = loadingOrderId !== null;

  if (isArchived) {
    return (
      <Button
        data-cuelume-tap="open"
        variant="ghost"
        size="sm"
        title="Desarquivar"
        aria-label={`Desarquivar OS #${order.id}`}
        icon={<ArchiveRestore className="h-3.5 w-3.5 text-emerald-700" />}
        onClick={() => onRequestUnarchive(order)}
        className="text-emerald-700 hover:bg-emerald-50"
      />
    );
  }

  return (
    <>
      <Button
        data-cuelume-tap="open"
        variant="ghost"
        size="sm"
        title="Imprimir / PDF"
        aria-label={`Imprimir / PDF OS #${order.id}`}
        icon={<Printer className="h-3.5 w-3.5" />}
        loading={isRowBusy && loadingAction === "print"}
        disabled={isAnyOrderLoading}
        onClick={() => onOpenPrint(order.id)}
      />
      <Button
        data-cuelume-tap="open"
        variant="ghost"
        size="sm"
        title="Editar"
        aria-label={`Editar OS #${order.id}`}
        icon={<Pencil className="h-3.5 w-3.5" />}
        loading={isRowBusy && loadingAction === "edit"}
        disabled={isAnyOrderLoading}
        onClick={() => onOpenEdit(order.id)}
      />
      <Button
        data-cuelume-tap="open"
        variant="ghost"
        size="sm"
        title="Arquivar"
        aria-label={`Arquivar OS #${order.id}`}
        icon={<Archive className="h-3.5 w-3.5" />}
        disabled={isAnyOrderLoading}
        onClick={() => onRequestArchive(order)}
        className="text-slate-600 hover:bg-red-50 hover:text-red-600 focus-visible:bg-red-50 focus-visible:text-red-600 focus-visible:ring-red-500"
      />
    </>
  );
}

export function ServiceOrdersPage({
  onPrintOrder,
  initialContext,
  onConsumeContext,
  refreshVersion,
}: ServiceOrdersPageProps) {
  const { showToast } = useToast();

  const [orders, setOrders] = useState<ServiceOrderListItem[]>([]);
  const [vehicles, setVehicles] = useState<VehicleWithClient[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [statusFilter, setStatusFilter] = useState<ServiceOrderStatus | "">(
    () => initialContext?.statusFilter ?? "",
  );
  const [search, setSearch] = useState(() => initialContext?.search ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(() => initialContext?.search ?? "");
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [loadingOrderId, setLoadingOrderId] = useState<number | null>(null);
  const [loadingAction, setLoadingAction] = useState<"edit" | "print" | null>(null);
  const [quickStatusSavingId, setQuickStatusSavingId] = useState<number | null>(null);
  const [statusConfirmTarget, setStatusConfirmTarget] = useState<{
    order: ServiceOrderListItem;
    nextStatus: ServiceOrderStatus;
  } | null>(null);

  const ordersRequestIdRef = useRef(0);

  // Create modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [createVehicleInlineOpen, setCreateVehicleInlineOpen] = useState(false);
  const [createForm, setCreateForm] = useState<OrderFormState>(() => createEmptyOrderForm());
  const [createDescriptionEdited, setCreateDescriptionEdited] = useState(false);
  const [createDraft, setCreateDraft] = useState<DraftItemsState>(createInitialDraftItemsState);
  const [createInitialSnapshot, setCreateInitialSnapshot] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createFieldErrors, setCreateFieldErrors] = useState<Record<string, string>>({});
  const [createDiscardConfirmOpen, setCreateDiscardConfirmOpen] = useState(false);

  // Edit / Detail modal state
  const [editDetail, setEditDetail] = useState<ServiceOrderDetail | null>(null);
  const [editVehicleInlineOpen, setEditVehicleInlineOpen] = useState(false);
  const [editForm, setEditForm] = useState<OrderFormState>(() => createEmptyOrderForm());
  const [editDraft, setEditDraft] = useState<DraftItemsState>(createInitialDraftItemsState);
  const [editInitialSnapshot, setEditInitialSnapshot] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);
  const [savingAndPrinting, setSavingAndPrinting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string>>({});
  const [editDiscardConfirmOpen, setEditDiscardConfirmOpen] = useState(false);
  const [editPrintPromptOpen, setEditPrintPromptOpen] = useState(false);
  const [reopenConfirmMode, setReopenConfirmMode] = useState<"save" | "print" | null>(null);

  // Archive / Unarchive modal state
  const [archiveTarget, setArchiveTarget] = useState<ServiceOrderListItem | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const [unarchiveTarget, setUnarchiveTarget] = useState<ServiceOrderListItem | null>(null);
  const [unarchiving, setUnarchiving] = useState(false);
  const [unarchiveError, setUnarchiveError] = useState<string | null>(null);

  // Form & prompt refs
  const createVehicleWrapperRef = useRef<HTMLDivElement>(null);
  const createDescriptionRef = useRef<HTMLInputElement>(null);
  const createItemsWrapperRef = useRef<HTMLDivElement>(null);
  const createDiscountRef = useRef<HTMLInputElement>(null);
  const createDiscardBannerRef = useRef<HTMLDivElement>(null);
  const createContinueBtnRef = useRef<HTMLButtonElement>(null);

  const editVehicleWrapperRef = useRef<HTMLDivElement>(null);
  const editDescriptionRef = useRef<HTMLInputElement>(null);
  const editItemsWrapperRef = useRef<HTMLDivElement>(null);
  const editDiscountRef = useRef<HTMLInputElement>(null);
  const editDiscardBannerRef = useRef<HTMLDivElement>(null);
  const editContinueBtnRef = useRef<HTMLButtonElement>(null);
  const editPrintBannerRef = useRef<HTMLDivElement>(null);
  const editSaveAndPrintBtnRef = useRef<HTMLButtonElement>(null);
  const editReopenBannerRef = useRef<HTMLDivElement>(null);
  const editReopenCancelBtnRef = useRef<HTMLButtonElement>(null);

  const createDescription = createDescriptionEdited
    ? createForm.description
    : createDraft.services
        .map((service) => service.description.trim())
        .filter(Boolean)
        .join("; ");
  const createIsDirty =
    createOpen && serializeOrderSnapshot(createForm, createDraft) !== createInitialSnapshot;
  const editIsDirty =
    editDetail !== null && serializeOrderSnapshot(editForm, editDraft) !== editInitialSnapshot;

  // Debounce search query (immediate when cleared)
  useEffect(() => {
    if (search === "") {
      setDebouncedSearch("");
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, 200);
    return () => clearTimeout(timer);
  }, [search]);

  const loadOrders = useCallback(async () => {
    const requestId = ordersRequestIdRef.current + 1;
    ordersRequestIdRef.current = requestId;
    setLoading(true);
    setPageError(null);
    try {
      const ordersData = await listServiceOrders({
        status: statusFilter || null,
        search: debouncedSearch,
        includeArchived: showArchived,
      });
      if (requestId !== ordersRequestIdRef.current) {
        return;
      }
      setOrders(ordersData);
    } catch (err) {
      if (requestId !== ordersRequestIdRef.current) {
        return;
      }
      setPageError(
        err instanceof AppError ? err.message : "Não foi possível carregar as ordens de serviço.",
      );
    } finally {
      if (requestId === ordersRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [statusFilter, debouncedSearch, showArchived]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const loadVehicles = useCallback(async () => {
    try {
      const vehiclesData = await listVehicles();
      if (Array.isArray(vehiclesData)) {
        setVehicles(vehiclesData);
      }
    } catch {
      // Keep existing vehicles list; user can still register a vehicle inline
    }
  }, []);

  useEffect(() => {
    void loadVehicles();
  }, [loadVehicles]);

  useEffect(() => {
    if (!refreshVersion) {
      return;
    }
    void loadOrders();
    void loadVehicles();
  }, [refreshVersion, loadOrders, loadVehicles]);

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
    void listVehicles()
      .then((data) => {
        if (Array.isArray(data)) {
          const hasCreated = data.some((v) => v.id === vehicle.id);
          setVehicles(hasCreated ? data : [vehicle, ...data]);
        }
      })
      .catch(() => {
        // Keep optimistically added vehicle
      });
  }

  function handleInlineClientCreated(client: Client) {
    setClients((prev) =>
      [...prev.filter((c) => c.id !== client.id), client].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR"),
      ),
    );
  }

  const syncEditState = useCallback((detail: ServiceOrderDetail) => {
    const nextForm: OrderFormState = {
      vehicleId: String(detail.order.vehicleId),
      status: detail.order.status,
      description: detail.order.description,
      diagnosis: detail.order.diagnosis ?? "",
      discount: centsToInputValue(detail.order.discountCents),
      dueAt: detail.order.dueAt ? detail.order.dueAt.slice(0, 10) : "",
      footerNotes: detail.order.footerNotes ?? "",
    };
    const nextDraft = itemsToDraftState(detail.items);
    setEditDetail(detail);
    setEditVehicleInlineOpen(false);
    setEditForm(nextForm);
    setEditDraft(nextDraft);
    setEditInitialSnapshot(serializeOrderSnapshot(nextForm, nextDraft));
    setEditError(null);
    setEditFieldErrors({});
    setEditDiscardConfirmOpen(false);
    setEditPrintPromptOpen(false);
    setReopenConfirmMode(null);
  }, []);

  const openCreateModal = useCallback(
    (prefillVehicleId = "") => {
      const nextForm = createEmptyOrderForm(prefillVehicleId);
      const nextDraft = createInitialDraftItemsState();
      setCreateVehicleInlineOpen(false);
      setCreateForm(nextForm);
      setCreateDescriptionEdited(false);
      setCreateDraft(nextDraft);
      setCreateInitialSnapshot(serializeOrderSnapshot(nextForm, nextDraft));
      setCreateError(null);
      setCreateFieldErrors({});
      setCreateDiscardConfirmOpen(false);
      setCreateOpen(true);
      void loadVehicles();
      void loadClientsForModal();
    },
    [loadClientsForModal, loadVehicles],
  );

  const openEditModal = useCallback(
    async (orderId: number) => {
      setPageError(null);
      setEditError(null);
      setLoadingOrderId(orderId);
      setLoadingAction("edit");
      void loadVehicles();
      void loadClientsForModal();
      try {
        const detail = await getServiceOrderDetail(orderId);
        syncEditState(detail);
      } catch (err) {
        setPageError(
          err instanceof AppError ? err.message : "Não foi possível carregar os detalhes da OS.",
        );
      } finally {
        setLoadingOrderId(null);
        setLoadingAction(null);
      }
    },
    [loadClientsForModal, loadVehicles, syncEditState],
  );

  // Consume navigation context arriving from Dashboard or Vehicles
  useEffect(() => {
    if (!initialContext) {
      return;
    }
    if (initialContext.statusFilter !== undefined) {
      setStatusFilter(initialContext.statusFilter);
    }
    if (initialContext.search !== undefined) {
      setSearch(initialContext.search);
      setDebouncedSearch(initialContext.search);
    }
    if (initialContext.openNewOrder) {
      openCreateModal(initialContext.vehicleId ? String(initialContext.vehicleId) : "");
    }
    if (initialContext.openOrderId !== undefined) {
      void openEditModal(initialContext.openOrderId);
    }
    onConsumeContext?.();
  }, [initialContext, onConsumeContext, openCreateModal, openEditModal]);

  // Reset prompts if dirty state clears
  useEffect(() => {
    if (!createIsDirty && createDiscardConfirmOpen) {
      setCreateDiscardConfirmOpen(false);
    }
  }, [createIsDirty, createDiscardConfirmOpen]);

  useEffect(() => {
    if (!editIsDirty) {
      if (editDiscardConfirmOpen) {
        setEditDiscardConfirmOpen(false);
      }
      if (editPrintPromptOpen) {
        setEditPrintPromptOpen(false);
      }
    }
  }, [editIsDirty, editDiscardConfirmOpen, editPrintPromptOpen]);

  // Auto-focus inline prompts when shown
  useEffect(() => {
    if (createDiscardConfirmOpen) {
      createDiscardBannerRef.current?.scrollIntoView?.({ block: "nearest" });
      createContinueBtnRef.current?.focus();
    }
  }, [createDiscardConfirmOpen]);

  useEffect(() => {
    if (editDiscardConfirmOpen) {
      editDiscardBannerRef.current?.scrollIntoView?.({ block: "nearest" });
      editContinueBtnRef.current?.focus();
    }
  }, [editDiscardConfirmOpen]);

  useEffect(() => {
    if (editPrintPromptOpen) {
      editPrintBannerRef.current?.scrollIntoView?.({ block: "nearest" });
      editSaveAndPrintBtnRef.current?.focus();
    }
  }, [editPrintPromptOpen]);

  useEffect(() => {
    if (reopenConfirmMode) {
      editReopenBannerRef.current?.scrollIntoView?.({ block: "nearest" });
      editReopenCancelBtnRef.current?.focus();
    }
  }, [reopenConfirmMode]);

  function clearCreateFieldError(field: string) {
    setCreateFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const { [field]: _removed, ...rest } = prev;
      return rest;
    });
  }

  function clearEditFieldError(field: string) {
    setEditFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const { [field]: _removed, ...rest } = prev;
      return rest;
    });
  }

  function changeCreateDescription(description: string) {
    setCreateDescriptionEdited(true);
    setCreateForm((prev) => ({ ...prev, description }));
    clearCreateFieldError("description");
  }

  function changeEditDescription(description: string) {
    setEditForm((prev) => ({ ...prev, description }));
    clearEditFieldError("description");
  }

  function validateEditOrder() {
    const description = capitalizeEditedFieldWords(
      editForm.description,
      editDetail?.order.description ?? editForm.description,
    );
    return validateOrderForm({ ...editForm, description }, editDraft);
  }

  function closeEditModal() {
    setEditDetail(null);
    setEditVehicleInlineOpen(false);
    setEditDiscardConfirmOpen(false);
    setEditPrintPromptOpen(false);
    setReopenConfirmMode(null);
    setEditFieldErrors({});
    setEditError(null);
  }

  function handleRequestCloseCreate() {
    if (creating) {
      return;
    }
    if (createIsDirty) {
      setCreateDiscardConfirmOpen(true);
      return;
    }
    setCreateOpen(false);
  }

  function handleRequestCloseEdit() {
    if (savingEdit) {
      return;
    }
    if (editIsDirty) {
      setEditPrintPromptOpen(false);
      setReopenConfirmMode(null);
      setEditDiscardConfirmOpen(true);
      return;
    }
    closeEditModal();
  }

  async function handleCreateSubmit(event: FormEvent) {
    event.preventDefault();
    setCreateError(null);
    setCreateFieldErrors({});
    setCreateDiscardConfirmOpen(false);

    const description = createDescriptionEdited
      ? capitalizeFieldWords(createDescription)
      : createDescription;
    const { fieldErrors, parsed } = validateOrderForm({ ...createForm, description }, createDraft);
    if (!parsed) {
      setCreateFieldErrors(fieldErrors);
      focusFirstOrderError(fieldErrors, {
        vehicleWrapperRef: createVehicleWrapperRef,
        descriptionRef: createDescriptionRef,
        itemsWrapperRef: createItemsWrapperRef,
        discountRef: createDiscountRef,
      });
      return;
    }

    setCreating(true);
    try {
      const created = await createServiceOrder({
        vehicleId: parsed.vehicleId,
        description: parsed.description,
        diagnosis: toOptionalTrimmed(createForm.diagnosis),
        discountCents: parsed.discountCents,
        footerNotes: toOptionalTrimmed(createForm.footerNotes),
        dueAt: toOptionalTrimmed(createForm.dueAt),
        items: parsed.items,
      });
      setCreateOpen(false);
      showToast({
        message: `OS #${created.order.id} criada com sucesso.`,
        variant: "success",
      });
      await loadOrders();
    } catch (err) {
      if (err instanceof AppError && err.field && KNOWN_FORM_FIELDS.has(err.field)) {
        const nextErrors = { [err.field]: err.message };
        setCreateFieldErrors(nextErrors);
        focusFirstOrderError(nextErrors, {
          vehicleWrapperRef: createVehicleWrapperRef,
          descriptionRef: createDescriptionRef,
          itemsWrapperRef: createItemsWrapperRef,
          discountRef: createDiscountRef,
        });
      } else {
        setCreateError(err instanceof AppError ? err.message : "Erro ao criar Ordem de Serviço.");
      }
    } finally {
      setCreating(false);
    }
  }

  async function performEditSave(parsed: ParsedOrderPayload, openPrintAfterSave: boolean) {
    if (!editDetail) {
      return;
    }

    const previousStatus = editDetail.order.status;
    setSavingEdit(true);
    setSavingAndPrinting(openPrintAfterSave);
    setEditError(null);
    setReopenConfirmMode(null);

    try {
      const updated = await updateServiceOrder(editDetail.order.id, {
        vehicleId: parsed.vehicleId,
        status: editForm.status,
        description: parsed.description,
        diagnosis: toOptionalTrimmed(editForm.diagnosis),
        discountCents: parsed.discountCents,
        footerNotes: toOptionalTrimmed(editForm.footerNotes),
        dueAt: toOptionalTrimmed(editForm.dueAt),
        items: parsed.items,
      });
      syncEditState(updated);
      if (previousStatus !== "completed" && updated.order.status === "completed") {
        celebrateCompletion();
      }
      showToast({
        message: `OS #${updated.order.id} atualizada com sucesso.`,
        variant: "success",
      });
      await loadOrders();
      if (openPrintAfterSave) {
        onPrintOrder(updated);
      }
    } catch (err) {
      setEditPrintPromptOpen(false);
      if (err instanceof AppError && err.field && KNOWN_FORM_FIELDS.has(err.field)) {
        const nextErrors = { [err.field]: err.message };
        setEditFieldErrors(nextErrors);
        focusFirstOrderError(nextErrors, {
          vehicleWrapperRef: editVehicleWrapperRef,
          descriptionRef: editDescriptionRef,
          itemsWrapperRef: editItemsWrapperRef,
          discountRef: editDiscountRef,
        });
      } else {
        setEditError(err instanceof AppError ? err.message : "Erro ao atualizar Ordem de Serviço.");
      }
    } finally {
      setSavingEdit(false);
      setSavingAndPrinting(false);
    }
  }

  async function handleSaveEdit(event: FormEvent) {
    event.preventDefault();
    if (!editDetail) {
      return;
    }
    setEditError(null);
    setEditFieldErrors({});
    setEditDiscardConfirmOpen(false);
    setEditPrintPromptOpen(false);

    const { fieldErrors, parsed } = validateEditOrder();
    if (!parsed) {
      setReopenConfirmMode(null);
      setEditFieldErrors(fieldErrors);
      focusFirstOrderError(fieldErrors, {
        vehicleWrapperRef: editVehicleWrapperRef,
        descriptionRef: editDescriptionRef,
        itemsWrapperRef: editItemsWrapperRef,
        discountRef: editDiscountRef,
      });
      return;
    }

    if (editDetail.order.status === "completed" && editForm.status !== "completed") {
      setReopenConfirmMode("save");
      return;
    }

    await performEditSave(parsed, false);
  }

  function handleRequestPrintFromEdit() {
    if (!editDetail) {
      return;
    }
    if (editIsDirty) {
      setEditDiscardConfirmOpen(false);
      setReopenConfirmMode(null);
      setEditPrintPromptOpen(true);
      return;
    }
    onPrintOrder(editDetail);
  }

  async function handleSaveAndPrintFromEdit() {
    if (!editDetail) {
      return;
    }
    setEditError(null);
    setEditFieldErrors({});

    const { fieldErrors, parsed } = validateEditOrder();
    if (!parsed) {
      setEditPrintPromptOpen(false);
      setReopenConfirmMode(null);
      setEditFieldErrors(fieldErrors);
      focusFirstOrderError(fieldErrors, {
        vehicleWrapperRef: editVehicleWrapperRef,
        descriptionRef: editDescriptionRef,
        itemsWrapperRef: editItemsWrapperRef,
        discountRef: editDiscountRef,
      });
      return;
    }

    if (editDetail.order.status === "completed" && editForm.status !== "completed") {
      setEditPrintPromptOpen(false);
      setReopenConfirmMode("print");
      return;
    }

    await performEditSave(parsed, true);
  }

  async function handleConfirmReopenEdit() {
    if (!editDetail || !reopenConfirmMode) {
      return;
    }
    const mode = reopenConfirmMode;
    setEditError(null);
    setEditFieldErrors({});
    const { fieldErrors, parsed } = validateEditOrder();
    if (!parsed) {
      setReopenConfirmMode(null);
      setEditFieldErrors(fieldErrors);
      focusFirstOrderError(fieldErrors, {
        vehicleWrapperRef: editVehicleWrapperRef,
        descriptionRef: editDescriptionRef,
        itemsWrapperRef: editItemsWrapperRef,
        discountRef: editDiscountRef,
      });
      return;
    }
    await performEditSave(parsed, mode === "print");
  }

  async function handleOpenPrint(orderId: number) {
    setPageError(null);
    setLoadingOrderId(orderId);
    setLoadingAction("print");
    try {
      const detail = await getServiceOrderDetail(orderId);
      onPrintOrder(detail);
    } catch (err) {
      setPageError(
        err instanceof AppError ? err.message : "Não foi possível carregar a OS para impressão.",
      );
    } finally {
      setLoadingOrderId(null);
      setLoadingAction(null);
    }
  }

  async function performQuickStatusChange(
    order: ServiceOrderListItem,
    nextStatus: ServiceOrderStatus,
  ) {
    setPageError(null);
    setQuickStatusSavingId(order.id);
    try {
      await updateServiceOrderStatus(order.id, nextStatus);
      if (order.status !== "completed" && nextStatus === "completed") {
        celebrateCompletion();
      }
      setStatusConfirmTarget(null);
      showToast({
        message: `Status da OS #${order.id} alterado para ${STATUS_LABELS[nextStatus]}.`,
        variant: "success",
      });
      await loadOrders();
    } catch (err) {
      const message =
        err instanceof AppError ? err.message : "Não foi possível atualizar o status da OS.";
      setPageError(message);
      showToast({ message, variant: "error" });
    } finally {
      setQuickStatusSavingId(null);
    }
  }

  function handleQuickStatusSelect(order: ServiceOrderListItem, nextStatus: ServiceOrderStatus) {
    if (nextStatus === order.status) {
      return;
    }
    const needsConfirmation =
      nextStatus === "completed" || nextStatus === "canceled" || order.status === "completed";
    if (needsConfirmation) {
      setStatusConfirmTarget({ order, nextStatus });
      return;
    }
    void performQuickStatusChange(order, nextStatus);
  }

  async function handleConfirmArchive() {
    if (!archiveTarget) {
      return;
    }
    const targetId = archiveTarget.id;
    setArchiving(true);
    setArchiveError(null);
    try {
      await archiveServiceOrder(targetId);
      setArchiveTarget(null);
      showToast({
        message: `OS #${targetId} arquivada.`,
        variant: "info",
      });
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
    const targetId = unarchiveTarget.id;
    setUnarchiving(true);
    setUnarchiveError(null);
    try {
      await unarchiveServiceOrder(targetId);
      setUnarchiveTarget(null);
      showToast({
        message: `OS #${targetId} restaurada com sucesso.`,
        variant: "success",
      });
      await loadOrders();
    } catch (err) {
      setUnarchiveError(
        err instanceof AppError ? err.message : "Não foi possível desarquivar a Ordem de Serviço.",
      );
    } finally {
      setUnarchiving(false);
    }
  }

  function clearAllFilters() {
    setSearch("");
    setDebouncedSearch("");
    setStatusFilter("");
    setShowArchived(false);
  }

  const createTotalsPreview = computeDraftTotals(createDraft, createForm.discount);
  const editTotalsPreview = computeDraftTotals(editDraft, editForm.discount);
  const hasActiveFilters = search.trim().length > 0 || statusFilter !== "" || showArchived;
  const resultsCountLabel = orders.length === 1 ? "1 ordem" : `${orders.length} ordens`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Ordens de Serviço</h1>
          <p className="text-sm text-slate-500">
            Controle de serviços, peças, descontos e impressão de OS.
          </p>
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={() => openCreateModal()}>
          Nova Ordem de Serviço
        </Button>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              aria-hidden="true"
            />
            <input
              type="search"
              autoComplete="off"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por placa, cliente ou descrição..."
              aria-label="Buscar ordens de serviço"
              className={`w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 [&::-webkit-search-cancel-button]:hidden ${
                search ? "pr-9" : "pr-3"
              }`}
            />
            {search ? (
              <button
                type="button"
                aria-label="Limpar busca"
                title="Limpar busca"
                onClick={() => {
                  setSearch("");
                  setDebouncedSearch("");
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 select-none hover:bg-slate-50">
            <input
              type="checkbox"
              data-cuelume-toggle=""
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
            />
            <span>Mostrar arquivados</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <fieldset
            aria-label="Filtrar por status"
            className="m-0 flex flex-wrap items-center gap-1.5 border-0 p-0"
          >
            {STATUS_FILTER_PILLS.map((pill) => {
              const isSelected = statusFilter === pill.value;
              return (
                <button
                  key={pill.label}
                  type="button"
                  aria-pressed={isSelected}
                  data-cuelume-select=""
                  onClick={() => setStatusFilter(pill.value)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer ${
                    isSelected
                      ? "border-blue-600 bg-blue-600 text-[#fff]"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </fieldset>

          <span className="text-xs font-medium tabular-nums text-slate-600">
            {loading && orders.length === 0 ? "Carregando..." : resultsCountLabel}
          </span>
        </div>
      </div>

      {pageError && orders.length > 0 ? (
        <div
          className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          role="alert"
        >
          {pageError}
        </div>
      ) : null}

      <div
        aria-busy={loading || undefined}
        className={`overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs transition-opacity ${
          loading && orders.length > 0 ? "opacity-60" : ""
        }`}
      >
        {loading && orders.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">
            Carregando ordens de serviço...
          </div>
        ) : pageError && orders.length === 0 ? (
          <div role="alert" className="space-y-3 p-8 text-center">
            <p className="text-sm font-medium text-red-700">{pageError}</p>
            <div>
              <Button variant="secondary" size="sm" onClick={() => void loadOrders()}>
                Tentar novamente
              </Button>
            </div>
          </div>
        ) : orders.length === 0 ? (
          <div className="space-y-3 p-8 text-center">
            <p className="text-sm text-slate-600">
              {hasActiveFilters
                ? "Nenhuma ordem de serviço encontrada para os filtros aplicados."
                : "Nenhuma ordem de serviço cadastrada até o momento."}
            </p>
            <div>
              {hasActiveFilters ? (
                <Button variant="secondary" size="sm" onClick={clearAllFilters}>
                  Limpar filtros
                </Button>
              ) : (
                <Button
                  icon={<Plus className="h-4 w-4" />}
                  size="sm"
                  onClick={() => openCreateModal()}
                >
                  Criar primeira Ordem de Serviço
                </Button>
              )}
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Lista de ordens de serviço</caption>
              <thead className="bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    OS
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    Cliente
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    Veículo e Descrição
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    Status
                  </th>
                  <th
                    scope="col"
                    className="border-b border-slate-200 px-4 py-3 text-right font-medium"
                  >
                    Total
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    Prazos
                  </th>
                  <th
                    scope="col"
                    className="border-b border-slate-200 px-4 py-3 text-right font-medium"
                  >
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {orders.map((order) => {
                  const isArchived = order.archivedAt !== null;
                  const overdue = isOrderDueOverdue(order);

                  return (
                    <tr
                      key={order.id}
                      className={
                        isArchived
                          ? "bg-slate-50/80 text-slate-500 hover:bg-slate-100/70"
                          : "hover:bg-slate-50/70"
                      }
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-900">
                        {isArchived ? (
                          <span className="text-slate-500">#{order.id}</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void openEditModal(order.id)}
                            aria-label={`Abrir OS #${order.id}`}
                            className="rounded font-semibold text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
                          >
                            #{order.id}
                          </button>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-800">{order.clientName}</td>
                      <td className="max-w-xs px-4 py-3 text-slate-700">
                        <div>
                          {order.vehicleBrand} {order.vehicleModel}{" "}
                          <span className="font-mono text-xs text-slate-600">
                            ({formatPlate(order.vehiclePlate)})
                          </span>
                        </div>
                        <p
                          className="mt-0.5 truncate text-xs text-slate-600"
                          title={order.description}
                        >
                          {order.description}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col items-start gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <ServiceOrderStatusBadge status={order.status} />
                            {isArchived ? <Badge variant="neutral">Arquivado</Badge> : null}
                          </div>
                          {!isArchived ? (
                            <select
                              data-cuelume-select=""
                              aria-label={`Alterar status da OS #${order.id}`}
                              value={order.status}
                              disabled={quickStatusSavingId === order.id}
                              onChange={(e) =>
                                handleQuickStatusSelect(order, e.target.value as ServiceOrderStatus)
                              }
                              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
                            >
                              {ALL_STATUSES.map((st) => (
                                <option key={st} value={st}>
                                  {STATUS_LABELS[st]}
                                </option>
                              ))}
                            </select>
                          ) : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-slate-900">
                        {formatCurrencyCents(order.totalCents)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <div className="whitespace-nowrap">{formatDateTime(order.updatedAt)}</div>
                        {order.dueAt ? (
                          <div
                            className={`mt-0.5 whitespace-nowrap ${
                              overdue ? "font-semibold text-red-700" : "text-slate-600"
                            }`}
                          >
                            Previsão: {formatDate(order.dueAt)}
                            {overdue ? " (vencida)" : ""}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          <OrderActionButtons
                            order={order}
                            loadingOrderId={loadingOrderId}
                            loadingAction={loadingAction}
                            onOpenPrint={(id) => void handleOpenPrint(id)}
                            onOpenEdit={(id) => void openEditModal(id)}
                            onRequestArchive={(target) => {
                              setArchiveError(null);
                              setArchiveTarget(target);
                            }}
                            onRequestUnarchive={(target) => {
                              setUnarchiveError(null);
                              setUnarchiveTarget(target);
                            }}
                          />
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
        onClose={handleRequestCloseCreate}
        dismissible={!creating}
        title="Nova Ordem de Serviço"
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={handleRequestCloseCreate} disabled={creating}>
              Cancelar
            </Button>
            <Button type="submit" form="create-os-form" loading={creating}>
              Criar Ordem de Serviço
            </Button>
          </>
        }
      >
        <form id="create-os-form" noValidate onSubmit={handleCreateSubmit} className="space-y-4">
          {createDiscardConfirmOpen ? (
            <UnsavedChangesBanner
              bannerRef={createDiscardBannerRef}
              continueButtonRef={createContinueBtnRef}
              disabled={creating}
              onContinue={() => setCreateDiscardConfirmOpen(false)}
              onDiscard={() => {
                setCreateDiscardConfirmOpen(false);
                setCreateOpen(false);
              }}
            />
          ) : null}

          {createError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {createError}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div
              ref={createVehicleWrapperRef}
              className={createVehicleInlineOpen ? "sm:col-span-3" : "sm:col-span-2"}
            >
              <VehicleComboBox
                id="create-os-vehicle"
                label="Veículo *"
                required
                vehicles={vehicles}
                clients={clients}
                value={createForm.vehicleId}
                onChange={(vehicleId) => {
                  setCreateForm((prev) => ({ ...prev, vehicleId }));
                  clearCreateFieldError("vehicleId");
                }}
                onVehicleCreated={handleInlineVehicleCreated}
                onClientCreated={handleInlineClientCreated}
                onInlineCreateOpenChange={setCreateVehicleInlineOpen}
                error={createFieldErrors.vehicleId}
                disabled={creating}
              />
            </div>

            <div className="sm:col-span-1">
              <Input
                label="Previsão de entrega"
                type="date"
                value={createForm.dueAt}
                disabled={creating}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, dueAt: e.target.value }))}
              />
            </div>
          </div>

          <Input
            ref={createDescriptionRef}
            label="Descrição / Solicitação *"
            value={createDescription}
            disabled={creating}
            spellCheck
            onChange={(e) => changeCreateDescription(e.target.value)}
            onApplyCapitalization={changeCreateDescription}
            placeholder="Ex.: Revisão geral de freios e troca de óleo"
            error={createFieldErrors.description}
            required
          />

          <Input
            label="Diagnóstico inicial"
            value={createForm.diagnosis}
            disabled={creating}
            spellCheck
            onChange={(e) => setCreateForm((prev) => ({ ...prev, diagnosis: e.target.value }))}
            placeholder="Diagnóstico técnico opcional"
          />

          <div ref={createItemsWrapperRef}>
            <ServiceOrderItemsEditor
              value={createDraft}
              onChange={(nextDraft) => {
                setCreateDraft(nextDraft);
                clearCreateFieldError("items");
                if (
                  !createDescriptionEdited &&
                  nextDraft.services.some((service) => service.description.trim())
                ) {
                  clearCreateFieldError("description");
                }
              }}
              active={createOpen}
              disabled={creating}
              shortcutsEnabled={!createVehicleInlineOpen && !createDiscardConfirmOpen && !creating}
              vehicleId={
                Number.isFinite(Number.parseInt(createForm.vehicleId, 10)) &&
                Number.parseInt(createForm.vehicleId, 10) > 0
                  ? Number.parseInt(createForm.vehicleId, 10)
                  : null
              }
              error={createFieldErrors.items}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <CurrencyInput
              ref={createDiscountRef}
              id="create-os-discount"
              label="Desconto geral da OS (R$)"
              value={createForm.discount}
              disabled={creating}
              onValueChange={(discount) => {
                setCreateForm((prev) => ({ ...prev, discount }));
                clearCreateFieldError("discountCents");
              }}
              error={createFieldErrors.discountCents}
            />

            <OrderFinancialSummary totals={createTotalsPreview} />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="create-os-footer" className="text-sm font-medium text-slate-700">
              Observações de rodapé (exibidas na impressão)
            </label>
            <textarea
              id="create-os-footer"
              rows={2}
              autoComplete="off"
              spellCheck
              value={createForm.footerNotes}
              disabled={creating}
              onChange={(e) => setCreateForm((prev) => ({ ...prev, footerNotes: e.target.value }))}
              placeholder="Garantia de 90 dias para mão de obra..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
            />
          </div>
        </form>
      </Modal>

      {/* Edit / Detail Service Order Modal */}
      <Modal
        open={editDetail !== null}
        onClose={handleRequestCloseEdit}
        dismissible={!savingEdit}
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
                disabled={savingEdit}
                onClick={handleRequestPrintFromEdit}
              >
                Imprimir / PDF
              </Button>
            ) : null}
            <Button variant="secondary" onClick={handleRequestCloseEdit} disabled={savingEdit}>
              Fechar
            </Button>
            <Button
              type="submit"
              form="edit-os-form"
              loading={savingEdit && !savingAndPrinting}
              disabled={savingEdit}
            >
              Salvar alterações
            </Button>
          </>
        }
      >
        {editDetail ? (
          <div className="space-y-4">
            {editDiscardConfirmOpen ? (
              <UnsavedChangesBanner
                bannerRef={editDiscardBannerRef}
                continueButtonRef={editContinueBtnRef}
                disabled={savingEdit}
                onContinue={() => setEditDiscardConfirmOpen(false)}
                onDiscard={closeEditModal}
              />
            ) : null}

            {editPrintPromptOpen ? (
              <div
                ref={editPrintBannerRef}
                role="alert"
                className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-300 bg-blue-50 px-3.5 py-2.5 text-xs text-blue-950 shadow-xs"
              >
                <div className="flex items-center gap-2 font-medium">
                  <Info className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
                  <span>Existem alterações não salvas nesta OS. Como deseja imprimir?</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    ref={editSaveAndPrintBtnRef}
                    variant="primary"
                    size="sm"
                    loading={savingAndPrinting}
                    disabled={savingEdit}
                    onClick={() => void handleSaveAndPrintFromEdit()}
                  >
                    Salvar e Imprimir
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={savingEdit}
                    onClick={() => {
                      setEditPrintPromptOpen(false);
                      onPrintOrder(editDetail);
                    }}
                  >
                    Imprimir última versão salva
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={savingEdit}
                    onClick={() => setEditPrintPromptOpen(false)}
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            ) : null}

            {reopenConfirmMode ? (
              <div
                ref={editReopenBannerRef}
                role="alert"
                className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 shadow-xs"
              >
                <div className="flex items-center gap-2 font-medium">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                  <span>
                    Esta OS está concluída. Confirma alterar o status para &ldquo;
                    {STATUS_LABELS[editForm.status]}&rdquo;?
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    ref={editReopenCancelBtnRef}
                    variant="secondary"
                    size="sm"
                    disabled={savingEdit}
                    onClick={() => setReopenConfirmMode(null)}
                  >
                    Cancelar
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={savingEdit}
                    onClick={() => void handleConfirmReopenEdit()}
                  >
                    Confirmar alteração
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <span>
                <strong className="font-medium text-slate-700">Aberta em:</strong>{" "}
                {formatDateTime(editDetail.order.openedAt)}
              </span>
              <span>
                <strong className="font-medium text-slate-700">Atualizada em:</strong>{" "}
                {formatDateTime(editDetail.order.updatedAt)}
              </span>
              {editDetail.order.completedAt ? (
                <span>
                  <strong className="font-medium text-slate-700">Concluída em:</strong>{" "}
                  {formatDateTime(editDetail.order.completedAt)}
                </span>
              ) : null}
            </div>

            {editDetail.order.status === "completed" || editDetail.order.status === "canceled" ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
              >
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>
                  {editDetail.order.status === "completed"
                    ? "Esta OS já está concluída. Alterar para um status ativo reabrirá a ordem; ajustes em itens ou valores atualizam o registro histórico."
                    : "Esta OS está cancelada. Salvar alterações atualizará ou reabrirá o registro histórico conforme o status selecionado."}
                </span>
              </div>
            ) : null}

            {editError ? (
              <div
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                role="alert"
              >
                {editError}
              </div>
            ) : null}

            <form id="edit-os-form" noValidate onSubmit={handleSaveEdit} className="space-y-4">
              <div ref={editVehicleWrapperRef}>
                <VehicleComboBox
                  id="edit-os-vehicle"
                  label="Veículo *"
                  required
                  vehicles={vehicles}
                  clients={clients}
                  value={editForm.vehicleId}
                  onChange={(vehicleId) => {
                    setEditForm((prev) => ({ ...prev, vehicleId }));
                    clearEditFieldError("vehicleId");
                  }}
                  onVehicleCreated={handleInlineVehicleCreated}
                  onClientCreated={handleInlineClientCreated}
                  onInlineCreateOpenChange={setEditVehicleInlineOpen}
                  error={editFieldErrors.vehicleId}
                  disabled={savingEdit}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <label htmlFor="edit-os-status" className="text-sm font-medium text-slate-700">
                    Status *
                  </label>
                  <select
                    data-cuelume-select=""
                    id="edit-os-status"
                    value={editForm.status}
                    disabled={savingEdit}
                    onChange={(e) => {
                      setEditForm((prev) => ({
                        ...prev,
                        status: e.target.value as ServiceOrderStatus,
                      }));
                      setReopenConfirmMode(null);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    {ALL_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>

                <Input
                  label="Previsão de entrega"
                  type="date"
                  value={editForm.dueAt}
                  disabled={savingEdit}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, dueAt: e.target.value }))}
                />
              </div>

              <Input
                ref={editDescriptionRef}
                label="Descrição / Solicitação *"
                value={editForm.description}
                disabled={savingEdit}
                spellCheck
                onChange={(e) => changeEditDescription(e.target.value)}
                onApplyCapitalization={changeEditDescription}
                error={editFieldErrors.description}
                required
              />

              <Input
                label="Diagnóstico inicial"
                value={editForm.diagnosis}
                disabled={savingEdit}
                spellCheck
                onChange={(e) => setEditForm((prev) => ({ ...prev, diagnosis: e.target.value }))}
                placeholder="Diagnóstico técnico opcional"
              />

              <div ref={editItemsWrapperRef}>
                <ServiceOrderItemsEditor
                  value={editDraft}
                  onChange={(nextDraft) => {
                    setEditDraft(nextDraft);
                    clearEditFieldError("items");
                  }}
                  active={editDetail !== null}
                  disabled={savingEdit}
                  shortcutsEnabled={
                    !editVehicleInlineOpen &&
                    !editDiscardConfirmOpen &&
                    !editPrintPromptOpen &&
                    !reopenConfirmMode &&
                    !savingEdit
                  }
                  vehicleId={
                    Number.isFinite(Number.parseInt(editForm.vehicleId, 10)) &&
                    Number.parseInt(editForm.vehicleId, 10) > 0
                      ? Number.parseInt(editForm.vehicleId, 10)
                      : null
                  }
                  excludeOrderId={editDetail.order.id}
                  error={editFieldErrors.items}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <CurrencyInput
                  ref={editDiscountRef}
                  id="edit-os-discount"
                  label="Desconto geral da OS (R$)"
                  value={editForm.discount}
                  disabled={savingEdit}
                  onValueChange={(discount) => {
                    setEditForm((prev) => ({ ...prev, discount }));
                    clearEditFieldError("discountCents");
                  }}
                  error={editFieldErrors.discountCents}
                />

                <OrderFinancialSummary totals={editTotalsPreview} />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="edit-os-footer" className="text-sm font-medium text-slate-700">
                  Observações de rodapé (exibidas na impressão)
                </label>
                <textarea
                  id="edit-os-footer"
                  rows={2}
                  autoComplete="off"
                  spellCheck
                  value={editForm.footerNotes}
                  disabled={savingEdit}
                  onChange={(e) =>
                    setEditForm((prev) => ({ ...prev, footerNotes: e.target.value }))
                  }
                  placeholder="Garantia de 90 dias para mão de obra..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            </form>
          </div>
        ) : null}
      </Modal>

      {/* Quick Status Change Confirmation Modal */}
      <Modal
        open={statusConfirmTarget !== null}
        onClose={() => setStatusConfirmTarget(null)}
        dismissible={quickStatusSavingId === null}
        title="Confirmar alteração de status"
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setStatusConfirmTarget(null)}
              disabled={quickStatusSavingId !== null}
            >
              Cancelar
            </Button>
            <Button
              variant={statusConfirmTarget?.nextStatus === "canceled" ? "danger" : "primary"}
              loading={quickStatusSavingId !== null}
              onClick={() => {
                if (statusConfirmTarget) {
                  void performQuickStatusChange(
                    statusConfirmTarget.order,
                    statusConfirmTarget.nextStatus,
                  );
                }
              }}
            >
              Confirmar alteração
            </Button>
          </>
        }
      >
        {statusConfirmTarget ? (
          <div className="space-y-3 text-sm text-slate-700">
            <p>
              {statusConfirmTarget.order.status === "completed"
                ? `A OS #${statusConfirmTarget.order.id} já está concluída. Deseja alterar o status para "${STATUS_LABELS[statusConfirmTarget.nextStatus]}"?`
                : statusConfirmTarget.nextStatus === "completed"
                  ? `Deseja concluir a OS #${statusConfirmTarget.order.id}?`
                  : `Deseja cancelar a OS #${statusConfirmTarget.order.id}?`}
            </p>
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
              <p className="font-medium text-slate-800">
                {statusConfirmTarget.order.clientName} — {statusConfirmTarget.order.vehicleBrand}{" "}
                {statusConfirmTarget.order.vehicleModel} (
                {formatPlate(statusConfirmTarget.order.vehiclePlate)})
              </p>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* Archive confirmation */}
      <Modal
        open={archiveTarget !== null}
        onClose={() => setArchiveTarget(null)}
        dismissible={!archiving}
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
        {archiveTarget ? (
          <div className="space-y-3 text-sm text-slate-700">
            <p>
              Deseja arquivar a <strong>OS #{archiveTarget.id}</strong> ({archiveTarget.clientName}
              )?
            </p>
            <div className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>Veículo:</strong> {archiveTarget.vehicleBrand}{" "}
                  {archiveTarget.vehicleModel}
                </span>
                <span className="font-mono font-semibold text-slate-800">
                  {formatPlate(archiveTarget.vehiclePlate)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <strong>Status:</strong>
                  <ServiceOrderStatusBadge status={archiveTarget.status} />
                </span>
                <span className="font-semibold tabular-nums text-slate-900">
                  Total: {formatCurrencyCents(archiveTarget.totalCents)}
                </span>
              </div>
            </div>
            {archiveError ? (
              <div
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                role="alert"
              >
                {archiveError}
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>

      {/* Unarchive confirmation */}
      <Modal
        open={unarchiveTarget !== null}
        onClose={() => setUnarchiveTarget(null)}
        dismissible={!unarchiving}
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
