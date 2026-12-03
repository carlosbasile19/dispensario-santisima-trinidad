"use client";

import { useState } from "react";

import { ActionForm, Field, SubmitButton } from "@/components/crm/forms";
import { inputClass } from "@/components/crm/styles";
import { slugify } from "@/lib/booking/slug";
import type { Feature } from "@/lib/crm/features";
import { createClinic, updateClinic } from "./actions";
import { FeatureSwitches } from "./feature-switches";

type ClinicFields = {
  id: string;
  name: string;
  slug: string;
  specialty: string | null;
  legal_name: string | null;
  rif: string | null;
  phone: string | null;
  address: string | null;
};

const clinicSlug = (text: string) => slugify(text).slice(0, 40).replace(/-+$/, "");

/** The details of a clinic. The link follows the name until someone types their own. */
function Details({ clinic }: { clinic?: ClinicFields }) {
  const [slug, setSlug] = useState(clinic?.slug ?? "");
  const [touched, setTouched] = useState(Boolean(clinic));
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Nombre" hint="Como lo verá su equipo en la plataforma: «Dr. Pérez · Cirugía plástica».">
        <input
          name="name"
          required
          minLength={2}
          maxLength={80}
          autoComplete="off"
          defaultValue={clinic?.name}
          onChange={(event) => {
            if (!touched) setSlug(clinicSlug(event.currentTarget.value));
          }}
          className={inputClass}
        />
      </Field>
      <Field label="Especialidad" hint="En pocas palabras: «Cirugía plástica», «Pediatría».">
        <input name="specialty" maxLength={80} autoComplete="off" defaultValue={clinic?.specialty ?? ""} className={inputClass} />
      </Field>
      <Field label="Enlace" hint={`Sus páginas públicas: /c/${slug || "…"}/agendar`}>
        <input
          name="slug"
          required
          maxLength={40}
          autoComplete="off"
          value={slug}
          onChange={(event) => {
            setTouched(true);
            setSlug(event.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
          }}
          className={`${inputClass} font-mono`}
        />
      </Field>
      <Field label="Teléfono">
        <input name="phone" maxLength={40} autoComplete="off" defaultValue={clinic?.phone ?? ""} className={inputClass} />
      </Field>
      <Field label="Razón social">
        <input name="legal_name" maxLength={160} autoComplete="off" defaultValue={clinic?.legal_name ?? ""} className={inputClass} />
      </Field>
      <Field label="RIF">
        <input name="rif" maxLength={20} autoComplete="off" defaultValue={clinic?.rif ?? ""} className={inputClass} />
      </Field>
      <Field label="Dirección" className="sm:col-span-2">
        <input name="address" maxLength={200} autoComplete="off" defaultValue={clinic?.address ?? ""} className={inputClass} />
      </Field>
    </div>
  );
}

/** Nueva clínica: its details, then the features it starts with. */
export function NewClinicForm({ features }: { features: Feature[] }) {
  return (
    <ActionForm action={createClinic} className="flex flex-col gap-6">
      <section className="rounded-xl border border-line bg-white">
        <div className="border-b border-line px-4 py-4 sm:px-5">
          <h2 className="text-[15px] font-semibold">Datos de la clínica</h2>
          <p className="mt-0.5 text-[13px] text-muted">Solo el nombre y el enlace son obligatorios; el resto se puede completar después.</p>
        </div>
        <div className="px-4 py-5 sm:px-5">
          <Details />
        </div>
      </section>

      <section className="rounded-xl border border-line bg-white">
        <div className="border-b border-line px-4 py-4 sm:px-5">
          <h2 className="text-[15px] font-semibold">Funciones</h2>
          <p className="mt-0.5 text-[13px] text-muted">
            Lo que esta clínica va a usar. Lo que quede apagado no aparece en su plataforma, y se puede encender cuando haga falta.
          </p>
        </div>
        <FeatureSwitches features={features} />
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <SubmitButton icon="plus" pendingLabel="Creando…">
          Crear clínica
        </SubmitButton>
        <p className="text-[13px] text-muted">Después podrás abrir las cuentas de su equipo.</p>
      </div>
    </ActionForm>
  );
}

/** A clinic's details, on its page. */
export function ClinicDetailsForm({ clinic }: { clinic: ClinicFields }) {
  return (
    <ActionForm action={updateClinic} className="flex flex-col gap-4 px-4 py-5 sm:px-5">
      <input type="hidden" name="id" value={clinic.id} />
      <Details clinic={clinic} />
      <div>
        <SubmitButton icon="check" pendingLabel="Guardando…">
          Guardar datos
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
