"use client";

import { useState } from "react";

import { ActionForm, Field, ModalActions, SubmitButton } from "@/components/crm/forms";
import { Select } from "@/components/crm/select";
import { inputClass } from "@/components/crm/styles";
import { AREA_ICON, AREA_LABEL, SERVICE_AREAS } from "@/lib/crm/clinic";
import { CAMPAIGN_CHANNELS, CAMPAIGN_STATUS_INFO, CAMPAIGN_STATUSES, campaignCode, SOURCE_INFO } from "@/lib/crm/leads";
import type { Tables } from "@/lib/supabase/database.types";
import { addSpend, saveCampaign } from "./actions";

type Campaign = Pick<Tables<"ad_campaigns">, "id" | "name" | "channel" | "status" | "area" | "starts_on" | "ends_on" | "budget_usd" | "code" | "notes">;

const CHANNEL_OPTIONS = CAMPAIGN_CHANNELS.map((c) => ({ value: c, label: SOURCE_INFO[c].label, icon: SOURCE_INFO[c].icon }));
const STATUS_OPTIONS = CAMPAIGN_STATUSES.map((s) => ({ value: s, label: CAMPAIGN_STATUS_INFO[s].label }));
const AREA_OPTIONS = [{ value: "", label: "Todo el centro" }, ...SERVICE_AREAS.map((a) => ({ value: a, label: AREA_LABEL[a], icon: AREA_ICON[a] }))];

/** Creates a campaign, or edits one. Laid out for a modal. */
export function CampaignForm({ campaign, today }: { campaign?: Campaign; today: string }) {
  const [code, setCode] = useState(campaign?.code ?? "");
  const [touched, setTouched] = useState(Boolean(campaign));
  return (
    <ActionForm action={saveCampaign} className="flex flex-col gap-4">
      {campaign && <input type="hidden" name="id" value={campaign.id} />}
      <Field label="Nombre" hint="Como lo reconoce el equipo: «Ecografías diciembre», «Odontología · reel».">
        <input
          name="name"
          required
          maxLength={120}
          autoComplete="off"
          defaultValue={campaign?.name}
          onChange={(event) => {
            if (!touched) setCode(campaignCode(event.currentTarget.value));
          }}
          className={inputClass}
        />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Dónde sale">
          <Select name="channel" defaultValue={campaign?.channel ?? "instagram"} options={CHANNEL_OPTIONS} searchable={false} panelMinWidth={220} />
        </Field>
        <Field label="Promociona">
          <Select name="area" defaultValue={campaign?.area ?? ""} options={AREA_OPTIONS} searchable={false} panelMinWidth={200} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Empieza">
          <input type="date" name="starts_on" required defaultValue={campaign?.starts_on ?? today} className={inputClass} />
        </Field>
        <Field label="Termina">
          <input type="date" name="ends_on" defaultValue={campaign?.ends_on ?? ""} className={inputClass} />
        </Field>
        <Field label="Estado">
          <Select name="status" defaultValue={campaign?.status ?? "active"} options={STATUS_OPTIONS} searchable={false} panelMinWidth={160} />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Presupuesto (US$)" hint="Opcional: lo que piensas invertir en total.">
          <input name="budget_usd" inputMode="decimal" defaultValue={campaign?.budget_usd ?? ""} className={`${inputClass} font-mono`} />
        </Field>
        <Field label="Código del enlace" hint={`El formulario del anuncio: /informacion?c=${code || "…"}`}>
          <input
            name="code"
            required
            maxLength={40}
            value={code}
            onChange={(event) => {
              setTouched(true);
              setCode(event.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
            }}
            className={`${inputClass} font-mono`}
          />
        </Field>
      </div>
      <Field label="Notas">
        <textarea name="notes" rows={2} maxLength={1000} defaultValue={campaign?.notes ?? ""} className={`${inputClass} h-auto py-2`} />
      </Field>
      <ModalActions>
        <SubmitButton icon={campaign ? "check" : "plus"} pendingLabel="Guardando…">
          {campaign ? "Guardar cambios" : "Crear campaña"}
        </SubmitButton>
      </ModalActions>
    </ActionForm>
  );
}

/** Logs what the campaign cost on a day (or a week, on its last day). */
export function SpendForm({ campaignId, today }: { campaignId: string; today: string }) {
  return (
    <ActionForm action={addSpend} resetOnSuccess className="grid gap-3 px-4 py-4 sm:grid-cols-[150px_130px_1fr_auto] sm:items-end sm:px-5">
      <input type="hidden" name="campaign" value={campaignId} />
      <Field label="Día">
        <input type="date" name="spent_on" required defaultValue={today} max={today} className={inputClass} />
      </Field>
      <Field label="Monto (US$)">
        <input name="amount_usd" required inputMode="decimal" placeholder="25,00" className={`${inputClass} font-mono`} />
      </Field>
      <Field label="Nota">
        <input name="note" maxLength={300} placeholder="Semana del 1 al 7, Meta Ads…" className={inputClass} />
      </Field>
      <SubmitButton icon="plus" pendingLabel="Guardando…">
        Registrar
      </SubmitButton>
    </ActionForm>
  );
}
