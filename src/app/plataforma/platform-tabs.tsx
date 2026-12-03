"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Icon, type IconName } from "@/components/crm/icons";

const TABS: { href: string; label: string; icon: IconName }[] = [
  { href: "/plataforma", label: "Clínicas", icon: "building" },
  { href: "/plataforma/equipo", label: "Equipo de plataforma", icon: "shield" },
];

/** The two sections of the platform layer, in its top bar. */
export function PlatformTabs() {
  const pathname = usePathname();
  const isActive = (href: string) =>
    href === "/plataforma" ? !pathname.startsWith("/plataforma/equipo") : pathname.startsWith(href);

  return (
    <nav aria-label="Plataforma" className="flex gap-1 overflow-x-auto whitespace-nowrap">
      {TABS.map((tab) => {
        const active = isActive(tab.href);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`-mb-px inline-flex h-11 items-center gap-2 border-b-2 px-3 text-sm sm:h-14 ${
              active ? "border-teal font-medium text-navy" : "border-transparent text-muted hover:text-navy"
            }`}
          >
            <Icon name={tab.icon} className={`size-[18px] ${active ? "text-teal" : ""}`} />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
