import { FeatureGate } from "@/components/crm/feature-gate";

// Only for clinics with this feature switched on (Plataforma → Funciones).
export default function LaboratorioLayout({ children }: LayoutProps<"/dashboard/laboratorio">) {
  return <FeatureGate feature="lab">{children}</FeatureGate>;
}
