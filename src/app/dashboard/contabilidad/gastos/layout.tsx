import { FeatureGate } from "@/components/crm/feature-gate";

// Only for clinics with this feature switched on (Plataforma → Funciones).
export default function ContabilidadGastosLayout({ children }: LayoutProps<"/dashboard/contabilidad/gastos">) {
  return <FeatureGate feature="accounting">{children}</FeatureGate>;
}
