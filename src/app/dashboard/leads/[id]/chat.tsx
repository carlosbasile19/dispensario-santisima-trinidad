"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import { ActionForm, SubmitButton } from "@/components/crm/forms";
import { Icon } from "@/components/crm/icons";
import { formatDay, formatTime, localDay } from "@/lib/crm/clinic";
import type { LeadMessage } from "@/lib/crm/leads-data";
import { sendLeadMessage, sendLeadTemplateMessage, setLeadConsent } from "../actions";

const STATUS: Record<string, { label: string; icon: "clock" | "check" | "alert"; tone: string }> = {
  pending: { label: "En cola", icon: "clock", tone: "text-stone" },
  sending: { label: "Enviando", icon: "clock", tone: "text-stone" },
  sent: { label: "Enviado", icon: "check", tone: "text-stone" },
  delivered: { label: "Entregado", icon: "check", tone: "text-stone" },
  read: { label: "Leído", icon: "check", tone: "text-teal" },
  failed: { label: "No llegó", icon: "alert", tone: "text-[#b03a36]" },
};

// The WhatsApp conversation with a lead (after Quo's and Copilot's inboxes).
// The lead's messages arrive by the webhook; the page refreshes every 15
// seconds while it is open. Free text can go out for 24 hours after the
// lead's last message; outside that window WhatsApp allows only a template.
export function LeadChat({
  leadId,
  messages,
  consent,
  open,
  connected,
  hasPhone,
}: {
  leadId: string;
  messages: LeadMessage[];
  consent: boolean | null;
  /** The lead wrote in the last 24 hours. */
  open: boolean;
  connected: boolean;
  hasPhone: boolean;
}) {
  const router = useRouter();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, 15_000);
    return () => clearInterval(timer);
  }, [router]);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length]);

  const sentAny = messages.some((m) => m.direction === "out" && m.status !== "failed");

  return (
    <div className="flex flex-col">
      <div className="flex max-h-[520px] min-h-[260px] flex-col gap-2 overflow-y-auto bg-[#f4efe6] px-3 py-4 sm:px-5">
        {messages.length === 0 && (
          <p className="m-auto max-w-[36ch] text-center text-[13px] text-muted">
            {consent ? "Aún no hay mensajes. Envíale la bienvenida para empezar la conversación." : "Aquí aparece la conversación de WhatsApp con este lead."}
          </p>
        )}
        {messages.map((m, index) => {
          const day = localDay(m.created_at);
          const showDay = index === 0 || localDay(messages[index - 1].created_at) !== day;
          const out = m.direction === "out";
          const status = STATUS[m.status];
          return (
            <div key={m.id} className="flex flex-col">
              {showDay && (
                <p className="mx-auto my-2 rounded-full bg-white/80 px-3 py-1 text-[11px] text-stone shadow-[0_1px_0_rgba(0,0,0,0.04)]">
                  {formatDay(day, "long")}
                </p>
              )}
              <div className={`flex ${out ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[14px] leading-snug shadow-[0_1px_0_rgba(0,0,0,0.06)] sm:max-w-[72%] ${
                    out ? "rounded-br-md bg-[#dcf3e8] text-ink" : "rounded-bl-md bg-white text-ink"
                  }`}
                >
                  {m.template_name && (
                    <p className="mb-1 flex items-center gap-1 text-[11px] font-medium text-[#135c62]">
                      <Icon name="file" className="size-3" />
                      Plantilla
                    </p>
                  )}
                  <p className="break-words whitespace-pre-line">{m.body}</p>
                  <p className="mt-1 flex items-center justify-end gap-1 text-[11px] text-stone">
                    {out && m.sender?.full_name && <span className="truncate">{m.sender.full_name.split(" ")[0]} ·</span>}
                    {formatTime(m.created_at)}
                    {out && status && (
                      <span className={`inline-flex items-center gap-0.5 ${status.tone}`} title={m.error ?? status.label}>
                        <Icon name={status.icon} className="size-3" />
                        {m.status === "failed" ? status.label : null}
                      </span>
                    )}
                  </p>
                  {out && m.status === "failed" && m.error && <p className="mt-0.5 text-[11px] text-[#b03a36]">{m.error}</p>}
                </div>
              </div>
            </div>
          );
        })}
        <div ref={end} />
      </div>

      <div className="border-t border-line px-4 py-3 sm:px-5">
        {!connected ? (
          <p className="text-[13px] text-muted">WhatsApp no está conectado. Un administrador lo conecta en Administración › WhatsApp.</p>
        ) : !hasPhone ? (
          <p className="text-[13px] text-muted">Agrega su celular con «Editar» para escribirle por WhatsApp.</p>
        ) : consent === false ? (
          <p className="text-[13px] text-muted">No acepta mensajes por WhatsApp. Si cambia de opinión, márcalo en «Mensajes por WhatsApp».</p>
        ) : consent === null && !open ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <p className="flex-1 text-[13px] text-muted">
              Pregúntale si acepta que le escribamos por WhatsApp. Si dice que sí, le llega la bienvenida enseguida.
            </p>
            <ActionForm action={setLeadConsent} className="flex gap-2">
              <input type="hidden" name="lead" value={leadId} />
              <SubmitButton name="consent" value="yes" size="sm" icon="check" pendingLabel="Guardando…">
                Acepta
              </SubmitButton>
              <SubmitButton name="consent" value="no" size="sm" variant="secondary">
                No acepta
              </SubmitButton>
            </ActionForm>
          </div>
        ) : open ? (
          <ActionForm action={sendLeadMessage} resetOnSuccess className="flex flex-col gap-2">
            <input type="hidden" name="lead" value={leadId} />
            <div className="flex items-end gap-2">
              <textarea
                name="body"
                required
                rows={2}
                maxLength={4096}
                placeholder="Escribe un mensaje…"
                aria-label="Mensaje"
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                className="min-h-11 flex-1 resize-none rounded-xl border border-outline bg-white px-3 py-2.5 text-sm outline-none focus:border-navy"
              />
              <SubmitButton icon="send" pendingLabel="…">
                <span className="max-sm:sr-only">Enviar</span>
              </SubmitButton>
            </div>
            <p className="text-[11px] text-stone">Enter envía · Shift + Enter, nueva línea. La ventana de 24 horas sigue abierta.</p>
          </ActionForm>
        ) : (
          <ActionForm action={sendLeadTemplateMessage} className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input type="hidden" name="lead" value={leadId} />
            <p className="flex-1 text-[13px] text-muted">
              {sentAny
                ? "Pasaron más de 24 horas desde su último mensaje: WhatsApp solo permite enviarle una plantilla. Cuando responda, podrás escribirle libremente."
                : "Envíale la bienvenida. Cuando responda, podrás escribirle libremente durante 24 horas."}
            </p>
            <SubmitButton
              name="template"
              value={sentAny ? "lead_follow_up" : "lead_welcome"}
              size="sm"
              icon="send"
              pendingLabel="Enviando…"
            >
              {sentAny ? "Enviar seguimiento" : "Enviar bienvenida"}
            </SubmitButton>
          </ActionForm>
        )}
      </div>
    </div>
  );
}
