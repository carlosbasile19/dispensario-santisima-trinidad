"use client";

import { ActionForm, Field, ModalActions, SubmitButton } from "@/components/crm/forms";
import { Select } from "@/components/crm/select";
import { inputClass } from "@/components/crm/styles";
import { formatPhone } from "@/lib/booking/phone";
import { AREA_ICON, AREA_LABEL, SERVICE_AREAS } from "@/lib/crm/clinic";
import { LEAD_SOURCES, SOURCE_INFO } from "@/lib/crm/leads";
import type { Tables } from "@/lib/supabase/database.types";
import { saveLead } from "./actions";

type Lead = Pick<
  Tables<"leads">,
  | "id"
  | "first_name"
  | "last_name"
  | "phone_e164"
  | "phone"
  | "email"
  | "source"
  | "interest"
  | "campaign_id"
  | "owner_id"
  | "follow_up_on"
  | "message"
  | "whatsapp_consent"
>;

const SOURCE_OPTIONS = LEAD_SOURCES.map((source) => ({ value: source, label: SOURCE_INFO[source].label, icon: SOURCE_INFO[source].icon }));
const INTEREST_OPTIONS = [
  { value: "", label: "Sin indicar" },
  ...SERVICE_AREAS.map((area) => ({ value: area, label: AREA_LABEL[area], icon: AREA_ICON[area] })),
];
const CONSENT_OPTIONS = [
  { value: "yes", label: "Acepta", description: "Le llega la bienvenida y le escribimos por aquí", icon: "chat" as const },
  { value: "no", label: "No acepta", description: "No se le envían mensajes" },
  { value: "", label: "Sin preguntar" },
];
const consentValue = (consent: boolean | null | undefined) => (consent === true ? "yes" : consent === false ? "no" : "");

/** Creates a lead, or edits one when `lead` is given. Laid out for a modal. */
export function LeadForm({
  lead,
  campaigns,
  owners,
}: {
  lead?: Lead;
  campaigns: { id: string; name: string }[];
  owners: { id: string; name: string; avatarUrl: string | null }[];
}) {
  return (
    <ActionForm action={saveLead} className="flex flex-col gap-4">
      {lead && <input type="hidden" name="id" value={lead.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nombre">
          <input name="first_name" required maxLength={80} autoComplete="off" defaultValue={lead?.first_name} className={inputClass} />
        </Field>
        <Field label="Apellido">
          <input name="last_name" maxLength={80} autoComplete="off" defaultValue={lead?.last_name ?? ""} className={inputClass} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Celular">
          <input
            name="phone"
            type="tel"
            maxLength={30}
            autoComplete="off"
            placeholder="0414-1234567"
            defaultValue={lead?.phone_e164 ? formatPhone(lead.phone_e164) : (lead?.phone ?? "")}
            className={inputClass}
          />
        </Field>
        <Field label="Correo">
          <input name="email" type="email" maxLength={120} autoComplete="off" defaultValue={lead?.email ?? ""} className={inputClass} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="¿De dónde llegó?">
          <Select name="source" defaultValue={lead?.source ?? "instagram"} options={SOURCE_OPTIONS} searchable={false} panelMinWidth={220} />
        </Field>
        <Field label="Campaña">
          <Select
            name="campaign_id"
            defaultValue={lead?.campaign_id ?? ""}
            options={[{ value: "", label: "Ninguna" }, ...campaigns.map((c) => ({ value: c.id, label: c.name, icon: "megaphone" as const }))]}
            panelMinWidth={260}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Le interesa">
          <Select name="interest" defaultValue={lead?.interest ?? ""} options={INTEREST_OPTIONS} searchable={false} panelMinWidth={200} />
        </Field>
        <Field label="Responsable">
          <Select
            name="owner_id"
            defaultValue={lead?.owner_id ?? ""}
            options={[{ value: "", label: lead ? "Sin asignar" : "Yo" }, ...owners.map((o) => ({ value: o.id, label: o.name, avatar: o.avatarUrl ?? undefined }))]}
            panelMinWidth={240}
          />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Mensajes por WhatsApp" hint="Si acepta, le llega la bienvenida enseguida.">
          <Select
            name="whatsapp_consent"
            defaultValue={consentValue(lead?.whatsapp_consent)}
            options={CONSENT_OPTIONS}
            searchable={false}
            panelMinWidth={280}
          />
        </Field>
        <Field label="Próximo seguimiento">
          <input type="date" name="follow_up_on" defaultValue={lead?.follow_up_on ?? ""} className={inputClass} />
        </Field>
      </div>
      <Field label="Qué pidió" hint="Lo que preguntó o necesita. No es historia clínica.">
        <textarea name="message" rows={3} maxLength={1000} defaultValue={lead?.message ?? ""} className={`${inputClass} h-auto py-2`} />
      </Field>
      <ModalActions>
        <SubmitButton icon={lead ? "check" : "plus"} pendingLabel="Guardando…">
          {lead ? "Guardar cambios" : "Crear lead"}
        </SubmitButton>
      </ModalActions>
    </ActionForm>
  );
}
