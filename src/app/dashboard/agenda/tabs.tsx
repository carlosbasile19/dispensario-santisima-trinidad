import Link from "next/link";

import type { Viewer } from "@/lib/crm/viewer";

type TabKey = "citas" | "calendarios";

// Calendarios lives under Agenda, not in the sidebar: the day's visits and
// the calendars patients book them from are one section. Without online
// booking (Plataforma → Funciones) Agenda has nothing else, so no tabs.
export function AgendaTabs({ active, viewer }: { active: TabKey; viewer: Viewer }) {
  if (!viewer.has("booking")) return null;
  const own = viewer.permissions.schedule === "own";
  const tabs: { href: string; label: string; key: TabKey }[] = [
    { href: "/dashboard/agenda", label: "Citas", key: "citas" },
    { href: "/dashboard/calendarios", label: own ? "Mi calendario" : "Calendarios", key: "calendarios" },
  ];
  return (
    <nav aria-label="Agenda" className="flex gap-1 overflow-x-auto border-b border-line whitespace-nowrap">
      {tabs.map((tab) => (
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
