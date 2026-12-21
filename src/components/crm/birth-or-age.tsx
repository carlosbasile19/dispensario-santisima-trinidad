"use client";

import { useState } from "react";

import { AGE_UNITS, ageFields, isAgeUnit, type AgeUnit } from "@/lib/crm/age";
import { Field } from "./forms";
import { Select } from "./select";
import { inputClass } from "./styles";

const UNIT_OPTIONS = (Object.keys(AGE_UNITS) as AgeUnit[]).map((unit) => ({ value: unit, label: AGE_UNITS[unit].label }));

/**
 * Fecha de nacimiento and, beside it, Edad for when nobody knows the date:
 * one of the two is required, because the age prints on the lab report.
 * With a birth date the age shows what that date gives, read only; without
 * one the age is asked for. The server reads both with readBirthOrAge.
 */
export function BirthOrAge({
  birthDate,
  estimatedBirthDate,
  today,
}: {
  birthDate?: string | null;
  /** The stored estimate, when the record has an age instead of a birth date. */
  estimatedBirthDate?: string | null;
  /** The clinic's today: the latest birth date, and the day ages are counted on. */
  today: string;
}) {
  const stored = estimatedBirthDate ? ageFields(estimatedBirthDate, today) : null;
  const [birth, setBirth] = useState(birthDate ?? "");
  const [age, setAge] = useState(stored ? String(stored.value) : "");
  const [unit, setUnit] = useState<AgeUnit>(stored?.unit ?? "years");

  const fromBirth = birth && birth >= "1900-01-01" && birth <= today ? ageFields(birth, today) : null;
  const shown = birth ? fromBirth : null;

  return (
    <>
      <Field label="Fecha de nacimiento">
        <input
          type="date"
          name="birth_date"
          min="1900-01-01"
          max={today}
          value={birth}
          onChange={(event) => setBirth(event.target.value)}
          className={inputClass}
        />
      </Field>
      <Field label="Edad" hint={birth ? "La da la fecha de nacimiento." : "Si no se sabe la fecha de nacimiento."}>
        <span className="grid grid-cols-[80px_1fr] gap-2">
          <input
            name={birth ? undefined : "age"}
            type="number"
            inputMode="numeric"
            min={unit === "years" ? 1 : 0}
            max={AGE_UNITS[unit].max}
            step={1}
            required={!birth}
            disabled={Boolean(birth)}
            value={birth ? (shown?.value ?? "") : age}
            onChange={(event) => setAge(event.target.value)}
            aria-label="Edad"
            className={inputClass}
          />
          <Select
            name={birth ? undefined : "age_unit"}
            value={birth ? (shown?.unit ?? "years") : unit}
            onValueChange={(value) => isAgeUnit(value) && setUnit(value)}
            options={UNIT_OPTIONS}
            searchable={false}
            disabled={Boolean(birth)}
            aria-label="Años o meses"
            panelMinWidth={140}
          />
        </span>
      </Field>
      {estimatedBirthDate && <input type="hidden" name="age_from" value={estimatedBirthDate} />}
    </>
  );
}
