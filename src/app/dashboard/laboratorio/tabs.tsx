import Link from "next/link";

import { getViewer } from "@/lib/crm/viewer";

type TabKey = "informes" | "presupuesto" | "precios" | "promociones";

const TABS: readonly { href: string; label: string; key: TabKey; adminOnly?: boolean }[] = [
  { href: "/dashboard/laboratorio", label: "Informes", key: "informes" },
  { href: "/dashboard/laboratorio/presupuesto", label: "Presupuesto", key: "presupuesto" },
  { href: "/dashboard/laboratorio/presupuesto/precios", label: "Precios", key: "precios", adminOnly: true },
  { href: "/dashboard/laboratorio/presupuesto/promociones", label: "Promociones", key: "promociones", adminOnly: true },
];

// Everyone prepares reports and quotes; the price list and the promotions
// are for those who keep the clinic's prices (Contabilidad).
export async function LabTabs({ active }: { active: TabKey }) {
  const viewer = await getViewer();
  return (
    <nav aria-label="Laboratorio" className="flex gap-1 overflow-x-auto border-b border-line whitespace-nowrap">
      {TABS.filter((tab) => !tab.adminOnly || viewer.permissions.accounting).map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === active ? "page" : undefined}
          className={`-mb-px border-b-2 px-3 py-2.5 text-sm ${
            tab.key === active ? "border-teal font-medium text-navy" : "border-transparent text-muted hover:text-navy"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
