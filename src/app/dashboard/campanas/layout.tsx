import { FeatureGate } from "@/components/crm/feature-gate";

// Only for clinics with this feature switched on (Plataforma → Funciones).
export default function CampanasLayout({ children }: LayoutProps<"/dashboard/campanas">) {
  return <FeatureGate feature="campaigns">{children}</FeatureGate>;
}
