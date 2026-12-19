import Link from "next/link";
import Image from "next/image";
import type { ReactNode } from "react";

import { ROLE_INFO, type Role } from "@/lib/crm/roles";
import { canOptimizeAvatar } from "@/lib/avatar-image";
import { Icon, type IconName } from "./icons";

// Building blocks of the admin platform. Same palette and type as the public
// site (navy, teal, cream, Newsreader for titles), tuned for dense data.

// Pages render their header and the frame of each card from the signed-in
// viewer, which every route's App Shell already has. Anything that reads the
// database, the clinic clock or the URL streams into its own <Suspense>, with
// one of the skeletons at the end of this file as its fallback, so dashboard
// navigations paint at once. Text props take a node so a fallback can pass a
// <Skeleton /> in place of a value.

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        {eyebrow && <p className="mb-2 text-[12px] tracking-[0.14em] text-teal uppercase">{eyebrow}</p>}
        <h1 className="font-serif text-[clamp(28px,3.2vw,40px)] leading-[1.08] tracking-[-0.01em] text-balance">
          {title}
        </h1>
        {description && <p className="mt-2 max-w-[62ch] text-[15px] text-muted">{description}</p>}
      </div>
      {/* On a phone the action links share the full width, so each is an easy target. */}
      {actions && (
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>a]:flex-1 max-sm:[&>a]:justify-center">{actions}</div>
      )}
    </header>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-line bg-white ${className}`}>{children}</section>;
}

export function CardHeader({ title, hint, action }: { title: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-line px-4 py-4 sm:px-5">
      <div className="min-w-0">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

/** One key figure of a page (Inicio, Contabilidad). */
export type Stat = {
  label: string;
  value: string;
  hint: string;
  /** The figure is missing and someone has to act (a BCV rate not loaded yet). */
  alert?: boolean;
};

// Columns for each number of figures, so the row is always full.
// On a phone the figures go two to a row; an odd last one takes the whole row.
const ODD_LAST = "max-sm:[&>section:last-of-type]:col-span-2";
const STAT_COLUMNS: Record<number, string> = {
  2: "grid-cols-2",
  3: `grid-cols-2 sm:grid-cols-3 ${ODD_LAST}`,
  4: "grid-cols-2 xl:grid-cols-4",
  5: `grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 ${ODD_LAST}`,
};

function StatCard({ label, value, hint, alert }: { label: string; value: ReactNode; hint: ReactNode; alert?: boolean }) {
  return (
    <Card className="min-w-0 px-4 py-3.5 sm:px-5 sm:py-4">
      <p className="text-[12px] tracking-[0.04em] text-stone uppercase">{label}</p>
      <p className={`mt-1.5 text-lg sm:text-xl ${alert ? "font-medium text-[#b03a36]" : "font-mono"}`}>{value}</p>
      <p className="mt-1 text-[13px] text-muted">{hint}</p>
    </Card>
  );
}

/** A page's key figures as a row of cards that always spans the page. */
export function StatGrid({ stats }: { stats: Stat[] }) {
  return (
    <div className={`grid gap-3 sm:gap-4 ${STAT_COLUMNS[stats.length] ?? STAT_COLUMNS[4]}`}>
      {stats.map((stat) => (
        <StatCard key={stat.label} {...stat} />
      ))}
    </div>
  );
}

/** A StatGrid before its figures arrive: the same labelled cards, with the figures loading. */
export function StatGridSkeleton({ labels }: { labels: readonly string[] }) {
  return (
    <div aria-busy="true" className={`grid gap-3 sm:gap-4 ${STAT_COLUMNS[labels.length] ?? STAT_COLUMNS[4]}`}>
      <Busy />
      {labels.map((label) => (
        <StatCard key={label} label={label} value={<Skeleton className="w-20" />} hint={<Skeleton className="w-32" />} />
      ))}
    </div>
  );
}

/** Stands in for a list that has no records yet. */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: IconName;
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-5 py-14 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-frost text-navy">
        <Icon name={icon} className="size-5" />
      </span>
      <p className="mt-4 text-[15px] font-medium">{title}</p>
      <p className="mt-1 max-w-[46ch] text-sm text-muted">{children}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

type Tone = "neutral" | "navy" | "teal" | "solid" | "coral" | "outline";
const TONES: Record<Tone, string> = {
  neutral: "bg-sand text-ink",
  navy: "bg-frost text-navy",
  teal: "bg-mint/30 text-[#135c62]",
  solid: "bg-teal text-white",
  coral: "bg-coral/10 text-[#b03a36]",
  outline: "border border-outline text-stone",
};

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span className={`inline-flex h-6 items-center rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap ${TONES[tone]}`}>
      {children}
    </span>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  const tone: Tone = role === "admin" ? "solid" : role === "director" ? "teal" : role === "doctor" ? "navy" : "neutral";
  return <Badge tone={tone}>{ROLE_INFO[role].label}</Badge>;
}

/** Profile photo when the member uploaded one, otherwise their initials. */
export function Avatar({
  name,
  src,
  size = "md",
}: {
  name: string;
  src?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const initials = name
    .replace(/^(Dr\.|Dra\.|Lcda\.|Lcdo\.)\s+/, "")
    .split(" ")
    .slice(0, 2)
    .map((part) => part[0])
    .join("");
  const dims =
    size === "lg" ? "size-14 text-lg" : size === "sm" ? "size-7 text-[11px]" : size === "xs" ? "size-5 text-[9px]" : "size-9 text-[13px]";
  const pixels = size === "lg" ? 56 : size === "sm" ? 28 : size === "xs" ? 20 : 36;
  if (src) {
    return (
      <Image src={src} unoptimized={!canOptimizeAvatar(src)} alt="" aria-hidden="true" width={pixels} height={pixels} sizes={`${pixels}px`} className={`shrink-0 rounded-full bg-frost object-cover ${dims}`} />
    );
  }
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full bg-frost font-medium text-navy ${dims}`}>
      {initials}
    </span>
  );
}

/** Full-page state for a section the current role cannot open. */
export function NoAccess({ role, section, note }: { role: Role; section: string; /** Why, when it is not the role. */ note?: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-24 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-sand text-stone">
        <Icon name="lock" className="size-5" />
      </span>
      <h1 className="mt-5 font-serif text-3xl">Sin acceso a {section}</h1>
      <p className="mt-3 text-[15px] text-muted">
        {note ?? (
          <>
            Tu perfil de {ROLE_INFO[role].label.toLowerCase()} no incluye esta sección. Si la necesitas, pídele
            acceso a un administrador.
          </>
        )}
      </p>
      <Link href="/dashboard" className="mt-6 text-sm font-medium text-teal hover:text-navy">
        Volver al inicio
      </Link>
    </div>
  );
}

/** Why a member who is not a platform administrator cannot open Leads or Campañas (PLATFORM_ONLY). */
export const PLATFORM_ONLY_NOTE = "Por ahora, esta sección es solo para los administradores de la plataforma.";

/** Full-page state for a section the clinic does not have switched on. */
export function FeatureOff({ section }: { section: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-24 text-center">
      <span className="grid size-12 place-items-center rounded-full bg-sand text-stone">
        <Icon name="pause" className="size-5" />
      </span>
      <h1 className="mt-5 font-serif text-3xl">{section} no está activo</h1>
      <p className="mt-3 text-[15px] text-muted">
        Esta función no forma parte de lo que usa tu clínica en la plataforma. Si la necesitas, pídesela a quien
        administra la plataforma.
      </p>
      <Link href="/dashboard" className="mt-6 text-sm font-medium text-teal hover:text-navy">
        Volver al inicio
      </Link>
    </div>
  );
}

export const th = "px-5 py-3 text-left text-[12px] font-medium tracking-[0.04em] text-stone uppercase whitespace-nowrap";
export const td = "px-5 py-3.5 align-middle text-sm";

// Loading states ------------------------------------------------------------

/**
 * A pulsing bar in place of text that is still loading. It sits on the line
 * of the text it replaces, so the element keeps its height.
 */
export function Skeleton({ className = "w-24" }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-[0.85em] max-w-full motion-safe:animate-pulse rounded bg-sand align-middle ${className}`}
    />
  );
}

const Busy = () => <span className="sr-only">Cargando…</span>;

/** The dashboard frame while its page is waiting for the signed-in viewer. */
export function PageSkeleton() {
  return (
    <div role="status" aria-label="Cargando página" aria-busy="true" className="flex flex-col gap-6">
      <div className="flex flex-col gap-3" aria-hidden="true">
        <Skeleton className="w-24 text-xs" />
        <Skeleton className="w-64 text-4xl" />
        <Skeleton className="w-80 text-sm" />
      </div>
      <Card>
        <RowsSkeleton rows={5} />
      </Card>
    </div>
  );
}

/** Rows in place of a list or a table: two lines each, or one when `dense`. */
export function RowsSkeleton({ rows = 3, dense = false }: { rows?: number; dense?: boolean }) {
  return (
    <div aria-busy="true">
      <Busy />
      <div className="divide-y divide-line">
        {Array.from({ length: rows }, (_, i) =>
          dense ? (
            <div key={i} className="flex justify-between gap-4 px-5 py-2.5 text-sm">
              <Skeleton className="w-20" />
              <Skeleton className="w-24" />
            </div>
          ) : (
            <div key={i} className="flex items-center gap-5 px-5 py-4">
              <Skeleton className="w-14" />
              <span className="flex min-w-0 flex-1 flex-col gap-2.5">
                <Skeleton className="w-2/5" />
                <Skeleton className="w-3/5" />
              </span>
              <Skeleton className="w-20" />
            </div>
          ),
        )}
      </div>
    </div>
  );
}

/** Labelled inputs in place of a form. Pass grid columns through `className`. */
export function FormSkeleton({ fields = 1, className = "" }: { fields?: number; className?: string }) {
  return (
    <div aria-busy="true" className={`grid gap-4 ${className}`}>
      <Busy />
      {Array.from({ length: fields }, (_, i) => (
        <div key={i} className="flex flex-col gap-1.5">
          <Skeleton className="w-28 text-[13px]" />
          <span className="h-10 rounded-lg border border-line bg-white" />
        </div>
      ))}
    </div>
  );
}

/** The day picker of the agenda and of Contabilidad, before the day is known. */
export function DayBarSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-wrap items-center gap-2">
      <Busy />
      <span className="size-10 rounded-lg border border-outline bg-white max-lg:hidden" />
      <span className="size-10 rounded-lg border border-outline bg-white max-lg:hidden" />
      <h2 className="mr-auto text-lg font-medium lg:px-2">
        <Skeleton className="w-52" />
      </h2>
      <span className="h-10 w-full rounded-lg border border-outline bg-white lg:w-[200px]" />
    </div>
  );
}
