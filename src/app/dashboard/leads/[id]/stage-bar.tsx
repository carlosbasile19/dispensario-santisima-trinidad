"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";

import { ActionForm, Field, ModalActions, SubmitButton } from "@/components/crm/forms";
import { Icon } from "@/components/crm/icons";
import { Modal } from "@/components/crm/modal";
import { inputClass } from "@/components/crm/styles";
import { OPEN_STAGES, STAGE_INFO, type LeadStage } from "@/lib/crm/leads";
import { addLeadNote, markLeadLost, moveLead } from "../actions";

const STEPS: LeadStage[] = [...OPEN_STAGES, "won"];

// The lead's place in the pipeline as a row of steps (after Pipedrive's
// deal stages): tap a step to move the lead there. "Paciente" is reached
// by registering the lead as a patient.
export function StageBar({ leadId, stage, converted }: { leadId: string; stage: LeadStage; converted: boolean }) {
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useOptimistic(stage);
  const reached = STEPS.indexOf(current);

  const go = (target: LeadStage) => {
    if (converted || target === current || target === "won") return;
    setError(null);
    startTransition(async () => {
      setCurrent(target);
      const result = await moveLead(leadId, target);
      if (result?.error) setError(result.error);
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <ol className="flex min-w-0 flex-1 gap-1 overflow-x-auto" aria-label="Etapa del lead">
          {STEPS.map((step, index) => {
            const done = current !== "lost" && index <= reached;
            const here = step === current;
            const label = STAGE_INFO[step].label;
            const className = `flex h-10 min-w-[110px] flex-1 items-center justify-center gap-1.5 px-3 text-[13px] font-medium whitespace-nowrap transition-colors first:rounded-l-lg last:rounded-r-lg ${
              done ? (here ? "bg-navy text-white" : "bg-mint/40 text-[#135c62]") : "bg-sand text-stone hover:bg-frost hover:text-navy"
            }`;
            return (
              <li key={step} className="flex min-w-0 flex-1">
                {step === "won" && !converted ? (
                  <Link href={`/dashboard/pacientes/nuevo?lead=${leadId}`} className={className} title="Registrarlo como paciente">
                    <Icon name="patients" className="size-4" />
                    {label}
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={() => go(step)}
                    aria-current={here ? "step" : undefined}
                    disabled={converted}
                    title={STAGE_INFO[step].hint}
                    className={`${className} disabled:cursor-default`}
                  >
                    {done && !here && <Icon name="check" className="size-3.5" />}
                    {label}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        {!converted &&
          (current === "lost" ? (
            <button
              type="button"
              onClick={() => go("new")}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-outline bg-white px-4 text-sm font-medium text-navy hover:border-navy"
            >
              <Icon name="refresh" className="size-4" />
              Reabrir
            </button>
          ) : (
            <Modal trigger="Marcar perdido" triggerIcon="x" triggerVariant="secondary" title="Marcar como perdido" icon="x" tone="coral"
              description="Sale del tablero. Puedes reabrirlo si vuelve a escribir.">
              <ActionForm action={markLeadLost} className="flex flex-col gap-4">
                <input type="hidden" name="lead" value={leadId} />
                <Field label="¿Por qué?" hint="Por ejemplo: el precio, eligió otro centro, no responde.">
                  <input name="reason" maxLength={300} className={inputClass} />
                </Field>
                <ModalActions>
                  <SubmitButton variant="destructive" pendingLabel="Guardando…">
                    Marcar perdido
                  </SubmitButton>
                </ModalActions>
              </ActionForm>
            </Modal>
          ))}
      </div>
      {current === "lost" && <p className="text-[13px] text-[#b03a36]">Perdido. Ya no aparece en las columnas abiertas del tablero.</p>}
      {error && (
        <p role="alert" className="text-sm text-[#b03a36]">
          {error}
        </p>
      )}
    </div>
  );
}

/** Notes and calls on the lead's timeline, with an optional next follow-up. */
export function NoteForm({ leadId }: { leadId: string }) {
  const [kind, setKind] = useState<"note" | "call">("note");
  return (
    <ActionForm action={addLeadNote} resetOnSuccess className="flex flex-col gap-3 px-4 py-4 sm:px-5">
      <input type="hidden" name="lead" value={leadId} />
      <input type="hidden" name="kind" value={kind} />
      <div className="flex gap-1 self-start rounded-lg bg-sand p-0.5">
        {(["note", "call"] as const).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => setKind(k)}
            aria-pressed={kind === k}
            className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium ${kind === k ? "bg-white text-navy shadow-[0_0_0_1px_var(--color-line)]" : "text-stone"}`}
          >
            <Icon name={k === "note" ? "note" : "phone"} className="size-3.5" />
            {k === "note" ? "Nota" : "Llamada"}
          </button>
        ))}
      </div>
      <textarea
        name="body"
        required
        rows={2}
        maxLength={2000}
        placeholder={kind === "call" ? "¿Qué hablaron?" : "Escribe una nota para el equipo…"}
        aria-label={kind === "call" ? "Resumen de la llamada" : "Nota"}
        className={`${inputClass} h-auto py-2`}
      />
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Próximo seguimiento (opcional)" className="w-[200px]">
          <input type="date" name="follow_up_on" className={inputClass} />
        </Field>
        <SubmitButton size="sm" icon="plus" pendingLabel="Guardando…">
          {kind === "call" ? "Registrar llamada" : "Agregar nota"}
        </SubmitButton>
      </div>
    </ActionForm>
  );
}
