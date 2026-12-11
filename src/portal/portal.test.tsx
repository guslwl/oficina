import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PortalApp } from "./PortalApp";
import {
  buildPdfFilename,
  DEFAULT_MOBILE_PDF_LAYOUT,
  generateServiceOrderPdf,
} from "./pdfGenerator";
import { formatServiceOrderWhatsAppSummary } from "./shareSummary";
import type {
  PortalServiceOrderListResponse,
  ServiceOrderDetail,
  ServiceOrderListItem,
  ServiceOrderStatus,
  WorkshopSettings,
} from "./types";

const MOCK_WORKSHOP: WorkshopSettings = {
  id: 1,
  legalName: "Auto Mecânica Horizonte Ltda",
  tradeName: "Horizonte Motors",
  cnpj: "11.222.333/0001-81",
  address: "Av. Paulista, 1000 - São Paulo/SP",
  phone: "(11) 4004-5005",
  email: "contato@horizonte.com.br",
  updatedAt: "2026-12-08T10:00:00Z",
};

function makeListItem(
  id: number,
  overrides: Partial<ServiceOrderListItem> = {},
): ServiceOrderListItem {
  return {
    id,
    vehicleId: id,
    vehiclePlate: "ABC1D23",
    vehicleBrand: "Fiat",
    vehicleModel: "Pulse",
    clientId: id,
    clientName: `Cliente ${id}`,
    status: "open",
    description: `Revisão preventiva da OS ${id}`,
    discountCents: 0,
    totalCents: 25000 + id * 100,
    openedAt: "2026-12-08T09:00:00Z",
    dueAt: null,
    completedAt: null,
    updatedAt: "2026-12-08T12:00:00Z",
    archivedAt: null,
    ...overrides,
  };
}

function makeOrderDetail(id = 42, overrides: Partial<ServiceOrderDetail> = {}): ServiceOrderDetail {
  return {
    order: {
      id,
      vehicleId: 7,
      status: "in_progress",
      description: "Troca de pastilhas de freio e revisão elétrica",
      diagnosis: "Pastilhas dianteiras no limite mínimo de segurança.",
      discountCents: 1500,
      footerNotes: "Garantia de 90 dias para mão de obra.",
      openedAt: "2026-12-07T08:30:00Z",
      dueAt: "2026-12-10",
      completedAt: null,
      updatedAt: "2026-12-08T11:00:00Z",
      archivedAt: null,
    },
    vehicle: {
      id: 7,
      clientId: 3,
      plate: "ABC1D23",
      brand: "Honda",
      model: "Civic",
      year: 2022,
      color: "Prata",
      mileage: 45200,
      notes: null,
      createdAt: "2026-11-01T10:00:00Z",
      updatedAt: "2026-12-01T10:00:00Z",
      archivedAt: null,
    },
    client: {
      id: 3,
      name: "Mariana Costa",
      phone: "(11) 98765-4321",
      document: "529.982.247-25",
      email: "mariana@exemplo.com",
      notes: null,
      createdAt: "2026-11-01T10:00:00Z",
      updatedAt: "2026-12-01T10:00:00Z",
      archivedAt: null,
    },
    items: [
      {
        id: 101,
        serviceOrderId: id,
        parentItemId: null,
        kind: "service",
        description: "Substituição de pastilhas dianteiras",
        quantity: 1,
        unitPriceCents: 20000,
        discountCents: 2000,
      },
      {
        id: 102,
        serviceOrderId: id,
        parentItemId: 101,
        kind: "part",
        description: "Jogo de pastilhas cerâmicas",
        quantity: 2,
        unitPriceCents: 12000,
        discountCents: 0,
      },
      {
        id: 103,
        serviceOrderId: id,
        parentItemId: null,
        kind: "part",
        description: "Fluido de freio DOT 4",
        quantity: 1,
        unitPriceCents: 4500,
        discountCents: 0,
      },
    ],
    totals: {
      servicesTotalCents: 18000,
      partsTotalCents: 28500,
      grossItemsCents: 48500,
      itemsDiscountCents: 2000,
      itemsSubtotalCents: 46500,
      orderDiscountCents: 1500,
      totalCents: 45000,
    },
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...headers,
    },
  });
}

function makeDataset(count = 20): ServiceOrderListItem[] {
  const statuses: ServiceOrderStatus[] = [
    "open",
    "in_progress",
    "waiting_parts",
    "completed",
    "canceled",
  ];
  // Descending ID order: highest ID first
  return Array.from({ length: count }, (_, idx) => {
    const id = count - idx;
    return makeListItem(id, {
      status: statuses[idx % statuses.length],
      clientName: id === 5 ? "Carlos Específico" : `Cliente ${id}`,
      vehiclePlate: id === 5 ? "XYZ9876" : `ABC1D${String(id).padStart(2, "0")}`.slice(0, 7),
      description: id === 5 ? "Troca de embreagem urgente" : `Serviço padrão OS ${id}`,
    });
  });
}

function installFetchMock(options: {
  authenticated?: boolean;
  password?: string;
  orders?: ServiceOrderListItem[];
  detailById?: Record<number, ServiceOrderDetail>;
  onRequest?: (url: URL, init?: RequestInit) => Response | Promise<Response> | null;
}) {
  let authenticated = options.authenticated ?? false;
  const validPassword = options.password ?? "1234";
  const orders = options.orders ?? makeDataset(20);
  const detailById = options.detailById ?? { 42: makeOrderDetail(42) };
  let failedAttempts = 0;

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, "http://127.0.0.1:47822");

    if (options.onRequest) {
      const override = await options.onRequest(url, init);
      if (override) {
        return override;
      }
    }

    if (url.pathname === "/api/auth/session") {
      return jsonResponse({ authenticated });
    }

    if (url.pathname === "/api/auth/login" && init?.method === "POST") {
      const body = JSON.parse(String(init.body ?? "{}")) as {
        password?: string;
        rememberMe?: boolean;
      };
      if (failedAttempts >= 5) {
        return jsonResponse(
          {
            code: "RATE_LIMITED",
            message: "Muitas tentativas de login. Aguarde alguns instantes e tente novamente.",
            retryAfterSeconds: 60,
          },
          429,
          { "Retry-After": "60" },
        );
      }
      if (body.password === validPassword) {
        failedAttempts = 0;
        authenticated = true;
        return jsonResponse({ authenticated: true });
      }
      failedAttempts += 1;
      return jsonResponse({ code: "INVALID_CREDENTIALS", message: "Senha incorreta." }, 401);
    }

    if (url.pathname === "/api/auth/logout" && init?.method === "POST") {
      authenticated = false;
      return jsonResponse({ authenticated: false });
    }

    if (!authenticated) {
      return jsonResponse({ code: "UNAUTHORIZED", message: "Não autenticado." }, 401);
    }

    if (url.pathname === "/api/workshop") {
      return jsonResponse(MOCK_WORKSHOP);
    }

    if (url.pathname === "/api/service-orders") {
      const search = (url.searchParams.get("search") ?? "").trim().toLowerCase();
      const status = url.searchParams.get("status") ?? "";
      const requestedPage = Math.max(1, Number(url.searchParams.get("page") ?? "1"));
      const limit = Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? "15")));

      const filtered = orders
        .filter((o) => !status || o.status === status)
        .filter(
          (o) =>
            !search ||
            o.vehiclePlate.toLowerCase().includes(search) ||
            o.clientName.toLowerCase().includes(search) ||
            o.description.toLowerCase().includes(search) ||
            String(o.id) === search,
        )
        .sort((a, b) => b.id - a.id);

      const total = filtered.length;
      const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
      const effectivePage = totalPages === 0 ? 1 : Math.min(requestedPage, totalPages);
      const start = (effectivePage - 1) * limit;
      const items = filtered.slice(start, start + limit);

      const payload: PortalServiceOrderListResponse = {
        items,
        total,
        page: effectivePage,
        limit,
        totalPages,
        hasNextPage: effectivePage < totalPages,
        hasPrevPage: effectivePage > 1 && totalPages > 0,
      };
      return jsonResponse(payload);
    }

    const detailMatch = url.pathname.match(/^\/api\/service-orders\/(\d+)$/);
    if (detailMatch) {
      const id = Number(detailMatch[1]);
      const detail = detailById[id];
      if (!detail) {
        return jsonResponse(
          { code: "NOT_FOUND", message: "Ordem de serviço não encontrada." },
          404,
        );
      }
      return jsonResponse(detail);
    }

    return jsonResponse({ code: "NOT_FOUND", message: "Rota não encontrada." }, 404);
  });

  vi.stubGlobal("fetch", fetchMock);
  return {
    fetchMock,
    expireSession: () => {
      authenticated = false;
    },
  };
}

describe("Portal Mobile Black-Box Acceptance & Regression Tests", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("LoginView & PortalApp Auth Flow", () => {
    it("renders LoginView, toggles password visibility, shows 401 and 429 errors, and logs in with rememberMe", async () => {
      const user = userEvent.setup();
      const { fetchMock } = installFetchMock({ authenticated: false, password: "pin-9876" });

      const { unmount } = render(<PortalApp />);

      expect(
        await screen.findByRole("heading", { name: "Portal de Ordens de Serviço" }),
      ).toBeInTheDocument();

      const passwordInput = screen.getByLabelText("Senha ou PIN de acesso");
      expect(passwordInput).toHaveAttribute("type", "password");

      await user.click(screen.getByRole("button", { name: "Mostrar senha" }));
      expect(passwordInput).toHaveAttribute("type", "text");
      await user.click(screen.getByRole("button", { name: "Ocultar senha" }));
      expect(passwordInput).toHaveAttribute("type", "password");

      // 401 error display on wrong password
      await user.type(passwordInput, "errada");
      await user.click(screen.getByRole("button", { name: "Entrar" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Senha incorreta.");

      // Trigger 5 failures -> 6th attempt returns 429 RATE_LIMITED
      for (let i = 0; i < 4; i += 1) {
        await user.click(screen.getByRole("button", { name: "Entrar" }));
        await screen.findByRole("alert");
      }
      await user.click(screen.getByRole("button", { name: "Entrar" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(
        /Muitas tentativas de login.*60s/i,
      );
      expect(fetchMock).toHaveBeenCalled();

      unmount();

      // Fresh mock for valid login with "Manter sessão conectada"
      const validMock = installFetchMock({ authenticated: false, password: "pin-9876" });
      render(<PortalApp />);

      const activeInput = await screen.findByLabelText("Senha ou PIN de acesso");
      const activeCheckbox = screen.getByLabelText("Manter sessão conectada");
      const activeSubmit = screen.getByRole("button", { name: "Entrar" });

      await user.type(activeInput, "pin-9876");
      await user.click(activeCheckbox);
      await user.click(activeSubmit);

      expect(await screen.findByRole("heading", { name: "Ordens de Serviço" })).toBeInTheDocument();
      expect(await screen.findByText("Horizonte Motors")).toBeInTheDocument();

      const loginCall = validMock.fetchMock.mock.calls.find(([req]) =>
        String(req).includes("/api/auth/login"),
      );
      expect(loginCall).toBeDefined();
      expect(JSON.parse(String(loginCall?.[1]?.body))).toEqual({
        password: "pin-9876",
        rememberMe: true,
      });
    });

    it("recovers from 401 session expiry on protected calls and returns to LoginView with session expired message", async () => {
      const user = userEvent.setup();
      const { expireSession } = installFetchMock({ authenticated: true });

      render(<PortalApp />);

      expect(await screen.findByText("#20")).toBeInTheDocument();

      // Expire server session before clicking Atualizar
      expireSession();
      await user.click(screen.getByRole("button", { name: "Atualizar" }));

      expect(
        await screen.findByRole("heading", { name: "Portal de Ordens de Serviço" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("alert")).toHaveTextContent("Sessão expirada. Faça login novamente.");
    });
  });

  describe("OrderListView Pagination, Filtering, Search & Ordering", () => {
    it("defaults to Todas chip, renders 15 OS in descending ID order, paginates via bottom bar, and filters by search/status", async () => {
      const user = userEvent.setup();
      const dataset = makeDataset(20);
      const { fetchMock } = installFetchMock({ authenticated: true, orders: dataset });

      render(<PortalApp />);

      // Default status chip is "Todas"
      const filterGroup = await screen.findByRole("group", { name: "Filtrar por status" });
      expect(within(filterGroup).getByRole("button", { name: "Todas" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      // Page 1 shows #20 down to #6 (15 orders, descending ID order)
      expect(await screen.findByText("#20")).toBeInTheDocument();
      expect(screen.getByText("#6")).toBeInTheDocument();
      expect(screen.queryByText("#5")).not.toBeInTheDocument();
      expect(screen.getByText("20 ordens")).toBeInTheDocument();

      const mainEl = screen.getByRole("main");
      const cardIds = within(mainEl)
        .getAllByText(/^#\d+$/)
        .map((el) => Number(el.textContent?.slice(1)));
      expect(cardIds).toEqual([20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6]);

      const nav = screen.getByRole("navigation", { name: "Paginação e atualização" });
      expect(within(nav).getByText("Página 1 de 2")).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Anterior" })).toBeDisabled();
      expect(within(nav).getByRole("button", { name: "Próxima" })).toBeEnabled();

      // Navigate to page 2 -> shows #5 down to #1
      await user.click(within(nav).getByRole("button", { name: "Próxima" }));
      expect(await screen.findByText("#5")).toBeInTheDocument();
      expect(screen.getByText("#1")).toBeInTheDocument();
      expect(screen.queryByText("#20")).not.toBeInTheDocument();
      expect(within(nav).getByText("Página 2 de 2")).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Anterior" })).toBeEnabled();
      expect(within(nav).getByRole("button", { name: "Próxima" })).toBeDisabled();

      // Status chip filter resets page to 1 and queries status=completed
      await user.click(within(filterGroup).getByRole("button", { name: "Concluída" }));
      expect(within(filterGroup).getByRole("button", { name: "Concluída" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await waitFor(() => {
        expect(
          fetchMock.mock.calls.some(([req]) =>
            String(req).includes("/api/service-orders?status=completed&page=1&limit=15"),
          ),
        ).toBe(true);
      });

      // Reset to Todas, paginate to 2, then search -> debounces & resets page to 1
      await user.click(within(filterGroup).getByRole("button", { name: "Todas" }));
      await screen.findByText("#20");
      await user.click(within(nav).getByRole("button", { name: "Próxima" }));
      await screen.findByText("#5");

      const searchInput = screen.getByRole("searchbox", { name: "Buscar ordens de serviço" });
      await user.type(searchInput, "Carlos");

      expect(await screen.findByText("1 ordem")).toBeInTheDocument();
      expect(screen.getByText("Carlos Específico")).toBeInTheDocument();
      expect(within(nav).getByText("Página 1 de 1")).toBeInTheDocument();

      // Clear search button restores full list
      await user.click(screen.getByRole("button", { name: "Limpar busca" }));
      expect(await screen.findByText("#20")).toBeInTheDocument();
    });

    it("syncs local page state from clamped server response.page", async () => {
      const user = userEvent.setup();
      let clampToPageOne = false;
      const dataset = makeDataset(20);

      installFetchMock({
        authenticated: true,
        orders: dataset,
        onRequest: (url) => {
          if (url.pathname === "/api/service-orders" && clampToPageOne) {
            // Simulate server clamping page=2 down to page=1 (e.g. orders archived concurrently)
            const firstFive = dataset.slice(0, 5);
            return jsonResponse({
              items: firstFive,
              total: 5,
              page: 1,
              limit: 15,
              totalPages: 1,
              hasNextPage: false,
              hasPrevPage: false,
            } satisfies PortalServiceOrderListResponse);
          }
          return null;
        },
      });

      render(<PortalApp />);
      const nav = await screen.findByRole("navigation", { name: "Paginação e atualização" });
      await screen.findByText("#20");

      await user.click(within(nav).getByRole("button", { name: "Próxima" }));
      expect(await within(nav).findByText("Página 2 de 2")).toBeInTheDocument();

      clampToPageOne = true;
      await user.click(within(nav).getByRole("button", { name: "Atualizar" }));

      expect(await within(nav).findByText("Página 1 de 1")).toBeInTheDocument();
      expect(within(nav).getByRole("button", { name: "Anterior" })).toBeDisabled();
    });
  });

  describe("OrderDetailView & Contact Actions", () => {
    it("displays vehicle, client tel:/wa.me links, diagnosis, grouped services/linked parts/standalone parts, financial summary, and observations", async () => {
      const user = userEvent.setup();
      const detail = makeOrderDetail(42);
      const listOrder = makeListItem(42, {
        vehiclePlate: detail.vehicle.plate,
        vehicleBrand: detail.vehicle.brand,
        vehicleModel: detail.vehicle.model,
        clientName: detail.client.name,
        status: detail.order.status,
        description: detail.order.description,
        totalCents: detail.totals.totalCents,
      });

      installFetchMock({
        authenticated: true,
        orders: [listOrder],
        detailById: { 42: detail },
      });

      render(<PortalApp />);

      const orderButton = await screen.findByRole("button", { name: /#42/i });
      await user.click(orderButton);

      expect(await screen.findByRole("heading", { name: "OS #42" })).toBeInTheDocument();
      expect(screen.getByText("Honda Civic")).toBeInTheDocument();
      expect(screen.getByText("ABC1D23")).toBeInTheDocument();
      expect(screen.getByText("Ano: 2022")).toBeInTheDocument();
      expect(screen.getByText("Cor: Prata")).toBeInTheDocument();
      expect(screen.getByText("Km: 45.200")).toBeInTheDocument();

      // Client info + tel: and wa.me links
      expect(screen.getByText("Mariana Costa")).toBeInTheDocument();
      const telLink = screen.getByRole("link", { name: "Ligar" });
      expect(telLink).toHaveAttribute("href", "tel:11987654321");
      const waLink = screen.getByRole("link", { name: "WhatsApp" });
      expect(waLink).toHaveAttribute("href", "https://wa.me/5511987654321");

      // Request & Diagnosis
      expect(
        screen.getByText("Troca de pastilhas de freio e revisão elétrica"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Pastilhas dianteiras no limite mínimo de segurança."),
      ).toBeInTheDocument();

      // Grouped service + linked part + standalone part
      expect(screen.getByText("1. Substituição de pastilhas dianteiras")).toBeInTheDocument();
      expect(screen.getByText("Jogo de pastilhas cerâmicas")).toBeInTheDocument();
      expect(screen.getByText("Peças avulsas")).toBeInTheDocument();
      expect(screen.getByText("Fluido de freio DOT 4")).toBeInTheDocument();

      // Financial summary & observations
      expect(screen.getByText("R$ 450,00")).toBeInTheDocument();
      expect(screen.getByText("Garantia de 90 dias para mão de obra.")).toBeInTheDocument();

      // Back button returns to list
      const backButtons = screen.getAllByRole("button", { name: "Voltar" });
      expect(backButtons.length).toBeGreaterThanOrEqual(2);
      await user.click(backButtons[0]);
      expect(await screen.findByRole("heading", { name: "Ordens de Serviço" })).toBeInTheDocument();
    });

    it("omits tel: and wa.me links when client has no phone", async () => {
      const user = userEvent.setup();
      const detail = makeOrderDetail(99, {
        client: {
          id: 9,
          name: "Cliente Sem Telefone",
          phone: "",
          document: null,
          email: null,
          notes: null,
          createdAt: "2026-12-01T10:00:00Z",
          updatedAt: "2026-12-01T10:00:00Z",
          archivedAt: null,
        },
      });
      installFetchMock({
        authenticated: true,
        orders: [makeListItem(99, { clientName: "Cliente Sem Telefone" })],
        detailById: { 99: detail },
      });

      render(<PortalApp />);
      await user.click(await screen.findByRole("button", { name: /#99/i }));
      expect(await screen.findByText("Cliente Sem Telefone")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Ligar" })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "WhatsApp" })).not.toBeInTheDocument();
    });
  });

  describe("ShareSheet, WhatsApp Summary & Real jsPDF Generation", () => {
    it("includes location and the warranty warning next to each marked part in both exports", async () => {
      const detail = makeOrderDetail(42);
      detail.items[0].side = "both";
      detail.items[0].position = "front";
      detail.items[1].customerSupplied = true;
      detail.items[1].isUsed = true;
      detail.items[2].isUsed = true;
      const warning = "Esta peça não será coberta pela garantia da oficina.";
      const location = "Ambos os lados · Dianteiro";
      const summary = formatServiceOrderWhatsAppSummary(detail, MOCK_WORKSHOP);

      expect(summary).toContain(location);
      expect(summary).toMatch(
        /Jogo de pastilhas cerâmicas[^\n]*\n\s+\*Aviso de garantia\* \(Peça fornecida pelo cliente · Peça usada\)/,
      );
      expect(summary).toMatch(
        /Fluido de freio DOT 4[^\n]*\n\s+\*Aviso de garantia\* \(Peça usada\)/,
      );
      expect(summary.split(warning)).toHaveLength(3);

      const { file } = generateServiceOrderPdf(detail, MOCK_WORKSHOP);
      const pdf = new TextDecoder("latin1").decode(await file.arrayBuffer());
      expect(pdf).toContain(location);
      expect(pdf.split(warning)).toHaveLength(3);
    });

    it("formats WhatsApp summary accurately via formatServiceOrderWhatsAppSummary", () => {
      const detail = makeOrderDetail(42);
      const summary = formatServiceOrderWhatsAppSummary(detail, MOCK_WORKSHOP);

      expect(summary).toContain("*Horizonte Motors*");
      expect(summary).toContain("*OS #42* — Em andamento");
      expect(summary).toContain("*Cliente:* Mariana Costa");
      expect(summary).toContain("*Veículo:* Honda Civic (ABC1D23) — Ano 2022 • Prata • 45.200 km");
      expect(summary).toMatch(/1\. Substituição de pastilhas dianteiras — R\$\s180,00/);
      expect(summary).toMatch(/\s{3}- 2x Jogo de pastilhas cerâmicas \(R\$\s240,00\)/);
      expect(summary).toContain("Peças avulsas:");
      expect(summary).toMatch(/\s{3}- 1x Fluido de freio DOT 4 \(R\$\s45,00\)/);
      expect(summary).toMatch(/\*Total Geral: R\$\s450,00\*/);
      expect(summary).toContain("*Observações:*\nGarantia de 90 dias para mão de obra.");
    });

    it("generates a real non-empty %PDF- vector file named OS-<id>-<placa>.pdf using the cards (Layout 2) layout by default", async () => {
      const detail = makeOrderDetail(42);
      const generated = generateServiceOrderPdf(detail, MOCK_WORKSHOP);

      expect(DEFAULT_MOBILE_PDF_LAYOUT).toBe("cards");
      expect(generated.layout).toBe("cards");
      expect(buildPdfFilename(detail)).toBe("OS-42-ABC1D23.pdf");
      expect(generated.filename).toBe("OS-42-ABC1D23.pdf");
      expect(generated.file).toBeInstanceOf(File);
      expect(generated.file.name).toBe("OS-42-ABC1D23.pdf");
      expect(generated.file.type).toBe("application/pdf");
      expect(generated.file.size).toBeGreaterThan(500);

      const buffer = await generated.file.arrayBuffer();
      const pdfBytes = new Uint8Array(buffer);
      const header = new TextDecoder("ascii").decode(pdfBytes.slice(0, 5));
      expect(header).toBe("%PDF-");

      // Verify distinctive Layout 2 (Cartões / WhatsApp) markers are rendered in the PDF stream
      const rawText = new TextDecoder("latin1").decode(pdfBytes);
      expect(rawText).toContain("Total do servi");
      expect(rawText).toContain("TOTAL GERAL");
      expect(rawText).toContain("Documento digital");
    });

    it("handles Compartilhar Resumo: navigator.share happy path, AbortError benign cancel, non-AbortError fallback, WhatsApp link, and copy", async () => {
      const user = userEvent.setup();
      const detail = makeOrderDetail(42);
      installFetchMock({
        authenticated: true,
        orders: [makeListItem(42, { clientName: detail.client.name })],
        detailById: { 42: detail },
      });

      const shareSpy = vi.fn().mockResolvedValue(undefined);
      const writeTextSpy = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "share", { configurable: true, value: shareSpy });
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: { writeText: writeTextSpy },
      });

      render(<PortalApp />);
      await user.click(await screen.findByRole("button", { name: /#42/i }));
      await user.click(await screen.findByRole("button", { name: "Compartilhar OS" }));

      const dialog = await screen.findByRole("dialog", { name: /Compartilhar OS #42/i });

      // Happy path navigator.share({ title, text })
      await user.click(within(dialog).getByRole("button", { name: "Compartilhar Resumo" }));
      expect(shareSpy).toHaveBeenCalledTimes(1);
      expect(shareSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          title: expect.stringContaining("OS #42"),
          text: expect.stringMatching(/\*Total Geral: R\$\s450,00\*/),
        }),
      );
      expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();

      // AbortError is benign cancel (no fallback status alert)
      const abortErr = new Error("User canceled");
      abortErr.name = "AbortError";
      shareSpy.mockRejectedValueOnce(abortErr);
      await user.click(within(dialog).getByRole("button", { name: "Compartilhar Resumo" }));
      await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(2));
      expect(within(dialog).queryByRole("status")).not.toBeInTheDocument();

      // Non-AbortError shows fallback guidance
      const notAllowed = new Error("Not allowed");
      notAllowed.name = "NotAllowedError";
      shareSpy.mockRejectedValueOnce(notAllowed);
      await user.click(within(dialog).getByRole("button", { name: "Compartilhar Resumo" }));
      expect(await within(dialog).findByRole("status")).toHaveTextContent(
        /Compartilhamento nativo indisponível/i,
      );

      // Abrir no WhatsApp link has encoded summary
      const waFallback = within(dialog).getByRole("link", { name: "Abrir no WhatsApp" });
      const href = waFallback.getAttribute("href") ?? "";
      expect(href.startsWith("https://wa.me/?text=")).toBe(true);
      expect(decodeURIComponent(href.replace("https://wa.me/?text=", ""))).toContain("*OS #42*");

      // Copiar resumo copies summary to clipboard
      await user.click(within(dialog).getByRole("button", { name: "Copiar resumo" }));
      expect(writeTextSpy).toHaveBeenCalledTimes(1);
      expect(writeTextSpy.mock.calls[0]?.[0]).toMatch(/\*Total Geral: R\$\s450,00\*/);
      expect(await within(dialog).findByRole("status")).toHaveTextContent(
        "Resumo copiado para a área de transferência.",
      );
    });

    it("handles Compartilhar PDF via navigator.share({ files }) when canShare is true, and falls back to download when canShare is false or share fails", async () => {
      const user = userEvent.setup();
      const detail = makeOrderDetail(42);
      installFetchMock({
        authenticated: true,
        orders: [makeListItem(42, { clientName: detail.client.name })],
        detailById: { 42: detail },
      });

      const createObjectUrlSpy = vi.fn(() => "blob:mock-pdf-url");
      const revokeObjectUrlSpy = vi.fn();
      vi.spyOn(URL, "createObjectURL").mockImplementation(createObjectUrlSpy);
      vi.spyOn(URL, "revokeObjectURL").mockImplementation(revokeObjectUrlSpy);

      const anchorClickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, "click")
        .mockImplementation(() => {});

      const shareSpy = vi.fn().mockResolvedValue(undefined);
      const canShareSpy = vi.fn().mockReturnValue(true);
      Object.defineProperty(navigator, "share", { configurable: true, value: shareSpy });
      Object.defineProperty(navigator, "canShare", { configurable: true, value: canShareSpy });

      render(<PortalApp />);
      await user.click(await screen.findByRole("button", { name: /#42/i }));
      await user.click(await screen.findByRole("button", { name: "Compartilhar OS" }));

      const dialog = await screen.findByRole("dialog", { name: /Compartilhar OS #42/i });

      // 1. Happy path with canShare({ files }) === true
      await user.click(within(dialog).getByRole("button", { name: "Compartilhar PDF" }));
      await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
      const shareArg = shareSpy.mock.calls[0]?.[0] as { files: File[]; title: string };
      expect(shareArg.title).toContain("OS #42");
      expect(shareArg.files).toHaveLength(1);
      expect(shareArg.files[0]?.name).toBe("OS-42-ABC1D23.pdf");
      expect(shareArg.files[0]?.type).toBe("application/pdf");
      expect(createObjectUrlSpy).not.toHaveBeenCalled();

      // 2. AbortError on PDF share is benign cancel (no download fallback)
      const abortErr = new Error("Canceled");
      abortErr.name = "AbortError";
      shareSpy.mockRejectedValueOnce(abortErr);
      await user.click(within(dialog).getByRole("button", { name: "Compartilhar PDF" }));
      await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(2));
      expect(createObjectUrlSpy).not.toHaveBeenCalled();

      // 3. Non-AbortError from navigator.share triggers automatic download fallback
      const notAllowed = new Error("Not allowed");
      notAllowed.name = "NotAllowedError";
      shareSpy.mockRejectedValueOnce(notAllowed);
      await user.click(within(dialog).getByRole("button", { name: "Compartilhar PDF" }));
      expect(await within(dialog).findByRole("status")).toHaveTextContent(
        "Download de OS-42-ABC1D23.pdf iniciado.",
      );
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);

      // 4. canShare({ files }) === false triggers automatic download fallback directly
      canShareSpy.mockReturnValue(false);
      await user.click(within(dialog).getByRole("button", { name: "Compartilhar PDF" }));
      await waitFor(() => expect(createObjectUrlSpy).toHaveBeenCalledTimes(2));
      expect(anchorClickSpy).toHaveBeenCalledTimes(2);
      expect(shareSpy).toHaveBeenCalledTimes(3);

      // Escape closes the ShareSheet
      fireEvent.keyDown(window, { key: "Escape" });
      expect(
        screen.queryByRole("dialog", { name: /Compartilhar OS #42/i }),
      ).not.toBeInTheDocument();
    });
  });
});
