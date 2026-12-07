import { Printer } from "lucide-react";
import type { ServiceOrderDetail } from "../../types/serviceOrder";
import type { WorkshopSettings } from "../../types/settings";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { ServiceOrderPrintView } from "./ServiceOrderPrintView";

export interface ServiceOrderPrintModalProps {
  detail: ServiceOrderDetail | null;
  workshop: WorkshopSettings;
  onClose: () => void;
}

export function ServiceOrderPrintModal({ detail, workshop, onClose }: ServiceOrderPrintModalProps) {
  return (
    <Modal
      open={detail !== null}
      onClose={onClose}
      title={
        detail ? `Visualização de Impressão — OS #${detail.order.id}` : "Visualização de Impressão"
      }
      description="Confira os dados da Ordem de Serviço antes de imprimir ou salvar como PDF."
      size="xl"
      className="no-print print:hidden"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Fechar
          </Button>
          <Button
            variant="primary"
            icon={<Printer className="h-4 w-4" />}
            onClick={() => window.print()}
          >
            Imprimir / Salvar PDF
          </Button>
        </>
      }
    >
      {detail ? <ServiceOrderPrintView detail={detail} workshop={workshop} /> : null}
    </Modal>
  );
}
