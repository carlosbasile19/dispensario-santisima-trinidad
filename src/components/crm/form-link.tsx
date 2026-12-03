"use client";

import { useState, useSyncExternalStore } from "react";

import { useClinicContact } from "@/components/clinic-contact";
import { Icon } from "./icons";

// The link of the public form /informacion, ready to paste in an ad, a bio or
// a story. With a campaign code (?c=) every lead it brings is credited to
// that campaign. The domain comes from the browser, so it is right on
// production, previews and locally.

const noSubscribe = () => () => {};
const useOrigin = () => useSyncExternalStore(noSubscribe, () => window.location.origin, () => "");

export function FormLink({ code, label = "Copiar enlace del formulario", compact = false }: { code?: string; label?: string; compact?: boolean }) {
  const origin = useOrigin();
  const clinic = useClinicContact();
  const url = `${origin}${clinic.basePath}/informacion${code ? `?c=${code}` : ""}`;
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      window.prompt("Copia el enlace:", url);
    }
  };

  if (compact) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg border border-line bg-cream px-3 py-2 font-mono text-[12px] text-ink">{url}</code>
        <button
          type="button"
          onClick={copy}
          aria-label="Copiar enlace"
          className="grid size-9 shrink-0 place-items-center rounded-lg border border-outline bg-white text-navy hover:border-navy"
        >
          <Icon name={copied ? "check" : "copy"} className="size-4" />
        </button>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Abrir el formulario"
          className="grid size-9 shrink-0 place-items-center rounded-lg border border-outline bg-white text-navy hover:border-navy"
        >
          <Icon name="external" className="size-4" />
        </a>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={copy}
      className="inline-flex h-10 items-center gap-2 rounded-lg border border-outline bg-white px-4 text-sm font-medium text-navy hover:border-navy"
    >
      <Icon name={copied ? "check" : "link"} className="size-4" />
      {copied ? "Enlace copiado" : label}
    </button>
  );
}
