import { Badge } from "@/components/crm/ui";

/** Where a clinic stands: the main one, an active partner, or suspended. */
export function ClinicBadge({ clinic }: { clinic: { status: string; is_primary: boolean } }) {
  if (clinic.status !== "active") return <Badge tone="coral">Suspendida</Badge>;
  return clinic.is_primary ? <Badge tone="solid">Principal</Badge> : <Badge tone="teal">Aliada · activa</Badge>;
}
