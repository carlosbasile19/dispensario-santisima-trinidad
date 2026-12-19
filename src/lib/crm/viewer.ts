import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { getCurrentProfile, requireUser, type ClinicContext } from "@/lib/auth";
import type { Feature } from "./features";
import { isRole, permissionsFor, type Permissions, type Role } from "./roles";

export type Viewer = {
  /** The member's profile id (the auth user id). */
  id: string;
  /** The member's role in the clinic they are working in. */
  role: Role;
  /** The clinic they are working in: their own, or the one a platform administrator entered. */
  clinic: ClinicContext;
  /** Runs the platform: sees every clinic and works inside any of them as its administrator. */
  isPlatformAdmin: boolean;
  /** Whether the clinic has a feature switched on. */
  has: (feature: Feature) => boolean;
  permissions: Permissions;
  name: string;
  firstName: string;
  email: string | null;
  /** Public URL of the member's profile photo, if they uploaded one. */
  avatarUrl: string | null;
};

/**
 * Signed-in member, their role and their clinic. A member without a role or
 * a clinic is sent to /acceso-pendiente; a platform administrator without a
 * clinic of their own, to /plataforma to choose one. Reads cookies: call
 * inside <Suspense>.
 */
export const getViewer = cache(async (): Promise<Viewer> => {
  const user = await requireUser();
  const profile = await getCurrentProfile();
  const role = profile?.role;
  const clinic = profile?.clinic;
  if (!isRole(role) || !clinic) redirect(profile?.isPlatformAdmin ? "/plataforma" : "/acceso-pendiente");

  const email = profile?.email ?? user.email;
  const name = profile?.full_name?.trim() || email || "Miembro";

  // "Dra. Lucía Méndez" is greeted as "Lucía".
  const firstName = name.replace(/^(Dr|Dra|Lcda|Lcdo|Lic)\.\s+/i, "").split(" ")[0];
  const isPlatformAdmin = profile?.isPlatformAdmin === true;
  return {
    id: user.id,
    role,
    clinic,
    isPlatformAdmin,
    has: (feature) => clinic.features.includes(feature),
    // Crecimiento (Leads, Campañas) only for the platform administrators: see PLATFORM_ONLY.
    permissions: permissionsFor(role, isPlatformAdmin),
    name,
    firstName,
    email,
    avatarUrl: profile?.avatar_url ?? null,
  };
});
