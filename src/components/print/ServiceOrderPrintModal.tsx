import { AlertCircle, AlertTriangle, Printer } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { ServiceOrderDetail } from "../../types/serviceOrder";
import type { WorkshopSettings } from "../../types/settings";
import { formatPlate } from "../../utils/format";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import {
  DEFAULT_PRINT_LAYOUT,
  PRINT_LAYOUT_OPTIONS,
  type ServiceOrderPrintLayout,
} from "./printLayout";
import { ServiceOrderPrintView } from "./ServiceOrderPrintView";

export interface ServiceOrderPrintModalProps {
  detail: ServiceOrderDetail | null;
  workshop: WorkshopSettings;
  onClose: () => void;
  onOpenSettings?: () => void;
  layout?: ServiceOrderPrintLayout;
  onLayoutChange?: (layout: ServiceOrderPrintLayout) => void;
  printedAt?: Date;
  onRefreshPrintedAt?: () => void;
}

type PrintState = "idle" | "printing" | "printed";

function buildPrintDocumentTitle(detail: ServiceOrderDetail): string {
  return `OS-${detail.order.id}-${formatPlate(detail.vehicle.plate)}`;
}

function getMissingWorkshopFields(workshop: WorkshopSettings): string[] {
  const missing: string[] = [];
  if (!workshop.legalName.trim()) {
    missing.push("Razão Social");
  }
  if (!workshop.cnpj.trim()) {
    missing.push("CNPJ");
  }
  if (!workshop.phone.trim()) {
    missing.push("Telefone");
  }
  if (!workshop.address.trim()) {
    missing.push("Endereço");
  }
  return missing;
}

export function ServiceOrderPrintModal({
  detail,
  workshop,
  onClose,
  onOpenSettings,
  layout,
  onLayoutChange,
  printedAt,
  onRefreshPrintedAt,
}: ServiceOrderPrintModalProps) {
  const [printState, setPrintState] = useState<PrintState>("idle");
  const [printError, setPrintError] = useState<string | null>(null);
  const [internalLayout, setInternalLayout] =
    useState<ServiceOrderPrintLayout>(DEFAULT_PRINT_LAYOUT);
  const [internalPrintedAt, setInternalPrintedAt] = useState<Date>(() => new Date());
  const previousTitleRef = useRef<string | null>(null);
  const onRefreshPrintedAtRef = useRef(onRefreshPrintedAt);

  onRefreshPrintedAtRef.current = onRefreshPrintedAt;

  const activeLayout = layout ?? internalLayout;
  const activePrintedAt = printedAt ?? internalPrintedAt;
  const activeOption =
    PRINT_LAYOUT_OPTIONS.find((opt) => opt.id === activeLayout) ?? PRINT_LAYOUT_OPTIONS[0];

  function handleSelectLayout(next: ServiceOrderPrintLayout) {
    if (onLayoutChange) {
      onLayoutChange(next);
    } else {
      setInternalLayout(next);
    }
  }

  function refreshTimestamp() {
    if (onRefreshPrintedAtRef.current) {
      onRefreshPrintedAtRef.current();
    } else {
      setInternalPrintedAt(new Date());
    }
  }

  useEffect(() => {
    setPrintState("idle");
    setPrintError(null);
    if (!detail) {
      return;
    }

    if (onRefreshPrintedAtRef.current) {
      onRefreshPrintedAtRef.current();
    } else {
      setInternalPrintedAt(new Date());
    }

    const printTitle = buildPrintDocumentTitle(detail);
    if (previousTitleRef.current === null) {
      previousTitleRef.current = document.title;
    }
    document.title = printTitle;

    const handleBeforePrint = () => {
      setPrintError(null);
      setPrintState("printing");
      if (onRefreshPrintedAtRef.current) {
        onRefreshPrintedAtRef.current();
      } else {
        setInternalPrintedAt(new Date());
      }
      if (previousTitleRef.current === null) {
        previousTitleRef.current = document.title;
      }
      document.title = printTitle;
    };

    const handleAfterPrint = () => {
      setPrintState("printed");
      if (previousTitleRef.current !== null) {
        document.title = previousTitleRef.current;
      }
    };

    window.addEventListener("beforeprint", handleBeforePrint);
    window.addEventListener("afterprint", handleAfterPrint);

    return () => {
      window.removeEventListener("beforeprint", handleBeforePrint);
      window.removeEventListener("afterprint", handleAfterPrint);
      if (previousTitleRef.current !== null) {
        document.title = previousTitleRef.current;
        previousTitleRef.current = null;
      }
    };
  }, [detail]);

  function handlePrint() {
    if (!detail) {
      return;
    }

    flushSync(() => {
      setPrintError(null);
      setPrintState("printing");
      refreshTimestamp();
    });

    if (previousTitleRef.current === null) {
      previousTitleRef.current = document.title;
    }
    document.title = buildPrintDocumentTitle(detail);

    let beforePrintFired = false;
    let afterPrintFired = false;
    let printFailed = false;

    const trackBefore = () => {
      beforePrintFired = true;
    };
    const trackAfter = () => {
      afterPrintFired = true;
    };

    window.addEventListener("beforeprint", trackBefore);
    window.addEventListener("afterprint", trackAfter);

    try {
      if (typeof window.print !== "function") {
        throw new Error("window.print indisponível");
      }
      window.print();
    } catch {
      printFailed = true;
      setPrintState("idle");
      setPrintError(
        "Não foi possível abrir o diálogo de impressão neste ambiente. Verifique se há uma impressora ou driver PDF configurado e tente novamente.",
      );
    } finally {
      window.removeEventListener("beforeprint", trackBefore);
      window.removeEventListener("afterprint", trackAfter);
      if (!printFailed && !beforePrintFired && !afterPrintFired) {
        setPrintState("idle");
      }
    }
  }

  const missingFields = detail ? getMissingWorkshopFields(workshop) : [];
  const missingLegalName = !workshop.legalName.trim();

  return (
    <Modal
      open={detail !== null}
      onClose={onClose}
      title={
        detail ? `Visualização de Impressão — OS #${detail.order.id}` : "Visualização de Impressão"
      }
      description="Escolha o modelo e confira os dados da Ordem de Serviço antes de imprimir ou salvar como PDF."
      size="xl"
      className="no-print print:hidden"
      footer={
        <>
          {printState !== "idle" ? (
            <span
              role="status"
              aria-live="polite"
              className="no-print mr-auto text-xs text-slate-600"
            >
              {printState === "printing"
                ? "Preparando diálogo de impressão..."
                : "Diálogo de impressão concluído."}
            </span>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            Fechar
          </Button>
          <Button
            variant="primary"
            loading={printState === "printing"}
            icon={<Printer className="h-4 w-4" />}
            onClick={handlePrint}
          >
            Imprimir / Salvar PDF
          </Button>
        </>
      }
    >
      {detail && missingFields.length > 0 ? (
        <div
          role="alert"
          className="no-print mb-4 flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                {missingLegalName
                  ? "Dados da oficina não configurados para o cabeçalho."
                  : "Dados da oficina incompletos para o cabeçalho."}
              </p>
              <p className="mt-0.5 text-xs text-amber-900">
                Campos ausentes: {missingFields.join(", ")}. O documento impresso omitirá os dados
                não preenchidos.
              </p>
            </div>
          </div>
          {onOpenSettings ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={onOpenSettings}
              className="shrink-0 border-amber-300 bg-white text-amber-950 hover:bg-amber-100"
            >
              Configurar dados da oficina
            </Button>
          ) : null}
        </div>
      ) : null}

      {printError ? (
        <div
          role="alert"
          className="no-print mb-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
          <p>{printError}</p>
        </div>
      ) : null}

      {detail ? (
        <div className="no-print mb-4 flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-700">Modelo da OS:</span>
            <div
              role="radiogroup"
              aria-label="Modelo de layout de impressão"
              className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
            >
              {PRINT_LAYOUT_OPTIONS.map((option) => {
                const isSelected = activeLayout === option.id;
                return (
                  <label
                    key={option.id}
                    className={`cursor-pointer rounded-md px-2.5 py-1 text-xs font-semibold transition focus-within:ring-2 focus-within:ring-slate-900 focus-within:ring-offset-1 ${
                      isSelected
                        ? "bg-blue-600 text-[#fff] shadow-xs"
                        : "bg-transparent text-slate-700 hover:bg-white hover:text-slate-900"
                    }`}
                  >
                    <input
                      type="radio"
                      name="service-order-print-layout"
                      value={option.id}
                      checked={isSelected}
                      onChange={() => handleSelectLayout(option.id)}
                      className="sr-only"
                    />
                    <span>{option.label}</span>
                  </label>
                );
              })}
            </div>
          </div>
          <p className="text-xs text-slate-600">{activeOption.shortDescription}</p>
        </div>
      ) : null}

      {detail ? (
        <div className="rounded-lg bg-slate-200/80 p-3 sm:p-6">
          <div className="print-colors mx-auto w-[210mm] max-w-full shadow-md">
            <ServiceOrderPrintView
              detail={detail}
              workshop={workshop}
              headingLevel="h2"
              layout={activeLayout}
              printedAt={activePrintedAt}
            />
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
