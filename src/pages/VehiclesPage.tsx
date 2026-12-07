import { Archive, Pencil, Plus, Search } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { listClients } from "../api/clients";
import { archiveVehicle, createVehicle, listVehicles, updateVehicle } from "../api/vehicles";
import { Button } from "../components/ui/Button";
import { Input } from "../components/ui/Input";
import { Modal } from "../components/ui/Modal";
import type { Client } from "../types/client";
import { AppError } from "../types/error";
import type { VehicleInput, VehicleWithClient } from "../types/vehicle";
import { formatPlate, isValidPlate, normalizePlate, toOptionalTrimmed } from "../utils/format";

interface VehicleFormState {
  clientId: string;
  plate: string;
  brand: string;
  model: string;
  year: string;
  color: string;
  mileage: string;
  notes: string;
}

const EMPTY_FORM: VehicleFormState = {
  clientId: "",
  plate: "",
  brand: "",
  model: "",
  year: "",
  color: "",
  mileage: "",
  notes: "",
};

export function VehiclesPage() {
  const [vehicles, setVehicles] = useState<VehicleWithClient[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<VehicleWithClient | null>(null);
  const [form, setForm] = useState<VehicleFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const [archiveTarget, setArchiveTarget] = useState<VehicleWithClient | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const loadData = useCallback(async (searchTerm: string) => {
    setLoading(true);
    setPageError(null);
    try {
      const [vehiclesData, clientsData] = await Promise.all([
        listVehicles({ search: searchTerm }),
        listClients(),
      ]);
      setVehicles(vehiclesData);
      setClients(clientsData);
    } catch (err) {
      setPageError(
        err instanceof AppError ? err.message : "Não foi possível carregar os veículos.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData(search);
  }, [loadData, search]);

  function openCreateModal() {
    setEditingVehicle(null);
    setForm({
      ...EMPTY_FORM,
      clientId: clients[0] ? String(clients[0].id) : "",
    });
    setFormError(null);
    setFieldErrors({});
    setFormOpen(true);
  }

  function openEditModal(vehicle: VehicleWithClient) {
    setEditingVehicle(vehicle);
    setForm({
      clientId: String(vehicle.clientId),
      plate: vehicle.plate,
      brand: vehicle.brand,
      model: vehicle.model,
      year: vehicle.year !== null ? String(vehicle.year) : "",
      color: vehicle.color ?? "",
      mileage: vehicle.mileage !== null ? String(vehicle.mileage) : "",
      notes: vehicle.notes ?? "",
    });
    setFormError(null);
    setFieldErrors({});
    setFormOpen(true);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const nextErrors: Record<string, string> = {};
    const clientId = Number.parseInt(form.clientId, 10);
    if (!Number.isFinite(clientId) || clientId <= 0) {
      nextErrors.clientId = "Selecione um cliente ativo.";
    }

    const normalizedPlate = normalizePlate(form.plate);
    if (!normalizedPlate) {
      nextErrors.plate =
        "Placa inválida. Use o padrão antigo (ABC1234 / ABC-1234) ou Mercosul (ABC1D23).";
    }

    if (!form.brand.trim()) {
      nextErrors.brand = "Marca é obrigatória.";
    }
    if (!form.model.trim()) {
      nextErrors.model = "Modelo é obrigatório.";
    }

    let parsedYear: number | null = null;
    if (form.year.trim()) {
      const yr = Number.parseInt(form.year.trim(), 10);
      if (!Number.isFinite(yr) || yr < 1900 || yr > 2100) {
        nextErrors.year = "Ano inválido (entre 1900 e 2100).";
      } else {
        parsedYear = yr;
      }
    }

    let parsedMileage: number | null = null;
    if (form.mileage.trim()) {
      const km = Number.parseInt(form.mileage.trim(), 10);
      if (!Number.isFinite(km) || km < 0) {
        nextErrors.mileage = "Quilometragem deve ser maior ou igual a zero.";
      } else {
        parsedMileage = km;
      }
    }

    if (Object.keys(nextErrors).length > 0 || !normalizedPlate) {
      setFieldErrors(nextErrors);
      return;
    }

    const input: VehicleInput = {
      clientId,
      plate: normalizedPlate,
      brand: form.brand.trim(),
      model: form.model.trim(),
      year: parsedYear,
      color: toOptionalTrimmed(form.color),
      mileage: parsedMileage,
      notes: toOptionalTrimmed(form.notes),
    };

    setSaving(true);
    try {
      if (editingVehicle) {
        await updateVehicle(editingVehicle.id, input);
      } else {
        await createVehicle(input);
      }
      setFormOpen(false);
      await loadData(search);
    } catch (err) {
      if (err instanceof AppError) {
        if (err.field) {
          setFieldErrors({ [err.field]: err.message });
        } else {
          setFormError(err.message);
        }
      } else {
        setFormError("Erro ao salvar veículo.");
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
      await archiveVehicle(archiveTarget.id);
      setArchiveTarget(null);
      await loadData(search);
    } catch (err) {
      setArchiveError(
        err instanceof AppError ? err.message : "Não foi possível arquivar o veículo.",
      );
    } finally {
      setArchiving(false);
    }
  }

  const platePreviewHint =
    form.plate.trim().length > 0 && !fieldErrors.plate
      ? isValidPlate(form.plate)
        ? `Placa válida: ${normalizePlate(form.plate)}`
        : "Formatos aceitos: ABC1234 ou ABC1D23"
      : "Formatos aceitos: antigo (ABC1234) ou Mercosul (ABC1D23)";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Veículos</h1>
          <p className="text-sm text-slate-500">Frota vinculada aos clientes cadastrados.</p>
        </div>
        <Button icon={<Plus className="h-4 w-4" />} onClick={openCreateModal}>
          Novo Veículo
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
            placeholder="Buscar por placa, marca, modelo ou cliente..."
            aria-label="Buscar veículos"
            className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
        </div>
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
        {loading && vehicles.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Carregando veículos...</div>
        ) : vehicles.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">Nenhum veículo encontrado.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                <tr>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Placa</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Veículo</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Cliente</th>
                  <th className="border-b border-slate-200 px-4 py-3 font-medium">Ano / Cor</th>
                  <th className="border-b border-slate-200 px-4 py-3 text-right font-medium">Km</th>
                  <th className="border-b border-slate-200 px-4 py-3 text-right font-medium">
                    Ações
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {vehicles.map((vehicle) => (
                  <tr key={vehicle.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                      {formatPlate(vehicle.plate)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800">
                      {vehicle.brand} {vehicle.model}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{vehicle.clientName}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {[vehicle.year, vehicle.color].filter(Boolean).join(" / ") || "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-600">
                      {vehicle.mileage !== null ? vehicle.mileage.toLocaleString("pt-BR") : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Pencil className="h-3.5 w-3.5" />}
                          onClick={() => openEditModal(vehicle)}
                        >
                          Editar
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Archive className="h-3.5 w-3.5 text-red-600" />}
                          onClick={() => {
                            setArchiveError(null);
                            setArchiveTarget(vehicle);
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

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingVehicle ? "Editar Veículo" : "Novo Veículo"}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button type="submit" form="vehicle-form" loading={saving}>
              {editingVehicle ? "Salvar Alterações" : "Cadastrar Veículo"}
            </Button>
          </>
        }
      >
        <form id="vehicle-form" onSubmit={handleSave} className="space-y-4">
          {formError ? (
            <div
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
              role="alert"
            >
              {formError}
            </div>
          ) : null}

          <div className="flex flex-col gap-1">
            <label htmlFor="vehicle-client-select" className="text-sm font-medium text-slate-700">
              Cliente *
            </label>
            <select
              id="vehicle-client-select"
              value={form.clientId}
              onChange={(e) => setForm((prev) => ({ ...prev, clientId: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
              required
            >
              <option value="">Selecione um cliente...</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
            {fieldErrors.clientId ? (
              <p className="text-xs font-medium text-red-600" role="alert">
                {fieldErrors.clientId}
              </p>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Placa *"
              value={form.plate}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, plate: e.target.value.toUpperCase() }))
              }
              placeholder="ABC1D23"
              hint={platePreviewHint}
              error={fieldErrors.plate}
              required
            />

            <Input
              label="Marca *"
              value={form.brand}
              onChange={(e) => setForm((prev) => ({ ...prev, brand: e.target.value }))}
              placeholder="Ex.: Volkswagen"
              error={fieldErrors.brand}
              required
            />

            <Input
              label="Modelo *"
              value={form.model}
              onChange={(e) => setForm((prev) => ({ ...prev, model: e.target.value }))}
              placeholder="Ex.: Gol 1.6"
              error={fieldErrors.model}
              required
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Ano"
              type="number"
              min={1900}
              max={2100}
              value={form.year}
              onChange={(e) => setForm((prev) => ({ ...prev, year: e.target.value }))}
              placeholder="2022"
              error={fieldErrors.year}
            />

            <Input
              label="Cor"
              value={form.color}
              onChange={(e) => setForm((prev) => ({ ...prev, color: e.target.value }))}
              placeholder="Prata"
              error={fieldErrors.color}
            />

            <Input
              label="Quilometragem"
              type="number"
              min={0}
              value={form.mileage}
              onChange={(e) => setForm((prev) => ({ ...prev, mileage: e.target.value }))}
              placeholder="45000"
              error={fieldErrors.mileage}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor="vehicle-notes" className="text-sm font-medium text-slate-700">
              Observações
            </label>
            <textarea
              id="vehicle-notes"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))}
              placeholder="Detalhes do veículo..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
            />
          </div>
        </form>
      </Modal>

      <Modal
        open={archiveTarget !== null}
        onClose={() => setArchiveTarget(null)}
        title="Arquivar Veículo"
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setArchiveTarget(null)} disabled={archiving}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={handleConfirmArchive} loading={archiving}>
              Arquivar Veículo
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Deseja arquivar o veículo{" "}
            <strong>
              {archiveTarget?.brand} {archiveTarget?.model} ({archiveTarget?.plate})
            </strong>
            ? A placa permanecerá reservada no sistema para evitar duplicidade no histórico.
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
