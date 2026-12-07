import { Archive, ArchiveRestore, Pencil, Plus, Search } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import {
  archiveClient,
  createClient,
  listClients,
  unarchiveClient,
  updateClient,
} from "../api/clients";
import { Badge } from "../components/ui/Badge";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import type { Client, ClientInput } from "../types/client";
import { AppError } from "../types/error";
import { toOptionalTrimmed } from "../utils/format";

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

export function ClientsPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [form, setForm] = useState<ClientFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [archiveTarget, setArchiveTarget] = useState<Client | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const [unarchiveTarget, setUnarchiveTarget] = useState<Client | null>(null);
  const [unarchiving, setUnarchiving] = useState(false);
  const [unarchiveError, setUnarchiveError] = useState<string | null>(null);

  const loadClients = useCallback(async (searchTerm: string, includeArchived: boolean) => {
    setLoading(true);
    setPageError(null);
    try {
      const data = await listClients(searchTerm, includeArchived);
      setClients(data);
    } catch (err) {
      setPageError(
        err instanceof AppError ? err.message : "Não foi possível carregar os clientes.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadClients(search, showArchived);
  }, [loadClients, search, showArchived]);

  function openCreateModal() {
    setEditingClient(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFieldErrors({});
    setFormOpen(true);
  }

  function openEditModal(client: Client) {
    setEditingClient(client);
    setForm({
      name: client.name,
      phone: client.phone,
      document: client.document ?? "",
      email: client.email ?? "",
      notes: client.notes ?? "",
    });
    setFormError(null);
    setFieldErrors({});
    setFormOpen(true);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const trimmedName = form.name.trim();
    if (!trimmedName) {
      setFieldErrors({ name: "Nome do cliente é obrigatório." });
      return;
    }

    const input: ClientInput = {
      name: trimmedName,
      phone: form.phone.trim(),
      document: toOptionalTrimmed(form.document),
      email: toOptionalTrimmed(form.email),
      notes: toOptionalTrimmed(form.notes),
    };

    setSaving(true);
    try {
      if (editingClient) {
        await updateClient(editingClient.id, input);
      } else {
        await createClient(input);
      }
      setFormOpen(false);
      await loadClients(search, showArchived);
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
    if (!archiveTarget) {
      return;
    }
    setArchiving(true);
    setArchiveError(null);
    try {
      await archiveClient(archiveTarget.id);
      setArchiveTarget(null);
      await loadClients(search, showArchived);
    } catch (err) {
      setArchiveError(
        err instanceof AppError ? err.message : "Não foi possível arquivar o cliente.",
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
      await unarchiveClient(unarchiveTarget.id);
      setUnarchiveTarget(null);
      await loadClients(search, showArchived);
    } catch (err) {
      setUnarchiveError(
        err instanceof AppError ? err.message : "Não foi possível desarquivar o cliente.",
      );
    } finally {
      setUnarchiving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Clientes</h1>
          <p className="text-sm text-slate-500">Cadastro e gerenciamento de clientes ativos.</p>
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
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nome, telefone ou CPF/CNPJ..."
            aria-label="Buscar clientes"
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
        </div>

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
        {loading && clients.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Carregando clientes...</div>
        ) : clients.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Nenhum cliente encontrado.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Nome</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Telefone</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">CPF/CNPJ</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">E-mail</th>
                  <th className="border-b border-slate-200 px-4 py-3 text-right font-medium">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {clients.map((client) => {
                  const isArchived = client.archivedAt !== null;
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
                          <span className={isArchived ? "text-slate-500" : undefined}>
                            {client.name}
                          </span>
                          {isArchived ? <Badge variant="neutral">Arquivado</Badge> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{client.phone || "—"}</td>
                      <td className="px-4 py-3 text-slate-600">{client.document || "—"}</td>
                      <td className="px-4 py-3 text-slate-600">{client.email || "—"}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          {isArchived ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<ArchiveRestore className="h-3.5 w-3.5 text-emerald-700" />}
                              onClick={() => {
                                setUnarchiveError(null);
                                setUnarchiveTarget(client);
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
                                icon={<Pencil className="h-3.5 w-3.5" />}
                                onClick={() => openEditModal(client)}
                              >
                                Editar
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                icon={<Archive className="h-3.5 w-3.5 text-red-600" />}
                                onClick={() => {
                                  setArchiveError(null);
                                  setArchiveTarget(client);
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

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingClient ? "Editar Cliente" : "Novo Cliente"}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" form="client-form" loading={saving}>
              {editingClient ? "Salvar Alterações" : "Cadastrar Cliente"}
            </Button>
          </>
        }
      >
        <form id="client-form" onSubmit={handleSave} className="space-y-4">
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
            onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
            placeholder="Nome completo ou razão social"
            error={fieldErrors.name}
            required
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Telefone"
              value={form.phone}
              onChange={(e) => setForm((prev) => ({ ...prev, phone: e.target.value }))}
              placeholder="(11) 99999-9999"
              error={fieldErrors.phone}
            />

            <Input
              label="CPF/CNPJ"
              value={form.document}
              onChange={(e) => setForm((prev) => ({ ...prev, document: e.target.value }))}
              placeholder="000.000.000-00"
              error={fieldErrors.document}
            />
          </div>

          <Input
            label="E-mail"
            type="email"
            value={form.email}
            onChange={(e) => setForm((prev) => ({ ...prev, email: e.target.value }))}
            placeholder="cliente@email.com"
            error={fieldErrors.email}
          />

          <div className="flex flex-col gap-1">
            <label htmlFor="client-notes" className="text-sm font-medium text-slate-700">
              Observações
            </label>
            <textarea
              id="client-notes"
              rows={3}
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="Anotações adicionais sobre o cliente..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>
        </form>
      </Modal>

      <Modal
        open={archiveTarget !== null}
        onClose={() => setArchiveTarget(null)}
        title="Arquivar Cliente"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setArchiveTarget(null)} disabled={archiving}>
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
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {archiveError}
            </div>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={unarchiveTarget !== null}
        onClose={() => setUnarchiveTarget(null)}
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
