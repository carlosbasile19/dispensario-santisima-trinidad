import Link from "next/link";

import type { Feature } from "@/lib/crm/features";
import { getViewer } from "@/lib/crm/viewer";

const TABS: readonly { href: string; label: string; key: "cobros" | "reportes" | "gastos" | "tarifas"; feature?: Feature }[] = [
  { href: "/dashboard/contabilidad", label: "Cobros y tasa BCV", key: "cobros" },
  { href: "/dashboard/contabilidad/reportes", label: "Reportes", key: "reportes", feature: "accounting" },
  { href: "/dashboard/contabilidad/gastos", label: "Gastos", key: "gastos", feature: "accounting" },
  { href: "/dashboard/contabilidad/tarifas", label: "Tarifas", key: "tarifas" },
];

// Payments and prices are part of every clinic; reports and expenses only of
// those with "Gastos y reportes" switched on.
export async function AccountingTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  const viewer = await getViewer();
  return (
    <nav aria-label="Contabilidad" className="flex gap-1 overflow-x-auto border-b border-line whitespace-nowrap">
      {TABS.filter((tab) => !tab.feature || viewer.has(tab.feature)).map((tab) => (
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
