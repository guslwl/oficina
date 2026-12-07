import type { HTMLAttributes, ReactNode } from "react";
import type { ServiceOrderStatus } from "../../types/serviceOrder";

export type BadgeVariant = "neutral" | "info" | "indigo" | "warning" | "success" | "danger";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: "bg-slate-100 text-slate-700 border-slate-200",
  info: "bg-blue-50 text-blue-700 border-blue-200",
  indigo: "bg-indigo-50 text-indigo-700 border-indigo-200",
  warning: "bg-amber-50 text-amber-800 border-amber-200",
  success: "bg-emerald-50 text-emerald-700 border-emerald-200",
  danger: "bg-red-50 text-red-700 border-red-200",
};

export const STATUS_LABELS: Record<ServiceOrderStatus, string> = {
  open: "Aberta",
  in_progress: "Em andamento",
  waiting_parts: "Aguardando peças",
  completed: "Concluída",
  canceled: "Cancelada",
};

export const STATUS_BADGE_VARIANT: Record<ServiceOrderStatus, BadgeVariant> = {
  open: "info",
  in_progress: "indigo",
  waiting_parts: "warning",
  completed: "success",
  canceled: "danger",
};

export function Badge({ variant = "neutral", children, className = "", ...rest }: BadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap ${VARIANT_CLASSES[variant]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </span>
  );
}

export function ServiceOrderStatusBadge({ status }: { status: ServiceOrderStatus }) {
  return <Badge variant={STATUS_BADGE_VARIANT[status]}>{STATUS_LABELS[status]}</Badge>;
}
