"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition, type DragEvent } from "react";

import { Icon } from "@/components/crm/icons";
import { AREA_LABEL, formatDay } from "@/lib/crm/clinic";
import { ago, leadName, MOVABLE_STAGES, SOURCE_INFO, STAGE_INFO, windowOpen, type LeadSource, type LeadStage } from "@/lib/crm/leads";
import type { LeadCard } from "@/lib/crm/leads-data";
import { moveLead } from "./actions";

const COLUMNS: LeadStage[] = ["new", "contacted", "qualified", "booked", "won", "lost"];

// The pipeline as a board (after folk, Pipedrive and HubSpot): one column per
// stage, a card per lead. A card is dragged to another column to move the
// lead; "Paciente" only takes a lead through "Convertir en paciente", on the
// lead's page. On a phone the columns scroll sideways.
export function LeadBoard({ leads, today, now }: { leads: LeadCard[]; today: string; now: number }) {
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<LeadStage | null>(null);
  const [optimistic, move] = useOptimistic(leads, (state, change: { id: string; stage: LeadStage }) =>
    state.map((lead) => (lead.id === change.id ? { ...lead, stage: change.stage } : lead)),
  );

  const drop = (stage: LeadStage) => (event: DragEvent) => {
    event.preventDefault();
    setOver(null);
    const id = event.dataTransfer.getData("text/lead") || dragging;
    setDragging(null);
    const lead = optimistic.find((l) => l.id === id);
    if (!lead || lead.stage === stage) return;
    if (stage === "won" || lead.patient_id) {
      setError(lead.patient_id ? "Ese lead ya es paciente." : "Para pasarlo a paciente, ábrelo y toca «Convertir en paciente».");
      return;
    }
    setError(null);
    startTransition(async () => {
      move({ id: lead.id, stage });
      const result = await moveLead(lead.id, stage);
      if (result?.error) setError(result.error);
    });
  };

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="rounded-lg border border-coral/30 bg-coral/5 px-4 py-2.5 text-sm text-[#b03a36]">
          {error}
        </p>
      )}
      <div className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 sm:-mx-8 sm:px-8">
        {COLUMNS.map((stage) => {
          const cards = optimistic.filter((lead) => lead.stage === stage);
          const info = STAGE_INFO[stage];
          const accepts = MOVABLE_STAGES.includes(stage);
          return (
            <section
              key={stage}
              aria-label={info.label}
              onDragOver={(event) => {
                if (!accepts) return;
                event.preventDefault();
                setOver(stage);
              }}
              onDragLeave={() => setOver((current) => (current === stage ? null : current))}
              onDrop={drop(stage)}
              className={`flex w-[272px] shrink-0 snap-start flex-col rounded-xl border bg-sand/60 transition-colors ${
                over === stage ? "border-teal bg-mint/15" : "border-line"
              }`}
            >
              <header className="flex items-center gap-2 px-3 pt-3 pb-2">
                <span className={`size-2 rounded-full ${info.dot}`} />
                <h3 className="text-[13px] font-semibold">{info.label}</h3>
                <span className="rounded-full bg-white px-2 py-0.5 font-mono text-[11px] text-stone">{cards.length}</span>
                <span className="ml-auto truncate text-[11px] text-stone" title={info.hint}>
                  {stage === "won" || stage === "lost" ? "30 días" : ""}
                </span>
              </header>
              <ul className="flex min-h-24 flex-1 flex-col gap-2 px-2 pb-2">
                {cards.map((lead) => (
                  <li
                    key={lead.id}
                    draggable={!lead.patient_id}
                    onDragStart={(event) => {
                      event.dataTransfer.setData("text/lead", lead.id);
                      event.dataTransfer.effectAllowed = "move";
                      setDragging(lead.id);
                    }}
                    onDragEnd={() => setDragging(null)}
                    className={dragging === lead.id ? "opacity-50" : ""}
                  >
                    <Card lead={lead} today={today} now={now} />
                  </li>
                ))}
                {!cards.length && (
                  <li className="grid flex-1 place-items-center rounded-lg border border-dashed border-outline/70 px-3 py-6 text-center text-[12px] text-stone">
                    {accepts ? "Arrastra un lead aquí" : "Aquí llegan los que se registran como pacientes"}
                  </li>
                )}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export function SourceChip({ source }: { source: LeadSource }) {
  const info = SOURCE_INFO[source] ?? SOURCE_INFO.other;
  return (
    <span className={`inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-medium whitespace-nowrap ${info.chip}`}>
      <Icon name={info.icon} className="size-3" />
      {info.label}
    </span>
  );
}

function Card({ lead, today, now }: { lead: LeadCard; today: string; now: number }) {
  const wrote = windowOpen(lead.last_inbound_at, now);
  const overdue = lead.follow_up_on !== null && lead.follow_up_on <= today && !lead.patient_id && lead.stage !== "lost";
  return (
    <Link
      href={`/dashboard/leads/${lead.id}`}
      draggable={false}
      className="block rounded-lg border border-line bg-white px-3 py-2.5 shadow-[0_1px_0_rgba(27,42,85,0.04)] transition-colors hover:border-navy/40"
    >
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 truncate text-[14px] font-medium">{leadName(lead)}</p>
        {lead.whatsapp_consent && (
          <Icon name="chat" className={`mt-0.5 size-3.5 ${wrote ? "text-teal" : "text-stone"}`} />
        )}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <SourceChip source={lead.source as LeadSource} />
        {lead.interest && <span className="text-[11px] text-muted">{AREA_LABEL[lead.interest]}</span>}
      </div>
      {lead.campaign && (
        <p className="mt-1.5 flex items-center gap-1 truncate text-[12px] text-muted">
          <Icon name="megaphone" className="size-3" />
          <span className="truncate">{lead.campaign.name}</span>
        </p>
      )}
      <div className="mt-2 flex items-center gap-2 border-t border-line pt-2 text-[11px] text-stone">
        {wrote && lead.last_inbound_at ? (
          <span className="font-medium text-[#135c62]">Escribió {ago(lead.last_inbound_at, now)}</span>
        ) : (
          <span>{ago(lead.last_activity_at, now)}</span>
        )}
        {lead.follow_up_on && lead.stage !== "won" && lead.stage !== "lost" && (
          <span className={`ml-auto inline-flex items-center gap-1 ${overdue ? "font-medium text-[#b03a36]" : ""}`}>
            <Icon name="clock" className="size-3" />
            {lead.follow_up_on === today ? "Hoy" : formatDay(lead.follow_up_on, "short").replace(/ \d{4}$/, "")}
          </span>
        )}
      </div>
    </Link>
  );
}
