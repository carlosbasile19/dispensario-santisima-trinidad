import { FeatureGate } from "@/components/crm/feature-gate";

// Only for clinics with this feature switched on (Plataforma → Funciones).
export default function LeadsLayout({ children }: LayoutProps<"/dashboard/leads">) {
  return <FeatureGate feature="leads">{children}</FeatureGate>;
}
