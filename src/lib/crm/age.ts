// Edad. A patient gives their birth date or, when they do not know it or did
// not bring it, their age ("45 años", "8 meses"). The age is kept as the
// birth date it implies on the day it was given (estimated_birth_date), so
// every age the platform prints, the lab report's first, counts from one day
// whichever of the two was given. Shared by server and client code.

export type AgeUnit = "years" | "months";

export const AGE_UNITS: Record<AgeUnit, { label: string; max: number }> = {
  years: { label: "años", max: 130 },
  months: { label: "meses", max: 60 },
};

export const isAgeUnit = (value: unknown): value is AgeUnit => value === "years" || value === "months";

type Dated = { birth_date: string | null; estimated_birth_date?: string | null };

/** The day a patient's age counts from: their birth date, else the one the age they gave implies. */
export const ageFrom = (p: Dated) => p.birth_date ?? p.estimated_birth_date ?? null;

/** Whole years between a birth date and a day, both "YYYY-MM-DD". */
export function yearsOn(birthDate: string, day: string) {
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [y, m, d] = day.split("-").map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/** Whole months between a birth date and a day. */
export function monthsOn(birthDate: string, day: string) {
  const [by, bm, bd] = birthDate.split("-").map(Number);
  const [y, m, d] = day.split("-").map(Number);
  return (y - by) * 12 + (m - bm) - (d < bd ? 1 : 0);
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/**
 * The birth date an age implies on a day: 45 años on 2026-12-21 is
 * 1981-12-21, 1 mes on 2026-03-31 is 2026-02-28 (the month's last day).
 */
export function birthDateFromAge(value: number, unit: AgeUnit, day: string) {
  const [y, m, d] = day.split("-").map(Number);
  const months = y * 12 + (m - 1) - (unit === "years" ? value * 12 : value);
  const year = Math.floor(months / 12);
  const month = (months % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(d, lastDay))}`;
}

/**
 * How the form shows a stored estimate back: whole years from two years
 * (and a round 1 año), months below. Null for a date after the day.
 */
export function ageFields(estimated: string, day: string): { value: number; unit: AgeUnit } | null {
  const months = monthsOn(estimated, day);
  if (months < 0) return null;
  if (months >= 24 || months === 12) return { value: yearsOn(estimated, day), unit: "years" };
  return { value: months, unit: "months" };
}

/**
 * Reads the birth date and age fields of a patient or pet form, on `today`.
 * A birth date wins and clears the estimate. An age keeps the estimate it
 * came from when it still reads the same (`age_from`, the stored one), so
 * saving a record unchanged never moves it. Neither is an error.
 */
export function readBirthOrAge(
  formData: FormData,
  today: string,
): { birth_date: string | null; estimated_birth_date: string | null } | { error: string } {
  const birthDate = String(formData.get("birth_date") ?? "").trim();
  if (birthDate) {
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(birthDate) && new Date(`${birthDate}T00:00:00Z`).toISOString().startsWith(birthDate);
    if (!valid || birthDate < "1900-01-01" || birthDate > today) return { error: "Revisa la fecha de nacimiento." };
    return { birth_date: birthDate, estimated_birth_date: null };
  }

  const raw = String(formData.get("age") ?? "").trim();
  if (!raw) return { error: "Escribe la fecha de nacimiento o la edad: la edad sale en el informe." };
  const unit = formData.get("age_unit");
  const value = Number(raw);
  if (!isAgeUnit(unit) || !/^\d{1,3}$/.test(raw)) return { error: "Revisa la edad." };
  if (unit === "years" && value < 1) return { error: "Para menos de un año, escribe la edad en meses." };
  if (value > AGE_UNITS[unit].max) return { error: unit === "months" ? "Más de 60 meses: escribe la edad en años." : "Revisa la edad." };

  const stored = String(formData.get("age_from") ?? "");
  const shown = /^\d{4}-\d{2}-\d{2}$/.test(stored) && stored <= today ? ageFields(stored, today) : null;
  const unchanged = shown?.value === value && shown.unit === unit;
  return { birth_date: null, estimated_birth_date: unchanged ? stored : birthDateFromAge(value, unit, today) };
}

/** "45 años" (whole years, as the patient lists print a person's age), or null without a birth date or an age. */
export function yearsLabel(p: Dated, day: string) {
  const from = ageFrom(p);
  if (!from) return null;
  const years = Math.max(0, yearsOn(from, day));
  return years === 1 ? "1 año" : `${years} años`;
}
