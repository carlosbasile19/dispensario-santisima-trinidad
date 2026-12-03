import { FeatureGate } from "@/components/crm/feature-gate";

// Only for clinics with this feature switched on (Plataforma → Funciones).
export default function WhatsappLayout({ children }: LayoutProps<"/dashboard/whatsapp">) {
  return <FeatureGate feature="whatsapp">{children}</FeatureGate>;
}
