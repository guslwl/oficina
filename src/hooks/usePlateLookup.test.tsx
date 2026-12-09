import { mockIPC } from "@tauri-apps/api/mocks";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { WorkshopSettingsModal } from "../components/settings/WorkshopSettingsModal";
import { ToastProvider } from "../components/ui/Toast";
import { VehicleComboBox } from "../components/vehicles/VehicleComboBox";
import { VehiclesPage } from "../pages/VehiclesPage";
import type { Client } from "../types/client";
import type { WorkshopSettings } from "../types/settings";
import type {
  IntegrationBalanceResult,
  PlateLookupResult,
  VehicleWithClient,
} from "../types/vehicle";
import { EMPTY_AUTO_FILL_FIELDS, mergeAutoFilledVehicleFields } from "./usePlateLookup";

const SAMPLE_CLIENT: Client = {
  id: 1,
  name: "Mariana Costa",
  phone: "(11) 97777-1111",
  document: null,
  email: null,
  notes: null,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  archivedAt: null,
};

const SAMPLE_VEHICLE: VehicleWithClient = {
  id: 10,
  clientId: 1,
  clientName: "Mariana Costa",
  plate: "OLD1234",
  brand: "FIAT",
  model: "UNO",
  year: 2015,
  color: "PRETO",
  mileage: 80000,
  notes: null,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-01T10:00:00Z",
  archivedAt: null,
};

const UNCONFIGURED_SETTINGS: WorkshopSettings = {
  id: 1,
  legalName: "",
  tradeName: null,
  cnpj: "",
  address: "",
  phone: "",
  email: null,
  updatedAt: "2026-12-07T00:00:00Z",
};

describe("mergeAutoFilledVehicleFields", () => {
  it("fills empty fields, preserves manual edits, and replaces previously auto-filled values", () => {
    const first = mergeAutoFilledVehicleFields(EMPTY_AUTO_FILL_FIELDS, EMPTY_AUTO_FILL_FIELDS, {
      status: "found",
      plate: "ABC1D23",
      brand: "VOLKSWAGEN",
      model: "GOL 1.0 MPI",
      year: 2021,
      color: "BRANCO",
      cached: false,
    });

    expect(first.nextValues).toEqual({
      brand: "VOLKSWAGEN",
      model: "GOL 1.0 MPI",
      year: "2021",
      color: "BRANCO",
    });
    expect(first.updatedFields).toEqual(["brand", "model", "year", "color"]);

    // User manually changes model, leaves brand/year/color untouched
    const withManualEdit = {
      ...first.nextValues,
      model: "GOL PERSONALIZADO",
    };

    const second = mergeAutoFilledVehicleFields(withManualEdit, first.nextAutoFilled, {
      status: "found",
      plate: "XYZ9876",
      brand: "HONDA",
      model: "CIVIC EXL",
      year: 2022,
      color: null,
      cached: true,
    });

    expect(second.nextValues).toEqual({
      brand: "HONDA",
      model: "GOL PERSONALIZADO",
      year: "2022",
      color: "",
    });
    expect(second.updatedFields).toEqual(["brand", "year", "color"]);
  });
});

describe("VehiclesPage plate lookup integration", () => {
  it("auto-fills vehicle fields on valid plate, preserves manual edits, and skips lookup on edit", async () => {
    const user = userEvent.setup();
    const lookupCalls: string[] = [];

    mockIPC((cmd, args) => {
      switch (cmd) {
        case "list_clients":
          return [SAMPLE_CLIENT];
        case "list_vehicles":
          return [SAMPLE_VEHICLE];
        case "lookup_vehicle_by_plate": {
          const plate = (args as { plate: string }).plate;
          lookupCalls.push(plate);
          if (plate === "ABC1D23") {
            return {
              status: "found",
              plate: "ABC1D23",
              brand: "VOLKSWAGEN",
              model: "GOL 1.0",
              year: 2021,
              color: "BRANCO",
              cached: false,
            } satisfies PlateLookupResult;
          }
          if (plate === "XYZ1234") {
            return {
              status: "found",
              plate: "XYZ1234",
              brand: "CHEVROLET",
              model: "ONIX LT",
              year: 2023,
              color: "PRATA",
              cached: true,
            } satisfies PlateLookupResult;
          }
          return {
            status: "not_found",
            plate,
            cached: false,
          } satisfies PlateLookupResult;
        }
        default:
          return null;
      }
    });

    render(
      <ToastProvider>
        <VehiclesPage />
      </ToastProvider>,
    );

    await screen.findByText("OLD-1234");

    // Open Edit modal -> must NOT trigger plate lookup
    await user.click(screen.getByRole("button", { name: "Editar veículo OLD-1234" }));
    const editDialog = screen.getByRole("dialog", { name: "Editar Veículo" });
    await user.click(within(editDialog).getByRole("button", { name: "Cancelar" }));
    expect(lookupCalls).toHaveLength(0);

    // Open Create modal
    await user.click(screen.getByRole("button", { name: "Novo Veículo" }));
    const dialog = screen.getByRole("dialog", { name: "Novo Veículo" });
    const plateInput = within(dialog).getByLabelText("Placa *");

    // Invalid plate does not trigger lookup
    await user.type(plateInput, "AB12");
    await user.tab();
    expect(lookupCalls).toHaveLength(0);

    // Valid Mercosul plate triggers lookup on blur and fills fields
    await user.clear(plateInput);
    await user.type(plateInput, "abc1d23");
    await user.tab();

    expect(await within(dialog).findByDisplayValue("VOLKSWAGEN")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("GOL 1.0")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("2021")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("BRANCO")).toBeInTheDocument();
    expect(within(dialog).getByText("Dados preenchidos via integração.")).toBeInTheDocument();

    // Manually edit Model, then change plate to legacy format with hyphen
    const modelInput = within(dialog).getByLabelText("Modelo *");
    await user.clear(modelInput);
    await user.type(modelInput, "GOL CUSTOM");

    await user.clear(plateInput);
    await user.type(plateInput, "xyz-1234");
    await user.tab();

    expect(await within(dialog).findByDisplayValue("CHEVROLET")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("GOL CUSTOM")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("2023")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("PRATA")).toBeInTheDocument();
    expect(within(dialog).getByText("Dados preenchidos pelo cache local.")).toBeInTheDocument();

    expect(lookupCalls).toEqual(["ABC1D23", "XYZ1234"]);
  });

  it("handles not_found, not_configured, insufficient balance toast, low balance alert, and retry without blocking manual submit", async () => {
    const user = userEvent.setup();
    let mode: "not_configured" | "not_found" | "error" | "low_balance_found" = "not_configured";

    mockIPC((cmd, args) => {
      switch (cmd) {
        case "list_clients":
          return [SAMPLE_CLIENT];
        case "list_vehicles":
          return [];
        case "lookup_vehicle_by_plate": {
          const plate = (args as { plate: string }).plate;
          if (mode === "not_configured") {
            return { status: "not_configured" } satisfies PlateLookupResult;
          }
          if (mode === "not_found") {
            return { status: "not_found", plate, cached: false } satisfies PlateLookupResult;
          }
          if (mode === "low_balance_found") {
            return {
              status: "found",
              plate,
              brand: "FORD",
              model: "KA SE",
              year: 2020,
              color: "BRANCO",
              cached: false,
              balance: {
                balanceCents: 150,
                balanceFormatted: "R$ 1,50",
                lowBalanceThresholdCents: 200,
                lowBalanceAlertEnabled: true,
                isLowBalance: true,
              },
            } satisfies PlateLookupResult;
          }
          throw {
            code: "INSUFFICIENT_BALANCE",
            message:
              "Saldo insuficiente na integração. Recarregue créditos para continuar consultando placas.",
          };
        }
        case "create_vehicle": {
          const input = (args as { input: Record<string, unknown> }).input;
          return {
            id: 99,
            clientId: input.clientId,
            plate: input.plate,
            brand: input.brand,
            model: input.model,
            year: input.year ?? null,
            color: input.color ?? null,
            mileage: input.mileage ?? null,
            notes: input.notes ?? null,
            createdAt: "2026-12-08T09:00:00Z",
            updatedAt: "2026-12-08T09:00:00Z",
            archivedAt: null,
          };
        }
        default:
          return null;
      }
    });

    render(
      <ToastProvider>
        <VehiclesPage />
      </ToastProvider>,
    );

    await user.click(await screen.findByRole("button", { name: "Novo Veículo" }));
    const dialog = screen.getByRole("dialog", { name: "Novo Veículo" });
    const plateInput = within(dialog).getByLabelText("Placa *");

    await user.type(plateInput, "AAA1111");
    await user.tab();
    expect(
      await within(dialog).findByText(/Chave da integração não configurada/i),
    ).toBeInTheDocument();

    mode = "not_found";
    await user.clear(plateInput);
    await user.type(plateInput, "BBB2222");
    await user.tab();
    expect(await within(dialog).findByText(/Placa não encontrada na base/i)).toBeInTheDocument();

    mode = "error";
    await user.clear(plateInput);
    await user.type(plateInput, "CCC3333");
    await user.tab();
    expect(
      await within(dialog).findByText(
        "Saldo insuficiente na integração. Recarregue créditos para continuar consultando placas.",
      ),
    ).toBeInTheDocument();
    // Toast is also displayed for INSUFFICIENT_BALANCE
    expect(
      await screen.findAllByText(
        "Saldo insuficiente na integração. Recarregue créditos para continuar consultando placas.",
      ),
    ).toHaveLength(2);

    // Retry on the same plate after recharge -> succeeds and triggers low balance warning toast
    mode = "low_balance_found";
    await user.click(within(dialog).getByRole("button", { name: "Tentar novamente" }));

    expect(await within(dialog).findByDisplayValue("FORD")).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue("KA SE")).toBeInTheDocument();
    expect(await screen.findByText(/Saldo baixo na integração \(R\$ 1,50\)/i)).toBeInTheDocument();

    // User can still submit normally
    await user.click(within(dialog).getByLabelText("Cliente *"));
    await user.click(within(dialog).getByRole("option", { name: /Mariana Costa/i }));
    await user.click(within(dialog).getByRole("button", { name: "Cadastrar Veículo" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Novo Veículo" })).not.toBeInTheDocument();
    });
  });
});

describe("VehicleComboBox inline creation plate lookup", () => {
  it("auto-fills when opened with a valid plate query and when typing a plate inline", async () => {
    const user = userEvent.setup();

    mockIPC((cmd, args) => {
      if (cmd === "lookup_vehicle_by_plate") {
        const plate = (args as { plate: string }).plate;
        if (plate === "BRA2E19") {
          return {
            status: "found",
            plate: "BRA2E19",
            brand: "HYUNDAI",
            model: "HB20 SENSE",
            year: 2022,
            color: "AZUL",
            cached: false,
          } satisfies PlateLookupResult;
        }
        if (plate === "DEF4G56") {
          return {
            status: "found",
            plate: "DEF4G56",
            brand: "TOYOTA",
            model: "COROLLA XEI",
            year: 2024,
            color: "PRATA",
            cached: false,
          } satisfies PlateLookupResult;
        }
      }
      return null;
    });

    render(
      <VehicleComboBox
        vehicles={[]}
        clients={[SAMPLE_CLIENT]}
        value=""
        onChange={vi.fn()}
        onVehicleCreated={vi.fn()}
        onClientCreated={vi.fn()}
      />,
    );

    const comboInput = screen.getByLabelText("Veículo *");
    await user.type(comboInput, "BRA2E19");
    await user.click(screen.getByRole("option", { name: /Cadastrar veículo "BRA2E19"/i }));

    const inlinePanel = screen.getByRole("group", { name: "Novo Veículo (cadastro rápido)" });
    expect(within(inlinePanel).getByLabelText("Placa *")).toHaveValue("BRA2E19");

    // Debounced auto-lookup fires automatically for prefilled valid plate
    expect(await within(inlinePanel).findByDisplayValue("HYUNDAI")).toBeInTheDocument();
    expect(within(inlinePanel).getByDisplayValue("HB20 SENSE")).toBeInTheDocument();
    expect(within(inlinePanel).getByDisplayValue("2022")).toBeInTheDocument();
    expect(within(inlinePanel).getByDisplayValue("AZUL")).toBeInTheDocument();

    // Typing another plate inline and blurring triggers immediate lookup
    const inlinePlate = within(inlinePanel).getByLabelText("Placa *");
    await user.clear(inlinePlate);
    await user.type(inlinePlate, "DEF4G56");
    await user.tab();

    expect(await within(inlinePanel).findByDisplayValue("TOYOTA")).toBeInTheDocument();
    expect(within(inlinePanel).getByDisplayValue("COROLLA XEI")).toBeInTheDocument();
    expect(within(inlinePanel).getByDisplayValue("2024")).toBeInTheDocument();
    expect(within(inlinePanel).getByDisplayValue("PRATA")).toBeInTheDocument();
  });

  it("retries failed plate lookup in inline panel", async () => {
    const user = userEvent.setup();
    let shouldFail = true;

    mockIPC((cmd, args) => {
      if (cmd === "lookup_vehicle_by_plate") {
        const plate = (args as { plate: string }).plate;
        if (shouldFail) {
          throw {
            code: "VEHICLE_API_UNAVAILABLE",
            message: "Consulta de placa temporariamente indisponível na integração.",
          };
        }
        return {
          status: "found",
          plate,
          brand: "RENAULT",
          model: "KWID ZEN",
          year: 2023,
          color: "BRANCO",
          cached: false,
        } satisfies PlateLookupResult;
      }
      return null;
    });

    render(
      <VehicleComboBox
        vehicles={[]}
        clients={[SAMPLE_CLIENT]}
        value=""
        onChange={vi.fn()}
        onVehicleCreated={vi.fn()}
        onClientCreated={vi.fn()}
      />,
    );

    const comboInput = screen.getByLabelText("Veículo *");
    await user.type(comboInput, "ERR1A23");
    await user.click(screen.getByRole("option", { name: /Cadastrar veículo "ERR1A23"/i }));

    const inlinePanel = screen.getByRole("group", { name: "Novo Veículo (cadastro rápido)" });
    expect(
      await within(inlinePanel).findByText(
        "Consulta de placa temporariamente indisponível na integração.",
      ),
    ).toBeInTheDocument();

    shouldFail = false;
    await user.click(within(inlinePanel).getByRole("button", { name: "Tentar novamente" }));

    expect(await within(inlinePanel).findByDisplayValue("RENAULT")).toBeInTheDocument();
    expect(within(inlinePanel).getByDisplayValue("KWID ZEN")).toBeInTheDocument();
  });
});

describe("WorkshopSettingsModal integration key and balance", () => {
  it("loads saved key and balance, alerts on low balance, refreshes balance, and saves key", async () => {
    const user = userEvent.setup();
    let storedKey: string | null = "sk_live_initial_123";
    let balanceResponse: IntegrationBalanceResult = {
      status: "ok",
      balanceCents: 1000,
      balanceFormatted: "R$ 10,00",
      lowBalanceThresholdCents: 200,
      lowBalanceAlertEnabled: true,
      isLowBalance: false,
    };
    const setKeyCalls: Array<string | null> = [];
    const updateSettingsCalls: unknown[] = [];

    mockIPC((cmd, args) => {
      switch (cmd) {
        case "get_simples_api_key":
          return storedKey;
        case "get_integration_balance":
          return balanceResponse;
        case "set_simples_api_key": {
          const next = (args as { apiKey: string | null }).apiKey;
          setKeyCalls.push(next);
          storedKey = next;
          return storedKey;
        }
        case "update_workshop_settings": {
          updateSettingsCalls.push(args);
          const input = (args as { input: Record<string, unknown> }).input;
          return {
            id: 1,
            ...input,
            updatedAt: "2026-12-08T09:30:00Z",
          };
        }
        default:
          return null;
      }
    });

    const onClose = vi.fn();
    const onSaved = vi.fn();

    render(
      <ToastProvider>
        <WorkshopSettingsModal
          open
          settings={UNCONFIGURED_SETTINGS}
          onClose={onClose}
          onSaved={onSaved}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("tab", { name: "Consulta de placas" }));
    const apiKeyInput = await screen.findByDisplayValue("sk_live_initial_123");
    expect(apiKeyInput).toHaveAttribute("type", "password");
    expect(await screen.findByText("R$ 10,00")).toBeInTheDocument();

    // Refresh balance -> low balance warning appears
    balanceResponse = {
      status: "ok",
      balanceCents: 120,
      balanceFormatted: "R$ 1,20",
      lowBalanceThresholdCents: 200,
      lowBalanceAlertEnabled: true,
      isLowBalance: true,
    };
    await user.click(screen.getByRole("button", { name: "Atualizar saldo" }));
    expect(await screen.findByText("Saldo baixo na integração: R$ 1,20")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mostrar chave da integração" }));
    expect(apiKeyInput).toHaveAttribute("type", "text");

    // Save only integration key when Razão Social is still empty and workshop fields were not touched
    await user.clear(apiKeyInput);
    await user.type(apiKeyInput, "sk_live_only_key");
    await user.click(screen.getByRole("button", { name: "Salvar Configurações" }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(setKeyCalls).toEqual(["sk_live_only_key"]);
    expect(updateSettingsCalls).toHaveLength(0);
    expect(onSaved).not.toHaveBeenCalled();
  });
});
