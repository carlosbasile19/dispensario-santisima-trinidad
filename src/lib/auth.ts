import "server-only";
import { redirect } from "next/navigation";
import { allowedFeatures, cleanFeatures, type Feature } from "@/lib/crm/features";
import { isRole } from "@/lib/crm/roles";
import { createClient } from "@/lib/supabase/server";

/**
 * Data access layer for the current user. Every server-side auth check goes
 * through here. getClaims() verifies the JWT signature, so unlike getSession()
 * it is safe to trust on the server.
 *
 * With Cache Components, anything that calls these must render inside <Suspense>.
 *
 * Both reads are `"use cache: private"`, which also dedupes them per request
 * (replacing React.cache). The Supabase client reads the session cookie and
 * checks the token's expiry against `Date.now()` inside its own code, so the
 * session can't be passed into a plain `"use cache"`. A private cache may read
 * both, which lets the signed-in UI resolve in each route's App Shell and keeps
 * dashboard navigations instant. Nothing is stored on the server across
 * production requests; the browser keeps the result for the default profile's
 * 5-minute `stale`, the minimum for the App Shell, so don't lower it.
 */
export async function getCurrentUser() {
  "use cache: private";
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  return { id: data.claims.sub, email: data.claims.email ?? null };
}

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** The clinic a member is working in, as the app knows it. */
export type ClinicContext = {
  id: string;
  slug: string;
  name: string;
  specialty: string | null;
  isPrimary: boolean;
  status: string;
  features: Feature[];
};

/**
 * The signed-in member's profile, with the role and the clinic they are
 * working in right now (my_context, in the database). A platform
 * administrator is an administrator of whichever clinic they entered, so
 * `role` and `clinic` are theirs for that clinic, not the ones on their own
 * profile row. Both are null without a clinic, or when it is suspended.
 */
export async function getCurrentProfile() {
  "use cache: private";
  const user = await requireUser();
  const supabase = await createClient();
  const [{ data }, { data: context }] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, avatar_url").eq("id", user.id).maybeSingle(),
    supabase.rpc("my_context"),
  ]);
  if (!data) return null;

  const ctx = (context && typeof context === "object" && !Array.isArray(context) ? context : {}) as Record<string, unknown>;
  const raw = (ctx.clinic && typeof ctx.clinic === "object" ? ctx.clinic : null) as Record<string, unknown> | null;
  const clinic: ClinicContext | null =
    raw && typeof raw.id === "string"
      ? {
          id: raw.id,
          slug: String(raw.slug ?? ""),
          name: String(raw.name ?? ""),
          specialty: typeof raw.specialty === "string" ? raw.specialty : null,
          isPrimary: raw.is_primary === true,
          status: String(raw.status ?? "active"),
          features: cleanFeatures(Array.isArray(raw.features) ? raw.features : []).filter((feature) =>
            allowedFeatures(raw.is_primary === true).includes(feature),
          ),
        }
      : null;
  return {
    ...data,
    role: clinic && isRole(ctx.role) ? ctx.role : null,
    clinic,
    isPlatformAdmin: ctx.platform_admin === true,
  };
}
