"use client";

import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";

import { Icon, type IconName } from "@/components/crm/icons";
import { formatPhoneInput } from "@/lib/booking/phone";
import { useClinicContact } from "@/components/clinic-contact";
import { clinicSlugOf } from "@/lib/booking/contact";
import { requestInformation, type InfoResult } from "./actions";

const input =
  "h-12 w-full min-w-0 rounded-xl border border-outline bg-white px-3.5 text-[16px] text-navy outline-none transition-[border-color,box-shadow] placeholder:text-stone hover:border-navy/50 focus:border-navy focus:shadow-[0_0_0_3px_rgba(27,42,85,0.1)] aria-invalid:border-coral";

const AREAS: { value: string; label: string; icon: IconName }[] = [
  { value: "medicina", label: "Medicina", icon: "stethoscope" },
  { value: "odontologia", label: "Odontología", icon: "tooth" },
  { value: "bioanalisis", label: "Laboratorio", icon: "flask" },
];

/** The form of /informacion, sent with a Server Action. */
export function InfoForm({ campaign, utmSource, area }: { campaign: string; utmSource: string; area: string }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<InfoResult | null>(null);
  const [phone, setPhone] = useState("");
  const [interest, setInterest] = useState(area);
  const clinic = useClinicContact();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(async () => {
      setResult(
        await requestInformation({
          firstName: String(data.get("first_name") ?? ""),
          lastName: String(data.get("last_name") ?? ""),
          phone,
          email: String(data.get("email") ?? ""),
          interest,
          message: String(data.get("message") ?? ""),
          consent: data.get("consent") === "on",
          campaign,
          utmSource,
          clinic: clinicSlugOf(clinic),
          website: String(data.get("website") ?? ""),
        }),
      );
    });
  };

  if (result?.ok) {
    return (
      <div className="rounded-2xl border border-line bg-white p-7 sm:p-9">
        <span className="grid size-12 place-items-center rounded-full bg-mint/30 text-[#135c62]">
          <Icon name="check" className="size-6" />
        </span>
        <h2 className="mt-5 font-serif text-[32px] leading-tight">¡Gracias! Recibimos tu solicitud.</h2>
        <p className="mt-3 max-w-[52ch] text-[16px] leading-relaxed text-ink">
          {result.whatsapp
            ? "En unos momentos te escribimos por WhatsApp al número que nos diste. Revisa tus chats."
            : "Una persona de nuestro equipo te contacta muy pronto al número que nos diste."}
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <Link href={`${clinic.basePath}/agendar`} className="inline-flex h-12 items-center gap-2 rounded-xl bg-navy px-5 text-[15px] font-medium text-white hover:bg-teal">
            <Icon name="calendar-check" className="size-5" />
            Agendar mi cita ahora
          </Link>
          {clinic.whatsappUrl && (
            <a
              href={clinic.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-12 items-center gap-2 rounded-xl border border-outline bg-white px-5 text-[15px] font-medium text-navy hover:border-navy"
            >
              <Icon name="chat" className="size-5 text-teal" />
              Escribirnos por WhatsApp
            </a>
          )}
        </div>
      </div>
    );
  }

  const problem = result && !result.ok ? result : null;
  return (
    <form onSubmit={submit} className="flex flex-col gap-5 rounded-2xl border border-line bg-white p-5 sm:p-8" noValidate>
      {/* The three areas are the main clinic's; a partner clinic asks in the message. */}
      <fieldset hidden={!clinic.isPrimary}>
        <legend className="mb-2 text-[14px] font-medium text-navy">¿Sobre qué quieres información?</legend>
        <div className="grid grid-cols-3 gap-2">
          {AREAS.map((a) => (
            <button
              key={a.value}
              type="button"
              aria-pressed={interest === a.value}
              onClick={() => setInterest(interest === a.value ? "" : a.value)}
              className={`flex h-[76px] flex-col items-center justify-center gap-1.5 rounded-xl border text-[14px] transition-colors ${
                interest === a.value ? "border-teal bg-mint/20 font-medium text-[#135c62]" : "border-outline bg-white text-navy hover:border-navy/60"
              }`}
            >
              <Icon name={a.icon} className="size-5" />
              {a.label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="first_name" className="mb-1.5 block text-[14px] font-medium text-navy">
            Nombre
          </label>
          <input id="first_name" name="first_name" required maxLength={80} autoComplete="given-name" aria-invalid={problem?.field === "name" || undefined} className={input} />
        </div>
        <div>
          <label htmlFor="last_name" className="mb-1.5 block text-[14px] font-medium text-navy">
            Apellido
          </label>
          <input id="last_name" name="last_name" maxLength={80} autoComplete="family-name" className={input} />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="phone" className="mb-1.5 block text-[14px] font-medium text-navy">
            Celular con WhatsApp
          </label>
          <input
            id="phone"
            name="phone"
            type="tel"
            inputMode="tel"
            required
            autoComplete="tel"
            placeholder="0414-1234567"
            value={phone}
            onChange={(event) => setPhone(formatPhoneInput(event.currentTarget.value))}
            aria-invalid={problem?.field === "phone" || undefined}
            className={input}
          />
        </div>
        <div>
          <label htmlFor="email" className="mb-1.5 block text-[14px] font-medium text-navy">
            Correo <span className="font-normal text-stone">(opcional)</span>
          </label>
          <input id="email" name="email" type="email" maxLength={120} autoComplete="email" aria-invalid={problem?.field === "email" || undefined} className={input} />
        </div>
      </div>
      <div>
        <label htmlFor="message" className="mb-1.5 block text-[14px] font-medium text-navy">
          ¿Qué necesitas? <span className="font-normal text-stone">(opcional)</span>
        </label>
        <textarea
          id="message"
          name="message"
          rows={3}
          maxLength={1000}
          placeholder="Por ejemplo: quiero saber el precio de una ecografía."
          className={`${input} h-auto py-3`}
        />
      </div>
      {/* People never see this field; bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="website">Sitio web</label>
        <input id="website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-cream px-4 py-3.5 text-[14px] leading-snug text-ink">
        <input type="checkbox" name="consent" defaultChecked className="mt-0.5 size-5 shrink-0 accent-[#1f7a80]" />
        <span>
          Acepto que {clinic.isPrimary ? "el Centro Médico Integral Santísima Trinidad" : clinic.legalName} me escriba por <span className="font-medium text-navy">WhatsApp</span> para
          responder mi solicitud y ayudarme a agendar. Puedo responder BAJA cuando quiera.
        </span>
      </label>
      {problem && (
        <p role="alert" className="text-[14px] text-[#b03a36]">
          {problem.message}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-13 items-center justify-center gap-2 rounded-xl bg-navy px-6 py-3.5 text-[16px] font-medium text-white transition-colors hover:bg-teal disabled:opacity-60"
      >
        <Icon name="send" className="size-5" />
        {pending ? "Enviando…" : "Quiero información"}
      </button>
      <p className="text-center text-[12px] text-stone">Usamos tus datos solo para responderte. No los compartimos.</p>
    </form>
  );
}
