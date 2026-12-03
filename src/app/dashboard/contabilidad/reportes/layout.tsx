import { FeatureGate } from "@/components/crm/feature-gate";

// Only for clinics with this feature switched on (Plataforma → Funciones).
export default function ContabilidadReportesLayout({ children }: LayoutProps<"/dashboard/contabilidad/reportes">) {
  return <FeatureGate feature="accounting">{children}</FeatureGate>;
}
