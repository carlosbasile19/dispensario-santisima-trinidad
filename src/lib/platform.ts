import "server-only";
import { redirect } from "next/navigation";

import { getCurrentProfile } from "@/lib/auth";
import { cleanFeatures, type Feature } from "@/lib/crm/features";
import { createClient } from "@/lib/supabase/server";
import type { Tables } from "@/lib/supabase/database.types";

// The platform layer: the people who run it see every clinic here. RLS lets
// only platform administrators read clinics other than their own, every
// account, and the figures of platform_overview().

/** The signed-in platform administrator. Anyone else goes back to their clinic. */
export async function requirePlatformAdmin() {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (!profile.isPlatformAdmin) redirect("/dashboard");
  return profile;
}

/** A clinic's link name: 3 to 40 lower-case letters, digits and single hyphens (clinics_slug_format). */
export const isClinicSlug = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 3 && value.length <= 40 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value);

export type ClinicFigures = {
  members: number;
  doctors: number;
  patients: number;
  visitsMonth: number;
  visitsUpcoming: number;
  collectedMonthUsd: number;
  lastVisitBookedAt: string | null;
};

export type Clinic = Omit<Tables<"clinics">, "features"> & { features: Feature[]; figures: ClinicFigures };

const NO_FIGURES: ClinicFigures = {
  members: 0,
  doctors: 0,
  patients: 0,
  visitsMonth: 0,
  visitsUpcoming: 0,
  collectedMonthUsd: 0,
  lastVisitBookedAt: null,
};

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Number(value) || 0);

function figuresById(overview: unknown) {
  const figures = new Map<string, ClinicFigures>();
  for (const entry of Array.isArray(overview) ? overview : []) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== "string") continue;
    figures.set(row.id, {
      members: count(row.members),
      doctors: count(row.doctors),
      patients: count(row.patients),
      visitsMonth: count(row.visits_month),
      visitsUpcoming: count(row.visits_upcoming),
      collectedMonthUsd: count(row.collected_month_usd),
      lastVisitBookedAt: typeof row.last_visit_booked_at === "string" ? row.last_visit_booked_at : null,
    });
  }
  return figures;
}

/** Every clinic with its figures: the main one first, then by name. */
export async function getClinics(): Promise<Clinic[]> {
  const supabase = await createClient();
  const [{ data: clinics }, { data: overview }] = await Promise.all([
    supabase.from("clinics").select("*").order("is_primary", { ascending: false }).order("name"),
    supabase.rpc("platform_overview"),
  ]);
  const figures = figuresById(overview);
  return (clinics ?? []).map((clinic) => ({
    ...clinic,
    features: cleanFeatures(clinic.features),
    figures: figures.get(clinic.id) ?? NO_FIGURES,
  }));
}

export async function getClinic(id: string): Promise<Clinic | null> {
  return (await getClinics()).find((clinic) => clinic.id === id) ?? null;
}

export type ClinicMember = Pick<Tables<"profiles">, "id" | "email" | "full_name" | "avatar_url" | "role" | "created_at">;

/** The accounts of one clinic, oldest first. */
export async function getClinicMembers(clinicId: string): Promise<ClinicMember[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("profiles")
    .select("id, email, full_name, avatar_url, role, created_at")
    .eq("clinic_id", clinicId)
    .order("created_at");
  return data ?? [];
}

export type PlatformMember = { id: string; name: string; email: string | null; avatarUrl: string | null; clinic: string | null; since: string };

/** The people who run the platform, with the clinic each belongs to. */
export async function getPlatformTeam(): Promise<PlatformMember[]> {
  const supabase = await createClient();
  const { data: admins } = await supabase.from("platform_admins").select("user_id, created_at").order("created_at");
  if (!admins?.length) return [];
  const [{ data: profiles }, { data: clinics }] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, avatar_url, clinic_id").in("id", admins.map((a) => a.user_id)),
    supabase.from("clinics").select("id, name"),
  ]);
  const clinicName = new Map((clinics ?? []).map((c) => [c.id, c.name]));
  return admins.flatMap((admin) => {
    const profile = profiles?.find((p) => p.id === admin.user_id);
    if (!profile) return [];
    return [
      {
        id: profile.id,
        name: profile.full_name?.trim() || profile.email || "Sin nombre",
        email: profile.email,
        avatarUrl: profile.avatar_url,
        clinic: profile.clinic_id ? (clinicName.get(profile.clinic_id) ?? null) : null,
        since: admin.created_at,
      },
    ];
  });
}
