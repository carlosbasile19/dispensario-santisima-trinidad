"use server";

import { randomBytes } from "node:crypto";
import { refresh, revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { slugify } from "@/lib/booking/slug";
import { isUuid } from "@/lib/crm/clinic";
import { allowedFeatures, cleanFeatures, FEATURE_INFO, isFeature, MAIN_CLINIC_ONLY } from "@/lib/crm/features";
import type { FormState } from "@/lib/crm/form-state";
import { isRole } from "@/lib/crm/roles";
import { isClinicSlug, requirePlatformAdmin } from "@/lib/platform";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// What the platform administrators do: create clinics, edit them, switch
// their features, enter one to work in it, and open accounts in any of them.
// Every action checks the caller here, and the database checks again: only a
// platform administrator may write clinics or platform_admins (RLS).

const NO_KEY = "Falta configurar SUPABASE_SECRET_KEY en el servidor.";

const text = (formData: FormData, name: string, max: number) => {
  const value = String(formData.get(name) ?? "").trim().replace(/\s+/g, " ");
  return value ? value.slice(0, max) : null;
};

/** The clinic's details as the forms send them, or what is wrong with them. */
function clinicFields(formData: FormData) {
  const name = text(formData, "name", 80);
  if (!name || name.length < 2) return { error: "Escribe el nombre de la clínica." } as const;
  const slug = slugify(String(formData.get("slug") ?? "") || name).slice(0, 40).replace(/-+$/, "");
  if (!isClinicSlug(slug)) return { error: "El enlace lleva de 3 a 40 letras, números y guiones." } as const;
  return {
    fields: {
      name,
      slug,
      specialty: text(formData, "specialty", 80),
      legal_name: text(formData, "legal_name", 160),
      rif: text(formData, "rif", 20),
      phone: text(formData, "phone", 40),
      address: text(formData, "address", 200),
    },
  } as const;
}

const SLUG_TAKEN = "Otra clínica ya usa ese enlace. Elige otro.";

/** Creates a partner clinic with the features chosen, and opens its page. */
export async function createClinic(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePlatformAdmin();
  const parsed = clinicFields(formData);
  if ("error" in parsed) return { error: parsed.error };
  // A new clinic is a partner clinic: only what partners can have.
  const features = cleanFeatures(allowedFeatures(false).filter((feature) => formData.get(`feature:${feature}`) === "on"));

  const supabase = await createClient();
  const { data, error } = await supabase.from("clinics").insert({ ...parsed.fields, features }).select("id").single();
  if (error || !data) {
    return { error: error?.code === "23505" ? SLUG_TAKEN : "No se pudo crear la clínica. Inténtalo de nuevo." };
  }
  revalidatePath("/plataforma", "layout");
  redirect(`/plataforma/${data.id}?creada=1`);
}

export async function updateClinic(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePlatformAdmin();
  const id = formData.get("id");
  if (!isUuid(id)) return { error: "Clínica desconocida." };
  const parsed = clinicFields(formData);
  if ("error" in parsed) return { error: parsed.error };

  const supabase = await createClient();
  const { data, error } = await supabase.from("clinics").update(parsed.fields).eq("id", id).select("id");
  if (error || !data?.length) {
    return { error: error?.code === "23505" ? SLUG_TAKEN : "No se pudieron guardar los datos. Inténtalo de nuevo." };
  }
  // The clinic's name shows on its members' shell.
  revalidatePath("/dashboard", "layout");
  refresh();
  return { message: "Datos guardados." };
}

/**
 * Switches one feature of a clinic. Switching off a feature others depend on
 * switches those off too (the laboratory takes dictation with it).
 */
export async function setClinicFeature(clinicId: string, feature: string, enabled: boolean): Promise<FormState> {
  await requirePlatformAdmin();
  if (!isUuid(clinicId) || !isFeature(feature)) return { error: "Función desconocida." };

  const supabase = await createClient();
  const { data: clinic } = await supabase.from("clinics").select("features, is_primary").eq("id", clinicId).maybeSingle();
  if (!clinic) return { error: "Clínica desconocida." };
  if (enabled && !allowedFeatures(clinic.is_primary).includes(feature)) {
    return { error: MAIN_CLINIC_ONLY[feature] ?? "Esta función no está disponible para esta clínica." };
  }

  const requires = FEATURE_INFO[feature].requires;
  const current = new Set(cleanFeatures(clinic.features));
  if (enabled && requires && !current.has(requires)) {
    return { error: `Activa primero «${FEATURE_INFO[requires].label}».` };
  }
  if (enabled) current.add(feature);
  else current.delete(feature);

  const { data, error } = await supabase.from("clinics").update({ features: cleanFeatures(current) }).eq("id", clinicId).select("id");
  if (error || !data?.length) return { error: "No se pudo cambiar la función. Inténtalo de nuevo." };
  // The clinic's sidebar and page guards read its features.
  revalidatePath("/dashboard", "layout");
  refresh();
  return { message: enabled ? "Función activada." : "Función desactivada." };
}

/** Suspends a clinic (its members cannot get in; its data stays) or opens it again. */
export async function setClinicStatus(_prev: FormState, formData: FormData): Promise<FormState> {
  const profile = await requirePlatformAdmin();
  const id = formData.get("id");
  const status = formData.get("status");
  if (!isUuid(id) || (status !== "active" && status !== "suspended")) return { error: "Clínica desconocida." };

  const supabase = await createClient();
  const { data: clinic } = await supabase.from("clinics").select("is_primary").eq("id", id).maybeSingle();
  if (!clinic) return { error: "Clínica desconocida." };
  if (clinic.is_primary && status === "suspended") return { error: "La clínica principal no se puede suspender." };

  const { data, error } = await supabase.from("clinics").update({ status }).eq("id", id).select("id");
  if (error || !data?.length) return { error: "No se pudo cambiar el estado. Inténtalo de nuevo." };
  if (profile.clinic?.id === id) revalidatePath("/dashboard", "layout");
  refresh();
  return { message: status === "suspended" ? "Clínica suspendida: sus miembros ya no pueden entrar." : "Clínica reactivada." };
}

/** Makes a clinic the one the platform administrator works in, and opens its dashboard. */
export async function enterClinic(formData: FormData) {
  const profile = await requirePlatformAdmin();
  const id = formData.get("clinic");
  if (!isUuid(id)) return;

  const supabase = await createClient();
  const { data: clinic } = await supabase.from("clinics").select("id").eq("id", id).maybeSingle();
  if (!clinic) return;
  const { error } = await supabase.from("platform_admins").update({ active_clinic_id: clinic.id }).eq("user_id", profile.id);
  if (error) return;
  // Everything under the dashboard now belongs to another clinic.
  revalidatePath("/dashboard", "layout");
  revalidatePath("/plataforma", "layout");
  redirect("/dashboard");
}

export type AccountState = { error?: string; created?: { name: string; email: string; password: string } } | undefined;

const temporaryPassword = () => randomBytes(12).toString("base64url");

/**
 * Opens an account in a clinic (its first administrator, a doctor…) with a
 * temporary password, returned once for the platform administrator to hand over.
 */
export async function createClinicMember(_prev: AccountState, formData: FormData): Promise<AccountState> {
  await requirePlatformAdmin();
  const clinicId = formData.get("clinic");
  const name = text(formData, "name", 120);
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const role = formData.get("role");
  if (!isUuid(clinicId)) return { error: "Clínica desconocida." };
  if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !isRole(role)) {
    return { error: "Completa el nombre, un correo válido y el perfil." };
  }

  const supabase = await createClient();
  const { data: clinic } = await supabase.from("clinics").select("id").eq("id", clinicId).maybeSingle();
  if (!clinic) return { error: "Clínica desconocida." };

  const admin = createAdminClient();
  if (!admin) return { error: NO_KEY };

  const password = temporaryPassword();
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: name },
  });
  if (error || !data.user) {
    return {
      error:
        error?.code === "email_exists"
          ? "Ya existe una cuenta con ese correo. Cada persona pertenece a una sola clínica."
          : "No se pudo crear la cuenta. Inténtalo de nuevo.",
    };
  }

  // The profile row is created by the on_auth_user_created trigger.
  const { error: profileError } = await admin
    .from("profiles")
    .update({ clinic_id: clinic.id, role, full_name: name })
    .eq("id", data.user.id);
  if (profileError) {
    await admin.auth.admin.deleteUser(data.user.id);
    return { error: "No se pudo asignar la cuenta a la clínica. Inténtalo de nuevo." };
  }

  refresh();
  return { created: { name, email, password } };
}

/** Gives a member of any clinic a new temporary password, returned once. */
export async function resetClinicMemberPassword(_prev: AccountState, formData: FormData): Promise<AccountState> {
  const profile = await requirePlatformAdmin();
  const memberId = formData.get("member");
  if (!isUuid(memberId)) return { error: "Cuenta desconocida." };
  if (memberId === profile.id) return { error: "Cambia tu propia contraseña en Mi cuenta." };

  const supabase = await createClient();
  const { data: member } = await supabase.from("profiles").select("id, email, full_name").eq("id", memberId).maybeSingle();
  if (!member) return { error: "Cuenta desconocida." };

  const admin = createAdminClient();
  if (!admin) return { error: NO_KEY };
  const password = temporaryPassword();
  const { error } = await admin.auth.admin.updateUserById(member.id, { password });
  if (error) return { error: "No se pudo restablecer la contraseña." };
  return { created: { name: member.full_name ?? member.email ?? "", email: member.email ?? "", password } };
}

/** Gives an existing account the keys of the platform. */
export async function addPlatformAdmin(_prev: FormState, formData: FormData): Promise<FormState> {
  await requirePlatformAdmin();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Escribe el correo de la cuenta." };

  const supabase = await createClient();
  const { data: account } = await supabase.from("profiles").select("id").ilike("email", email.replace(/[%_\\]/g, "\\$&")).maybeSingle();
  if (!account) {
    return { error: "No hay una cuenta con ese correo. Créala primero en su clínica y vuelve a intentarlo." };
  }
  const { error } = await supabase.from("platform_admins").insert({ user_id: account.id });
  if (error) {
    return { error: error.code === "23505" ? "Esa persona ya administra la plataforma." : "No se pudo dar el acceso. Inténtalo de nuevo." };
  }
  refresh();
  return { message: "Acceso concedido. Ya puede entrar a Plataforma." };
}

/** Takes the keys of the platform from someone else. Nobody removes themselves. */
export async function removePlatformAdmin(_prev: FormState, formData: FormData): Promise<FormState> {
  const profile = await requirePlatformAdmin();
  const userId = formData.get("user");
  if (!isUuid(userId)) return { error: "Cuenta desconocida." };
  if (userId === profile.id) return { error: "No puedes quitarte tu propio acceso. Pídeselo a otro administrador de la plataforma." };

  const supabase = await createClient();
  const { data, error } = await supabase.from("platform_admins").delete().eq("user_id", userId).select("user_id");
  if (error || !data?.length) return { error: "No se pudo quitar el acceso. Inténtalo de nuevo." };
  refresh();
  return { message: "Acceso retirado." };
}
