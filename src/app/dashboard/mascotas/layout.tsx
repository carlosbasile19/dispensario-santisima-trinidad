import { FeatureGate } from "@/components/crm/feature-gate";

// Pets come for blood tests: Mascotas is on with the laboratory (Plataforma → Funciones).
export default function MascotasLayout({ children }: LayoutProps<"/dashboard/mascotas">) {
  return <FeatureGate feature="lab">{children}</FeatureGate>;
}
