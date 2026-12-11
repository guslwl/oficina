import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  Car,
  FileText,
  Pencil,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  archiveClient,
  createClient,
  listClients,
  unarchiveClient,
  updateClient,
} from "../api/clients";
import { listVehicles } from "../api/vehicles";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import { useToast } from "../components/ui/Toast";
import type { Client, ClientInput } from "../types/client";
import { AppError } from "../types/error";
import type { NavigateHandler, ScreenNavigationContext } from "../types/navigation";
import type { VehicleWithClient } from "../types/vehicle";
import { capitalizeEditedFieldWords } from "../utils/capitalizeFieldWords";
import {
  formatCpfCnpj,
  formatInteger,
  formatPhone,
  formatPlate,
  isValidCpfCnpj,
  isValidEmail,
  isValidPhone,
  toOptionalTrimmed,
} from "../utils/format";

export interface ClientsPageProps {
  onNavigate?: NavigateHandler;
  initialContext?: ScreenNavigationContext | null;
  onConsumeContext?: () => void;
  refreshVersion?: number;
}

interface ClientFormState {
  name: string;
  phone: string;
  document: string;
  email: string;
  notes: string;
}

const EMPTY_FORM: ClientFormState = {
  name: "",
  phone: "",
  document: "",
  email: "",
  notes: "",
};

const SEARCH_DEBOUNCE_MS = 200;

function validateClientForm(form: ClientFormState): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!form.name.trim()) {
    errors.name = "Nome do cliente é obrigatório.";
  }

  if (form.phone.trim() && !isValidPhone(form.phone)) {
    errors.phone = "Telefone inválido. Informe DDD + número (10 ou 11 dígitos).";
  }

  if (form.document.trim() && !isValidCpfCnpj(form.document)) {
    errors.document = "CPF/CNPJ inválido. Verifique os dígitos informados.";
  }

  if (form.email.trim() && !isValidEmail(form.email)) {
    errors.email = "E-mail inválido.";
  }

  return errors;
}

function ClientNotesIndicator({ notes }: { notes: string | null }) {
  const trimmed = notes?.trim();
  if (!trimmed) {
    return null;
  }

  return (
    <span
      title={`Possui observações: ${trimmed}`}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600"
    >
      <FileText className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">Possui observações</span>
    </span>
  );
}

interface ClientActionButtonsProps {
  client: Client;
  isArchived: boolean;
  onNavigate?: NavigateHandler;
  onEdit: (client: Client) => void;
  onArchive: (client: Client) => void;
  onUnarchive: (client: Client) => void;
}

function ClientActionButtons({
  client,
  isArchived,
  onNavigate,
  onEdit,
  onArchive,
  onUnarchive,
}: ClientActionButtonsProps) {
  if (isArchived) {
    return (
      <Button
        data-cuelume-tap="open"
        variant="ghost"
        size="sm"
        icon={<ArchiveRestore className="h-3.5 w-3.5" />}
        title="Desarquivar"
        aria-label={`Desarquivar cliente ${client.name}`}
        onClick={() => onUnarchive(client)}
        className="text-emerald-700 hover:bg-emerald-50"
      />
    );
  }

  return (
    <>
      {onNavigate ? (
        <Button
          data-cuelume-tap="navigate"
          variant="ghost"
          size="sm"
          icon={<Car className="h-3.5 w-3.5" />}
          title={`Ver veículos de ${client.name}`}
          aria-label={`Ver veículos de ${client.name}`}
          onClick={() => onNavigate("vehicles", { clientId: client.id })}
        />
      ) : null}
      <Button
        data-cuelume-tap="open"
        variant="ghost"
        size="sm"
        icon={<Pencil className="h-3.5 w-3.5" />}
        title="Editar"
        aria-label={`Editar cliente ${client.name}`}
        onClick={() => onEdit(client)}
      />
      <Button
        data-cuelume-tap="open"
        variant="ghost"
        size="sm"
        icon={<Archive className="h-3.5 w-3.5" />}
        title="Arquivar"
        aria-label={`Arquivar cliente ${client.name}`}
        onClick={() => onArchive(client)}
        className="text-slate-600 hover:bg-red-50 hover:text-red-700"
      />
    </>
  );
}

export function ClientsPage({
  onNavigate,
  initialContext = null,
  onConsumeContext,
  refreshVersion,
}: ClientsPageProps = {}) {
  const { showToast } = useToast();

  const [clients, setClients] = useState<Client[]>([]);
  const [search, setSearch] = useState(() => initialContext?.search ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(() => initialContext?.search ?? "");
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [initialForm, setInitialForm] = useState<ClientFormState>(EMPTY_FORM);
  const [form, setForm] = useState<ClientFormState>(EMPTY_FORM);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [archiveTarget, setArchiveTarget] = useState<Client | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [archiveConflict, setArchiveConflict] = useState(false);
  const [archiveLinkedVehicles, setArchiveLinkedVehicles] = useState<VehicleWithClient[]>([]);
  const [loadingArchiveVehicles, setLoadingArchiveVehicles] = useState(false);

  const [unarchiveTarget, setUnarchiveTarget] = useState<Client | null>(null);
  const [unarchiving, setUnarchiving] = useState(false);
  const [unarchiveError, setUnarchiveError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const archiveTargetIdRef = useRef<number | null>(null);
  const onConsumeContextRef = useRef(onConsumeContext);
  onConsumeContextRef.current = onConsumeContext;

  const searchRef = useRef(debouncedSearch);
  searchRef.current = debouncedSearch;
  const showArchivedRef = useRef(showArchived);
  showArchivedRef.current = showArchived;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!initialContext) {
      return;
    }
    if (typeof initialContext.search === "string") {
      setSearch(initialContext.search);
      setDebouncedSearch(initialContext.search);
    }
    onConsumeContextRef.current?.();
  }, [initialContext]);

  useEffect(() => {
    if (search === "") {
      setDebouncedSearch("");
      return;
    }
    if (search === debouncedSearch) {
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [search, debouncedSearch]);

  const loadClients = useCallback(async (searchTerm: string, includeArchived: boolean) => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setPageError(null);
    try {
      const data = await listClients(searchTerm, includeArchived);
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return;
      }
      setClients(data);
    } catch (err) {
      if (!mountedRef.current || requestId !== requestIdRef.current) {
        return;
      }
      setPageError(
        err instanceof AppError ? err.message : "Não foi possível carregar os clientes.",
      );
    } finally {
      if (mountedRef.current && requestId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadClients(debouncedSearch, showArchived);
  }, [loadClients, debouncedSearch, showArchived]);

  useEffect(() => {
    if (!refreshVersion) {
      return;
    }
    void loadClients(debouncedSearch, showArchived);
  }, [refreshVersion, loadClients, debouncedSearch, showArchived]);

  const isDirty =
    form.name !== initialForm.name ||
    form.phone !== initialForm.phone ||
    form.document !== initialForm.document ||
    form.email !== initialForm.email ||
    form.notes !== initialForm.notes;

  function openCreateModal() {
    setEditingClient(null);
    setInitialForm(EMPTY_FORM);
    setForm(EMPTY_FORM);
    setDiscardConfirmOpen(false);
    setFormError(null);
    setFieldErrors({});
    setFormOpen(true);
  }

  function openEditModal(client: Client) {
    const initial: ClientFormState = {
      name: client.name,
      phone: formatPhone(client.phone),
      document: formatCpfCnpj(client.document),
      email: client.email ?? "",
      notes: client.notes ?? "",
    };
    setEditingClient(client);
    setInitialForm(initial);
    setForm(initial);
    setDiscardConfirmOpen(false);
    setFormError(null);
    setFieldErrors({});
    setFormOpen(true);
  }

  function closeFormModalImmediately() {
    setDiscardConfirmOpen(false);
    setFormOpen(false);
  }

  function requestCloseFormModal() {
    if (saving || archiving) {
      return;
    }
    if (isDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    closeFormModalImmediately();
  }

  function updateFormField(field: keyof ClientFormState, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
    setFieldErrors((prev) => {
      if (!prev[field]) {
        return prev;
      }
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }

  function openArchiveModal(client: Client) {
    archiveTargetIdRef.current = client.id;
    setArchiveError(null);
    setArchiveConflict(false);
    setArchiveLinkedVehicles([]);
    setLoadingArchiveVehicles(false);
    setArchiveTarget(client);
  }

  function closeArchiveModal() {
    if (archiving) {
      return;
    }
    archiveTargetIdRef.current = null;
    setArchiveTarget(null);
    setArchiveError(null);
    setArchiveConflict(false);
    setArchiveLinkedVehicles([]);
    setLoadingArchiveVehicles(false);
  }

  function openUnarchiveModal(client: Client) {
    setUnarchiveError(null);
    setUnarchiveTarget(client);
  }

  function clearFilters() {
    setSearch("");
    setDebouncedSearch("");
    setShowArchived(false);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (saving) {
      return;
    }

    setDiscardConfirmOpen(false);
    setFormError(null);
    setFieldErrors({});

    const validationErrors = validateClientForm(form);
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      return;
    }

    const input: ClientInput = {
      name: capitalizeEditedFieldWords(form.name, initialForm.name).trim(),
      phone: formatPhone(form.phone),
      document: toOptionalTrimmed(formatCpfCnpj(form.document)),
      email: toOptionalTrimmed(form.email),
      notes: toOptionalTrimmed(form.notes),
    };

    setSaving(true);
    try {
      if (editingClient) {
        const updated = await updateClient(editingClient.id, input);
        closeFormModalImmediately();
        await loadClients(debouncedSearch, showArchived);
        showToast({
          message: `Cliente "${updated.name}" atualizado com sucesso.`,
          variant: "success",
        });
      } else {
        const created = await createClient(input);
        closeFormModalImmediately();
        await loadClients(debouncedSearch, showArchived);
        showToast({
          message: `Cliente "${created.name}" cadastrado com sucesso.`,
          variant: "success",
        });
      }
    } catch (err) {
      if (err instanceof AppError) {
        if (err.field) {
          setFieldErrors({ [err.field]: err.message });
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError("Erro ao salvar cliente.");
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmArchive() {
    if (!archiveTarget || archiving) {
      return;
    }
    const target = archiveTarget;
    setArchiving(true);
    setArchiveError(null);
    setArchiveConflict(false);
    setArchiveLinkedVehicles([]);
    try {
      await archiveClient(target.id);
      archiveTargetIdRef.current = null;
      setArchiveTarget(null);
      setArchiveLinkedVehicles([]);
      await loadClients(debouncedSearch, showArchived);
      showToast({
        message: `Cliente "${target.name}" arquivado.`,
        variant: "info",
        actionLabel: "Desfazer",
        onAction: () => {
          void (async () => {
            try {
              const restored = await unarchiveClient(target.id);
              if (mountedRef.current) {
                await loadClients(searchRef.current, showArchivedRef.current);
              }
              showToast({
                message: `Cliente "${restored.name}" restaurado.`,
                variant: "success",
              });
            } catch (err) {
              showToast({
                message:
                  err instanceof AppError ? err.message : "Não foi possível restaurar o cliente.",
                variant: "error",
              });
            }
          })();
        },
      });
    } catch (err) {
      const isConflict = err instanceof AppError && err.code === "CONFLICT";
      setArchiveConflict(isConflict);
      setArchiveError(
        err instanceof AppError ? err.message : "Não foi possível arquivar o cliente.",
      );

      if (isConflict) {
        setLoadingArchiveVehicles(true);
        try {
          const linked = await listVehicles({ clientId: target.id });
          if (mountedRef.current && archiveTargetIdRef.current === target.id) {
            setArchiveLinkedVehicles(linked);
          }
        } catch {
          // Keep conflict error feedback even if linked vehicles cannot be loaded
        } finally {
          if (mountedRef.current && archiveTargetIdRef.current === target.id) {
            setLoadingArchiveVehicles(false);
          }
        }
      }
    } finally {
      setArchiving(false);
    }
  }

  async function handleConfirmUnarchive() {
    if (!unarchiveTarget || unarchiving) {
      return;
    }
    const target = unarchiveTarget;
    setUnarchiving(true);
    setUnarchiveError(null);
    try {
      const restored = await unarchiveClient(target.id);
      setUnarchiveTarget(null);
      await loadClients(debouncedSearch, showArchived);
      showToast({
        message: `Cliente "${restored.name}" restaurado com sucesso.`,
        variant: "success",
      });
    } catch (err) {
      setUnarchiveError(
        err instanceof AppError ? err.message : "Não foi possível desarquivar o cliente.",
      );
    } finally {
      setUnarchiving(false);
    }
  }

  const hasActiveFilters = search.trim() !== "" || showArchived;
  const isUpdatingExistingList = loading && clients.length > 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Clientes</h1>
          <p className="text-sm text-slate-600">Cadastro e gerenciamento de clientes ativos.</p>
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={openCreateModal}>
          Novo Cliente
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            autoComplete="off"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, telefone, CPF/CNPJ ou e-mail..."
            aria-label="Buscar clientes"
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 [&::-webkit-search-cancel-button]:hidden"
          />
          {search ? (
            <button
              type="button"
              aria-label="Limpar busca"
              onClick={() => {
                setSearch("");
                setDebouncedSearch("");
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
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

        {!pageError && !(loading && clients.length === 0) ? (
          <span className="text-xs font-medium text-slate-600 sm:ml-auto tabular-nums">
            {`${formatInteger(clients.length)} cliente(s)`}
          </span>
        ) : null}
      </div>

      {pageError && clients.length > 0 ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          role="alert"
        >
          <span>{pageError}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadClients(debouncedSearch, showArchived)}
            loading={loading}
          >
            Tentar novamente
          </Button>
        </div>
      ) : null}

      <div
        aria-busy={isUpdatingExistingList ? "true" : undefined}
        className={`overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs ${
          isUpdatingExistingList ? "opacity-60 transition-opacity" : "transition-opacity"
        }`}
      >
        {loading && clients.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-600">Carregando clientes...</div>
        ) : clients.length === 0 ? (
          pageError ? (
            <div className="flex flex-col items-center px-6 py-10 text-center" role="alert">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
                <AlertTriangle className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-medium text-slate-900">{pageError}</p>
              <p className="mt-1 max-w-md text-sm text-slate-600">
                Verifique sua conexão com a base local e tente carregar a lista novamente.
              </p>
              <div className="mt-4">
                <Button
                  variant="secondary"
                  size="md"
                  onClick={() => void loadClients(debouncedSearch, showArchived)}
                  loading={loading}
                >
                  Tentar novamente
                </Button>
              </div>
            </div>
          ) : hasActiveFilters ? (
            <div className="flex flex-col items-center px-6 py-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-600">
                <Search className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-medium text-slate-900">
                Nenhum cliente encontrado para os filtros aplicados.
              </p>
              <p className="mt-1 max-w-md text-sm text-slate-600">
                Ajuste o termo de busca ou limpe os filtros para visualizar todos os clientes
                ativos.
              </p>
              <div className="mt-4">
                <Button variant="secondary" size="md" onClick={clearFilters}>
                  Limpar filtros
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center px-6 py-10 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                <Users className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-medium text-slate-900">
                Nenhum cliente cadastrado ainda.
              </p>
              <p className="mt-1 max-w-md text-sm text-slate-600">
                Cadastre o primeiro cliente para vincular veículos e registrar ordens de serviço.
              </p>
              <div className="mt-4">
                <Button
                  variant="primary"
                  size="md"
                  icon={<Plus className="h-4 w-4" />}
                  onClick={openCreateModal}
                >
                  Cadastrar primeiro cliente
                </Button>
              </div>
            </div>
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <caption className="sr-only">Lista de clientes</caption>
              <thead className="bg-slate-50 text-xs uppercase text-slate-600">
                <tr>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    Nome
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    Telefone
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    CPF/CNPJ
                  </th>
                  <th scope="col" className="border-b border-slate-200 px-4 py-3 font-medium">
                    E-mail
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
                {clients.map((client) => {
                  const isArchived = client.archivedAt !== null;
                  const formattedPhone = formatPhone(client.phone);
                  const formattedDocument = formatCpfCnpj(client.document);

                  return (
                    <tr
                      key={client.id}
                      className={
                        isArchived
                          ? "bg-slate-50/80 text-slate-500 hover:bg-slate-100/70"
                          : "hover:bg-slate-50/70"
                      }
                    >
                      <td className="px-4 py-3 font-medium text-slate-900">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            title={client.name}
                            className={`max-w-[220px] truncate ${
                              isArchived ? "text-slate-500" : ""
                            }`.trim()}
                          >
                            {client.name}
                          </span>
                          <ClientNotesIndicator notes={client.notes} />
                          {isArchived ? <Badge variant="neutral">Arquivado</Badge> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums text-slate-600">
                        {formattedPhone || "—"}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums text-slate-600">
                        {formattedDocument || "—"}
                      </td>
                      <td className="px-4 py-3 text-slate-600">
                        <div title={client.email ?? undefined} className="max-w-[220px] truncate">
                          {client.email || "—"}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <ClientActionButtons
                            client={client}
                            isArchived={isArchived}
                            onNavigate={onNavigate}
                            onEdit={openEditModal}
                            onArchive={openArchiveModal}
                            onUnarchive={openUnarchiveModal}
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

      <Modal
        open={formOpen}
        onClose={requestCloseFormModal}
        dismissible={!saving && !archiving}
        title={editingClient ? "Editar Cliente" : "Novo Cliente"}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={requestCloseFormModal} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" form="client-form" loading={saving}>
              {editingClient ? "Salvar Alterações" : "Cadastrar Cliente"}
            </Button>
          </>
        }
      >
        {discardConfirmOpen ? (
          <div
            role="alert"
            className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-amber-900"
          >
            <span className="font-medium">Há alterações não salvas. Deseja descartar?</span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDiscardConfirmOpen(false)}
                disabled={saving}
              >
                Continuar editando
              </Button>
              <Button
                variant="danger"
                size="sm"
                onClick={closeFormModalImmediately}
                disabled={saving}
              >
                Descartar
              </Button>
            </div>
          </div>
        ) : null}

        <form id="client-form" onSubmit={handleSave} noValidate className="space-y-4">
          {formError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {formError}
            </div>
          ) : null}

          <Input
            label="Nome *"
            value={form.name}
            onChange={(e) => updateFormField("name", e.target.value)}
            onApplyCapitalization={(name) => updateFormField("name", name)}
            placeholder="Nome completo ou razão social"
            error={fieldErrors.name}
            disabled={saving}
            required
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Telefone"
              type="tel"
              inputMode="tel"
              value={form.phone}
              onChange={(e) => updateFormField("phone", e.target.value)}
              onBlur={() => setForm((prev) => ({ ...prev, phone: formatPhone(prev.phone) }))}
              placeholder="(11) 99999-9999"
              error={fieldErrors.phone}
              disabled={saving}
            />

            <Input
              label="CPF/CNPJ"
              inputMode="numeric"
              value={form.document}
              onChange={(e) => updateFormField("document", e.target.value)}
              onBlur={() =>
                setForm((prev) => ({ ...prev, document: formatCpfCnpj(prev.document) }))
              }
              placeholder="000.000.000-00 ou 00.000.000/0001-00"
              error={fieldErrors.document}
              disabled={saving}
            />
          </div>

          <Input
            label="E-mail"
            type="email"
            value={form.email}
            onChange={(e) => updateFormField("email", e.target.value)}
            placeholder="cliente@email.com"
            error={fieldErrors.email}
            disabled={saving}
          />

          <div className="flex flex-col gap-1">
            <label htmlFor="client-notes" className="text-sm font-medium text-slate-700">
              Observações
            </label>
            <textarea
              id="client-notes"
              rows={3}
              autoComplete="off"
              spellCheck
              value={form.notes}
              onChange={(e) => updateFormField("notes", e.target.value)}
              placeholder="Anotações adicionais sobre o cliente..."
              disabled={saving}
              aria-invalid={Boolean(fieldErrors.notes)}
              aria-describedby={fieldErrors.notes ? "client-notes-error" : undefined}
              className={`w-full rounded-lg border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:outline-none focus:ring-2 focus:ring-offset-0 disabled:bg-slate-100 disabled:text-slate-500 ${
                fieldErrors.notes
                  ? "border-red-500 focus:border-red-500 focus:ring-red-200"
                  : "border-slate-300 focus:border-blue-500 focus:ring-blue-200"
              }`}
            />
            {fieldErrors.notes ? (
              <p id="client-notes-error" className="text-xs font-medium text-red-600" role="alert">
                {fieldErrors.notes}
              </p>
            ) : null}
          </div>
        </form>
      </Modal>

      <Modal
        open={archiveTarget !== null}
        onClose={closeArchiveModal}
        dismissible={!archiving}
        title="Arquivar Cliente"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={closeArchiveModal} disabled={archiving}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={handleConfirmArchive} loading={archiving}>
              Arquivar Cliente
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Deseja arquivar o cliente <strong>{archiveTarget?.name}</strong>? Registros arquivados
            deixam de aparecer nas listagens padrão, mas são preservados no histórico.
          </p>
          {archiveError ? (
            <div
              className="space-y-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              <p>{archiveError}</p>
            </div>
          ) : null}

          {archiveConflict ? (
            <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              {loadingArchiveVehicles ? (
                <p className="text-xs text-slate-600">Carregando veículos ativos vinculados...</p>
              ) : archiveLinkedVehicles.length > 0 ? (
                <>
                  <p className="text-xs font-semibold text-slate-700">
                    Veículos ativos vinculados ({formatInteger(archiveLinkedVehicles.length)}):
                  </p>
                  <ul className="space-y-1 text-xs text-slate-700">
                    {archiveLinkedVehicles.map((vehicle) => (
                      <li key={vehicle.id}>
                        <span className="font-mono font-medium">{formatPlate(vehicle.plate)}</span>{" "}
                        — {vehicle.brand} {vehicle.model}
                        {vehicle.year ? ` (${vehicle.year})` : ""}
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}

              {onNavigate && archiveTarget ? (
                <div className="pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Car className="h-3.5 w-3.5" />}
                    onClick={() => {
                      const clientId = archiveTarget.id;
                      closeArchiveModal();
                      onNavigate("vehicles", { clientId });
                    }}
                  >
                    Ver veículos do cliente
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={unarchiveTarget !== null}
        onClose={() => {
          if (!unarchiving) {
            setUnarchiveTarget(null);
          }
        }}
        dismissible={!unarchiving}
        title="Desarquivar Cliente"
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
              Desarquivar Cliente
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Deseja desarquivar o cliente <strong>{unarchiveTarget?.name}</strong>? Ele voltará a
            aparecer nas listagens e seleções ativas do sistema.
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
