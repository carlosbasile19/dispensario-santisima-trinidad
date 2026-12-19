// Mascotas: the vocabulary of a pet's record, shared by the forms, the lists
// and the lab's documents (also rendered outside a request, so plain code).
// A pet is a patient whose kind is "pet" (migration 20261219152502_pets):
// its phone, email, address and WhatsApp consent are its owner's, and its
// last name is the owner's, so "Max Pérez" is found and sorted with the family.

import { documentOf, fullName } from "@/lib/lab/format";
import type { ReportPatient, ReportPet } from "@/lib/lab/types";

export const SPECIES = ["perro", "gato", "conejo", "ave", "roedor", "reptil", "equino", "otro"] as const;
export type Species = (typeof SPECIES)[number];

export const isSpecies = (value: unknown): value is Species =>
  typeof value === "string" && (SPECIES as readonly string[]).includes(value);

/** label: how the front desk says it · formal: how the lab's documents print it. */
export const SPECIES_INFO: Record<Species, { label: string; formal: string; description?: string }> = {
  perro: { label: "Perro", formal: "Canino" },
  gato: { label: "Gato", formal: "Felino" },
  conejo: { label: "Conejo", formal: "Conejo" },
  ave: { label: "Ave", formal: "Ave", description: "Loro, periquito, gallina" },
  roedor: { label: "Roedor", formal: "Roedor", description: "Hámster, cobayo, ratón" },
  reptil: { label: "Reptil", formal: "Reptil", description: "Tortuga, iguana, serpiente" },
  equino: { label: "Caballo", formal: "Equino" },
  otro: { label: "Otra especie", formal: "Otra especie", description: "Escribe cuál en la raza" },
};

/** The pet's columns of a patient record. */
export type PetFields = {
  species: string | null;
  breed: string | null;
  owner_first_name: string | null;
  owner_last_name: string | null;
  owner_id_type: string | null;
  owner_id_number: string | null;
};

export const isPet = (patient: { kind?: string | null }) => patient.kind === "pet";

/**
 * "Perro · Poodle" (or "Canino · Poodle" on the lab's documents). Another
 * species prints what was typed as its breed ("Tortuga morrocoy").
 */
export function speciesLine(pet: Pick<PetFields, "species" | "breed">, { formal = false }: { formal?: boolean } = {}) {
  const breed = pet.breed?.trim() || null;
  if (!isSpecies(pet.species)) return breed ?? "Mascota";
  if (pet.species === "otro") return breed ?? SPECIES_INFO.otro.formal;
  const info = SPECIES_INFO[pet.species];
  return [formal ? info.formal : info.label, breed].filter(Boolean).join(" · ");
}

/** "Juan Pérez". */
export const ownerName = (pet: Pick<PetFields, "owner_first_name" | "owner_last_name">) =>
  [pet.owner_first_name, pet.owner_last_name].filter(Boolean).join(" ").trim();

/** "V-12.345.678", or null when the owner's document was not given. */
export const ownerDocument = (pet: Pick<PetFields, "owner_id_type" | "owner_id_number">) =>
  documentOf({ id_type: pet.owner_id_type, id_number: pet.owner_id_number });

/** A pet in pickers and lists: "Perro · Poodle · de Juan Pérez". */
export const petLine = (pet: Pick<PetFields, "species" | "breed" | "owner_first_name" | "owner_last_name">) =>
  `${speciesLine(pet)} · de ${ownerName(pet)}`;

/** A pet's sex: hembra or macho (stored as F and M, like a person's). */
export const petSexLabel = (sex: string | null) => (sex === "F" ? "Hembra" : sex === "M" ? "Macho" : null);

/** "H" or "M", as a boleta prints a pet's sex. */
export const petSexShort = (sex: string | null) => (sex === "F" ? "H" : sex === "M" ? "M" : null);

// On the lab's reports ---------------------------------------------------------------------

/** The pet columns of a patient row, as a report carries them; null for a person. */
export function reportPet(row: { kind?: unknown } & { [K in keyof PetFields]?: unknown }): ReportPet | null {
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
  const species = text(row.species);
  const first = text(row.owner_first_name);
  const last = text(row.owner_last_name);
  if (row.kind !== "pet" || !species || !first || !last) return null;
  return {
    species,
    breed: text(row.breed),
    owner_first_name: first,
    owner_last_name: last,
    owner_id_type: text(row.owner_id_type),
    owner_id_number: text(row.owner_id_number),
  };
}

/** How a report names who it is about: a pet by its own name ("Max"), a person in full. */
export const subjectName = (patient: ReportPatient) => (patient.pet ? patient.first_name.trim() : fullName(patient));

/** "Femenino" or "Masculino"; for a pet "Hembra" or "Macho". */
export const subjectSex = (patient: Pick<ReportPatient, "sex" | "pet">) =>
  patient.pet ? petSexLabel(patient.sex) : patient.sex === "F" ? "Femenino" : patient.sex === "M" ? "Masculino" : null;
