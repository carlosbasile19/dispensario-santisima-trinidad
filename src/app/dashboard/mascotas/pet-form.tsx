"use client";

import { useState } from "react";

import { ActionForm, Field, ModalActions, SubmitButton } from "@/components/crm/forms";
import { Select } from "@/components/crm/select";
import { inputClass } from "@/components/crm/styles";
import { ID_TYPES } from "@/lib/crm/clinic";
import { SPECIES, SPECIES_INFO } from "@/lib/crm/pets";
import type { Tables } from "@/lib/supabase/database.types";
import { savePet } from "./actions";

export type Pet = Pick<
  Tables<"patients">,
  | "id"
  | "first_name"
  | "species"
  | "breed"
  | "birth_date"
  | "sex"
  | "owner_first_name"
  | "owner_last_name"
  | "owner_id_type"
  | "owner_id_number"
  | "phone"
  | "email"
  | "address"
  | "notes"
  | "whatsapp_consent"
>;

const SPECIES_OPTIONS = SPECIES.map((species) => ({
  value: species,
  label: SPECIES_INFO[species].label,
  description: SPECIES_INFO[species].description,
  icon: "paw" as const,
}));

const SEX_OPTIONS = [
  { value: "", label: "Sin indicar" },
  { value: "F", label: "Hembra" },
  { value: "M", label: "Macho" },
];

const DOCUMENT_OPTIONS = [
  { value: "V", label: "V", description: "Venezolano", icon: "id-card" as const },
  { value: "E", label: "E", description: "Extranjero", icon: "id-card" as const },
  { value: "P", label: "Pasaporte", description: "Letras y números", icon: "id-card" as const },
];

const WHATSAPP_OPTIONS = [
  { value: "yes", label: "Acepta", description: "Las citas y los resultados de su mascota", icon: "chat" as const },
  { value: "no", label: "No acepta", description: "No se le envían mensajes" },
  { value: "", label: "Sin preguntar" },
];

const consentValue = (consent: boolean | null | undefined) => (consent === true ? "yes" : consent === false ? "no" : "");

/**
 * Registers a pet with its owner's contact, or edits one when `pet` is given.
 * `then` continues a new pet to the laboratory's "Nuevo informe" or to
 * "Nueva cita". `prefill` starts the owner's half (another pet of the same
 * owner, or a patient who brings their pet). `inModal` lays it out for a
 * modal, with the buttons in its footer.
 */
export function PetForm({
  pet,
  prefill,
  then,
  day,
  time,
  professionalId,
  today,
  inModal = false,
}: {
  pet?: Pet;
  prefill?: Partial<Pet>;
  then?: "lab" | "book";
  day?: string;
  time?: string;
  professionalId?: string;
  /** Latest valid birth date. */
  today: string;
  inModal?: boolean;
}) {
  const values = pet ?? prefill;
  const [species, setSpecies] = useState(values?.species ?? "perro");
  const other = species === "otro";
  const submit = (
    <SubmitButton icon={pet ? "check" : "plus"} pendingLabel="Guardando…">
      {pet ? "Guardar cambios" : then === "lab" ? "Registrar y crear el informe" : then === "book" ? "Registrar y agendar" : "Registrar mascota"}
    </SubmitButton>
  );
  return (
    <ActionForm action={savePet} className={`flex flex-col gap-5 ${inModal ? "" : "px-5 py-5"}`}>
      {pet && <input type="hidden" name="id" value={pet.id} />}
      {then && <input type="hidden" name="then" value={then} />}
      {day && <input type="hidden" name="fecha" value={day} />}
      {time && <input type="hidden" name="hora" value={time} />}
      {professionalId && <input type="hidden" name="profesional" value={professionalId} />}

      <fieldset className="flex flex-col gap-4">
        <legend className="sr-only">La mascota</legend>
        <p className="text-[12px] font-medium tracking-[0.06em] text-stone uppercase">La mascota</p>
        <div className="grid gap-4 sm:grid-cols-[1fr_200px_1fr]">
          <Field label="Nombre">
            <input name="first_name" required maxLength={80} autoComplete="off" defaultValue={values?.first_name} placeholder="Ej.: Max" className={inputClass} />
          </Field>
          <Field label="Especie">
            <Select
              name="species"
              defaultValue={species}
              onValueChange={setSpecies}
              options={SPECIES_OPTIONS}
              searchable={false}
              panelMinWidth={260}
            />
          </Field>
          <Field label={other ? "¿Qué animal es?" : "Raza"} hint={other ? undefined : "Opcional. «Mestizo» si no tiene."}>
            <input
              name="breed"
              required={other}
              maxLength={60}
              autoComplete="off"
              defaultValue={values?.breed ?? ""}
              placeholder={other ? "Ej.: Tortuga morrocoy" : "Ej.: Poodle"}
              className={inputClass}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_200px]">
          <Field label="Fecha de nacimiento" hint="Si no la saben, una aproximada: la edad sale en el informe.">
            <input type="date" name="birth_date" min="1900-01-01" max={today} defaultValue={values?.birth_date ?? ""} className={inputClass} />
          </Field>
          <Field label="Sexo">
            <Select name="sex" defaultValue={values?.sex ?? ""} options={SEX_OPTIONS} searchable={false} panelMinWidth={180} />
          </Field>
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4 border-t border-line pt-5">
        <legend className="sr-only">El propietario</legend>
        <p className="text-[12px] font-medium tracking-[0.06em] text-stone uppercase">El propietario</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombres">
            <input name="owner_first_name" required maxLength={80} autoComplete="off" defaultValue={values?.owner_first_name ?? ""} className={inputClass} />
          </Field>
          <Field label="Apellidos" hint="La mascota se busca y se ordena con ellos: «Max Pérez».">
            <input name="owner_last_name" required maxLength={80} autoComplete="off" defaultValue={values?.owner_last_name ?? ""} className={inputClass} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-[140px_1fr_1fr]">
          <Field label="Documento">
            <Select
              name="owner_id_type"
              defaultValue={values?.owner_id_type ?? "V"}
              options={DOCUMENT_OPTIONS.filter((o) => o.value in ID_TYPES)}
              searchable={false}
              panelMinWidth={220}
            />
          </Field>
          <Field label="Cédula" hint="Es la clave del PDF de resultados que le llega por WhatsApp.">
            <input
              name="owner_id_number"
              inputMode="numeric"
              maxLength={15}
              autoComplete="off"
              defaultValue={values?.owner_id_number ?? ""}
              className={`${inputClass} font-mono`}
            />
          </Field>
          <Field label="Teléfono" hint="Su celular, para avisarle y enviarle los resultados.">
            <input name="phone" type="tel" required maxLength={30} autoComplete="off" defaultValue={values?.phone ?? ""} className={inputClass} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Correo">
            <input name="email" type="email" maxLength={120} autoComplete="off" defaultValue={values?.email ?? ""} className={inputClass} />
          </Field>
          <Field label="Mensajes por WhatsApp" hint="Pregúntale si acepta recibir las citas y los resultados de su mascota.">
            <Select
              name="whatsapp_consent"
              defaultValue={values ? consentValue(values.whatsapp_consent) : "yes"}
              options={WHATSAPP_OPTIONS}
              searchable={false}
              panelMinWidth={280}
            />
          </Field>
        </div>
        <Field label="Dirección">
          <input name="address" maxLength={300} autoComplete="off" defaultValue={values?.address ?? ""} className={inputClass} />
        </Field>
      </fieldset>

      <Field label="Notas" hint="Por ejemplo, el color o una seña para reconocerla, o si es agresiva al tomar la muestra.">
        <textarea name="notes" rows={2} maxLength={1000} defaultValue={values?.notes ?? ""} className={`${inputClass} h-auto py-2`} />
      </Field>

      {inModal ? <ModalActions>{submit}</ModalActions> : <div>{submit}</div>}
    </ActionForm>
  );
}
