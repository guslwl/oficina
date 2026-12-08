import { Check, Copy, FileText, MessageCircle, Share2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { formatPlate } from "../../utils/format";
import { generateServiceOrderPdf } from "../pdfGenerator";
import { buildWhatsAppShareUrl, formatServiceOrderWhatsAppSummary } from "../shareSummary";
import type { ServiceOrderDetail, WorkshopSettings } from "../types";

export interface ShareSheetProps {
  open: boolean;
  detail: ServiceOrderDetail;
  workshop: WorkshopSettings | null;
  onClose: () => void;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

export function ShareSheet({ open, detail, workshop, onClose }: ShareSheetProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [sharingPdf, setSharingPdf] = useState(false);

  useEffect(() => {
    if (!open) {
      setFeedback(null);
      setCopied(false);
      setSharingPdf(false);
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const summary = formatServiceOrderWhatsAppSummary(detail, workshop);
  const shareTitle = `OS #${detail.order.id} — ${detail.vehicle.brand} ${detail.vehicle.model} (${formatPlate(detail.vehicle.plate)})`;
  const whatsappUrl = buildWhatsAppShareUrl(summary);

  async function handleShareSummary() {
    setFeedback(null);
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: shareTitle,
          text: summary,
        });
        return;
      } catch (err) {
        if (isAbortError(err)) {
          return;
        }
        setFeedback(
          "Compartilhamento nativo indisponível neste navegador. Use Abrir no WhatsApp ou Copiar resumo abaixo.",
        );
        return;
      }
    }

    setFeedback(
      "Compartilhamento nativo indisponível neste navegador. Use Abrir no WhatsApp ou Copiar resumo abaixo.",
    );
  }

  async function handleCopySummary() {
    setFeedback(null);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(summary);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = summary;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setCopied(true);
      setFeedback("Resumo copiado para a área de transferência.");
    } catch {
      setFeedback("Não foi possível copiar o resumo automaticamente.");
    }
  }

  async function handleSharePdf() {
    if (sharingPdf) {
      return;
    }
    setSharingPdf(true);
    setFeedback(null);

    try {
      const { blob, file, filename } = generateServiceOrderPdf(detail, workshop);
      const canShareFiles =
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] });

      if (canShareFiles) {
        try {
          await navigator.share({
            files: [file],
            title: shareTitle,
          });
          return;
        } catch (err) {
          if (isAbortError(err)) {
            return;
          }
          triggerBlobDownload(blob, filename);
          setFeedback(`Download de ${filename} iniciado.`);
          return;
        }
      }

      triggerBlobDownload(blob, filename);
      setFeedback(`Download de ${filename} iniciado.`);
    } catch {
      setFeedback("Não foi possível gerar o PDF desta Ordem de Serviço.");
    } finally {
      setSharingPdf(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-sheet-title"
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
    >
      <div
        aria-hidden="true"
        data-testid="share-sheet-backdrop"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
      />
      <div className="relative z-10 w-full max-w-lg rounded-t-3xl border border-slate-200 bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 id="share-sheet-title" className="text-base font-bold text-slate-900">
              Compartilhar OS #{detail.order.id}
            </h2>
            <p className="text-xs text-slate-500">
              {detail.vehicle.brand} {detail.vehicle.model} • {formatPlate(detail.vehicle.plate)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {feedback ? (
          <div
            role="status"
            className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2.5 text-xs font-medium text-blue-900"
          >
            {feedback}
          </div>
        ) : null}

        <div className="space-y-3">
          <div className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <button
              type="button"
              onClick={() => void handleShareSummary()}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 active:bg-blue-800 cursor-pointer"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
              <span>Compartilhar Resumo</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                <span>Abrir no WhatsApp</span>
              </a>

              <button
                type="button"
                onClick={() => void handleCopySummary()}
                className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                {copied ? (
                  <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                ) : (
                  <Copy className="h-4 w-4" aria-hidden="true" />
                )}
                <span>{copied ? "Resumo copiado" : "Copiar resumo"}</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            disabled={sharingPdf}
            onClick={() => void handleSharePdf()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-900 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-60 cursor-pointer"
          >
            <FileText className="h-4 w-4 text-blue-600" aria-hidden="true" />
            <span>{sharingPdf ? "Gerando PDF..." : "Compartilhar PDF"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
