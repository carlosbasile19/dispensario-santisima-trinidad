"use client";

import Link from "next/link";
import { useEffect } from "react";

import { Icon } from "@/components/crm/icons";
import { COVER_COOKIE, PAPERS, type Paper } from "@/components/lab/boleta";
import { logLabDelivery } from "@/app/dashboard/laboratorio/actions";

/** Set on <html> while "Imprimir portada" prints: the page's print rules then send only the back of the oficio sheet. */
const BACK = "dorso";

// Screen-only bar above the sheets: paper size, cover, how to print and fold.
export function PrintToolbar({
  id,
  final,
  paper,
  cover,
  title,
  sheets,
}: {
  id: string;
  final: boolean;
  paper: Paper;
  cover: boolean;
  title: string;
  sheets: number;
}) {
  const href = (next: { paper?: Paper; cover?: boolean }) => {
    const query = new URLSearchParams({ papel: next.paper ?? paper, portada: (next.cover ?? cover) ? "1" : "0" });
    return `/imprimir/laboratorio/${id}?${query}`;
  };
  const spec = PAPERS[paper];
  // Oficio with the portada: the printer prints one side at a time, so the sheet goes through it twice.
  const twoPasses = spec.fit && cover;
  // Steps: the paper, then one side, two passes (oficio) or both sides (portada on the back), then cutting or folding.
  const steps: React.ReactNode[] = [
    <>
      Papel {spec.label.toLowerCase()}
      {paper === "oficio" ? " (8,5 × 13 pulgadas)" : ""}, escala 100 % y sin márgenes ni encabezados del navegador.
      {/* Chrome centres the 13-inch page on a 14-inch one: everything drops half an inch, and the foot of the results is cut. */}
      {paper === "oficio" && " En «Tamaño del papel», 8,5 × 13 y no Legal (8,5 × 14), que baja todo media pulgada."}
    </>,
  ];
  if (twoPasses) {
    steps.push(<>Pulsa «Imprimir portada»: sale sola en la hoja.</>);
    steps.push(<>Vuelve a meter esa misma hoja, con la cara en blanco del lado en que imprime la impresora, y pulsa «Imprimir resultados».</>);
    steps.push(<>Dobla la hoja por la mitad, por las marcas de los bordes, con los resultados hacia adentro: la portada queda por fuera.</>);
  } else if (spec.fit) {
    steps.push(<>A una sola cara. Toda la boleta sale en una hoja, con la letra tan grande como quepa.</>);
    steps.push(<>Si sobra papel abajo, córtalo por la línea «cortar aquí».</>);
  } else if (spec.perSheet === 2 && cover) {
    steps.push(<>A doble cara, girando por el borde largo: la portada sale detrás de los resultados.</>);
  }
  if (spec.perSheet === 2) {
    steps.push(<>Dobla por las marcas «doblar aquí» con los resultados hacia adentro.</>);
  }

  const print = (part?: typeof BACK) => {
    const root = document.documentElement;
    if (part) root.dataset.imprimir = part;
    else delete root.dataset.imprimir;
    window.print();
  };

  // Every print is logged when it starts, Ctrl/⌘+P included, except the portada alone: it carries no results.
  useEffect(() => {
    const root = document.documentElement;
    const before = () => {
      if (final && root.dataset.imprimir !== BACK) void logLabDelivery(id, "print");
    };
    const after = () => delete root.dataset.imprimir;
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
      after();
    };
  }, [final, id]);

  // The switch stays as it was left on this computer, for the next boleta.
  useEffect(() => {
    document.cookie = `${COVER_COOKIE}=${cover ? "1" : "0"}; path=/imprimir; max-age=31536000; samesite=lax`;
  }, [cover]);

  const button = "inline-flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-medium";

  return (
    <div className="sticky top-0 z-10 border-b border-line bg-white/95 backdrop-blur print:hidden">
      <div className="mx-auto flex max-w-[1100px] flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3">
        <Link href={`/dashboard/laboratorio/${id}`} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-navy">
          <Icon name="arrow-left" className="size-4" />
          Volver
        </Link>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{title}</p>
          <p className="text-[12px] text-muted">
            {sheets} {sheets === 1 ? "hoja" : "hojas"} · {twoPasses ? "Portada por detrás de la misma hoja, para doblar" : spec.hint}
          </p>
        </div>

        <div role="radiogroup" aria-label="Papel" className="flex rounded-lg border border-outline bg-sand p-0.5">
          {(Object.keys(PAPERS) as Paper[]).map((key) => (
            <Link
              key={key}
              href={href({ paper: key })}
              replace
              role="radio"
              aria-checked={paper === key}
              className={`rounded-md px-3 py-1.5 text-[13px] font-medium ${paper === key ? "bg-white text-navy shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:text-navy"}`}
            >
              {PAPERS[key].label}
            </Link>
          ))}
        </div>
        <Link
          href={href({ cover: !cover })}
          replace
          role="switch"
          aria-checked={cover}
          className="inline-flex items-center gap-2 text-[13px] text-ink"
        >
          <span className={`relative h-5 w-8 rounded-full transition-colors ${cover ? "bg-teal" : "bg-outline"}`}>
            <span className={`absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform ${cover ? "translate-x-3" : ""}`} />
          </span>
          Portada
        </Link>
        {twoPasses ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => print(BACK)}
              className={`${button} border border-navy bg-white text-navy hover:border-teal hover:text-teal`}
            >
              <Icon name="printer" className="size-4" />
              Imprimir portada
            </button>
            <button type="button" onClick={() => print()} className={`${button} bg-navy text-white hover:bg-teal`}>
              <Icon name="printer" className="size-4" />
              Imprimir resultados
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => print()} className={`${button} bg-navy text-white hover:bg-teal`}>
            <Icon name="printer" className="size-4" />
            Imprimir
          </button>
        )}
      </div>
      <ol className="mx-auto flex max-w-[1100px] flex-wrap gap-x-6 gap-y-1 px-4 pb-3 text-[12px] text-muted">
        {steps.map((step, i) => (
          <li key={i}>
            <span className="font-medium text-navy">{i + 1}.</span> {step}
          </li>
        ))}
        {!final && (
          <li className="font-medium text-[#b03a36]">Borrador: sale marcado como tal. Valídalo antes de entregarlo.</li>
        )}
      </ol>
    </div>
  );
}
