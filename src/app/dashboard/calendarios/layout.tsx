import { FeatureGate } from "@/components/crm/feature-gate";

// Only for clinics with this feature switched on (Plataforma → Funciones).
export default function CalendariosLayout({ children }: LayoutProps<"/dashboard/calendarios">) {
  return <FeatureGate feature="booking">{children}</FeatureGate>;
}
