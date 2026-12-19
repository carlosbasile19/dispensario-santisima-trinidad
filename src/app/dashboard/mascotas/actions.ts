"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { clinicToday, isIsoDate, isTime, isUuid, parseDocument } from "@/lib/crm/clinic";
import { dbErrorMessage, type FormState } from "@/lib/crm/form-state";
import { isSpecies } from "@/lib/crm/pets";
import { getViewer } from "@/lib/crm/viewer";
import { createClient } from "@/lib/supabase/server";

const text = (formData: FormData, name: string, max: number) => {
  const value = String(formData.get(name) ?? "").trim().replace(/\s+/g, " ");
  return value ? value.slice(0, max) : null;
};

/**
 * Registers a pet or updates one (when the form carries an id), with its
 * owner's contact: the front desk and administrators, as for patients (RLS
 * checks again). The pet's last name is its owner's; the database keeps it so.
 * A new pet opens its page, or continues to the laboratory or the agenda when
 * the form came from there.
 */
export async function savePet(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await getViewer();
  if (!viewer.permissions.manageSchedule) return { error: "Tu perfil no puede registrar mascotas." };
  if (!viewer.has("lab")) return { error: "Las mascotas van con el laboratorio, que está apagado en esta clínica." };

  const id = formData.get("id");
  const name = text(formData, "first_name", 80);
  if (!name) return { error: "Escribe el nombre de la mascota." };
  const species = formData.get("species");
  if (!isSpecies(species)) return { error: "Elige la especie." };
  const breed = text(formData, "breed", 60);
  if (species === "otro" && !breed) return { error: "Escribe qué animal es (por ejemplo, tortuga)." };

  const birthDate = String(formData.get("birth_date") ?? "");
  if (birthDate && (!isIsoDate(birthDate) || birthDate < "1900-01-01" || birthDate > (await clinicToday()))) {
    return { error: "Revisa la fecha de nacimiento." };
  }
  const sex = formData.get("sex");

  const ownerFirst = text(formData, "owner_first_name", 80);
  const ownerLast = text(formData, "owner_last_name", 80);
  if (!ownerFirst || !ownerLast) return { error: "Escribe los nombres y los apellidos del propietario." };
  const owner = parseDocument(formData.get("owner_id_type"), formData.get("owner_id_number"));
  if ("error" in owner) return { error: `Cédula del propietario: ${owner.error.charAt(0).toLowerCase()}${owner.error.slice(1)}` };
  const phone = text(formData, "phone", 30);
  if (!phone) return { error: "Escribe el teléfono del propietario: por ahí se le avisa y se le envían los resultados." };
  const email = text(formData, "email", 120);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Revisa el correo." };

  const consent = formData.get("whatsapp_consent");
  const whatsapp: { whatsapp_consent?: boolean | null } = formData.has("whatsapp_consent")
    ? { whatsapp_consent: consent === "yes" ? true : consent === "no" ? false : null }
    : {};

  const pet = {
    first_name: name,
    // The database sets it to the owner's last name anyway.
    last_name: ownerLast,
    species,
    breed,
    birth_date: birthDate || null,
    sex: sex === "F" || sex === "M" ? sex : null,
    owner_first_name: ownerFirst,
    owner_last_name: ownerLast,
    owner_id_type: owner.document.id_type,
    owner_id_number: owner.document.id_number,
    phone,
    email: email?.toLowerCase() ?? null,
    address: text(formData, "address", 300),
    notes: String(formData.get("notes") ?? "").trim().slice(0, 1000) || null,
    ...whatsapp,
  };

  const supabase = await createClient();

  if (isUuid(id)) {
    const { data, error } = await supabase.from("patients").update(pet).eq("id", id).eq("kind", "pet").select("id");
    if (error) return { error: dbErrorMessage(error) };
    if (!data?.length) return { error: "No encontramos esta mascota." };
    refresh();
    return { message: "Datos de la mascota guardados." };
  }

  const { data, error } = await supabase
    .from("patients")
    .insert({ ...pet, kind: "pet" })
    .select("id")
    .single();
  if (error || !data) return { error: dbErrorMessage(error) };

  const then = formData.get("then");
  if (then === "lab") redirect(`/dashboard/laboratorio/nuevo?paciente=${data.id}`);
  if (then === "book") {
    const query = new URLSearchParams({ paciente: data.id });
    const day = formData.get("fecha");
    const time = formData.get("hora");
    const professional = formData.get("profesional");
    if (isIsoDate(day)) query.set("fecha", day);
    if (isTime(time)) query.set("hora", time);
    if (isUuid(professional)) query.set("profesional", professional);
    redirect(`/dashboard/agenda/nueva?${query}`);
  }
  redirect(`/dashboard/mascotas/${data.id}`);
}
