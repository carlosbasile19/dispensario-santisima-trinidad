import type { Metadata, Viewport } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";

import { signOut } from "@/app/(auth)/login/actions";
import { Icon } from "@/components/crm/icons";
import { Avatar, PageSkeleton } from "@/components/crm/ui";
import { requirePlatformAdmin } from "@/lib/platform";
import mark from "../../../public/images/brand/mark.png";
import { PlatformTabs } from "./platform-tabs";

export const metadata: Metadata = {
  title: { default: "Plataforma", template: "%s · Plataforma" },
  robots: { index: false },
};

export const viewport: Viewport = { viewportFit: "cover", themeColor: "#f1ede4" };

// Shell of the platform layer, the level above the clinics. It is not a
// clinic's dashboard, and it looks apart from one: a bar across the top with
// its two sections in place of the sidebar. Only platform administrators get
// in (each page checks, and RLS shows nobody else another clinic). The bar is
// static; who is signed in and the page stream inside their own <Suspense>.
export default function PlatformLayout({ children }: LayoutProps<"/plataforma">) {
  return (
    <div className="platform flex min-h-dvh flex-1 flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]">
      <header className="sticky top-0 z-30 border-b border-line bg-sand pt-[env(safe-area-inset-top)] print:hidden">
        <div className="mx-auto flex w-full max-w-[1240px] flex-wrap items-center gap-x-6 px-4 sm:px-8">
          <Link href="/plataforma" className="flex h-14 items-center gap-2.5">
            <Image src={mark} alt="" className="size-8 object-contain" sizes="32px" />
            <span className="leading-tight">
              <span className="block font-serif text-[17px]">Plataforma</span>
              <span className="block text-[11px] tracking-[0.14em] text-stone uppercase">Clínicas aliadas</span>
            </span>
          </Link>
          <div className="order-last -mx-1 w-full sm:order-none sm:mx-0 sm:w-auto sm:flex-1">
            {/* The tabs read the URL for the one that is open: on a dynamic route that streams. */}
            <Suspense fallback={<div className="h-11 sm:h-14" />}>
              <PlatformTabs />
            </Suspense>
          </div>
          <div className="ml-auto flex h-14 items-center gap-2 sm:ml-0">
            <Suspense fallback={<span className="size-9 rounded-full bg-white/60" />}>
              <Account />
            </Suspense>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 pt-6 pb-[calc(3rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-8 lg:pt-10">
        <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
      </main>
    </div>
  );
}

async function Account() {
  const profile = await requirePlatformAdmin();
  const name = profile.full_name?.trim() || profile.email || "Administrador";
  return (
    <>
      {profile.clinic && (
        <Link
          href="/dashboard"
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-outline bg-white px-3 text-[13px] font-medium text-navy hover:border-navy"
        >
          <Icon name="arrow-left" className="size-4" />
          <span className="max-w-[16ch] truncate">{profile.clinic.name}</span>
        </Link>
      )}
      <Avatar name={name} src={profile.avatar_url} />
      <form action={signOut}>
        <button
          type="submit"
          aria-label="Cerrar sesión"
          title="Cerrar sesión"
          className="grid size-9 place-items-center rounded-lg text-muted hover:bg-white hover:text-navy"
        >
          <Icon name="logout" className="size-4" />
        </button>
      </form>
    </>
  );
}
