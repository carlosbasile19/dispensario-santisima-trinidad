"use client";

import { useOptimistic, useState, useTransition } from "react";

import { Icon } from "@/components/crm/icons";
import { Switch } from "@/components/crm/switch";
import { cleanFeatures, CORE_MODULES, FEATURE_GROUPS, FEATURE_INFO, MAIN_CLINIC_ONLY, type Feature } from "@/lib/crm/features";
import { setClinicFeature } from "./actions";

// The features of a clinic as switches, grouped as the sidebar groups them,
// each in a tile with its icon and what it is for (after the "more features"
// pages of workspace settings). On a clinic's page a switch saves at once;
// in the new-clinic form (`clinicId` omitted) the switches travel with the
// form as feature:<key> fields.

function Tile({
  feature,
  on,
  locked,
  name,
  onChange,
}: {
  feature: Feature;
  on: boolean;
  locked: string | null;
  name?: string;
  onChange: (on: boolean) => void;
}) {
  const info = FEATURE_INFO[feature];
  return (
    <li className={`flex items-start gap-3 rounded-xl border px-4 py-3.5 transition-colors ${on ? "border-line bg-white" : "border-line bg-cream/60"}`}>
      <span className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-lg ${on ? "bg-mint/30 text-[#135c62]" : "bg-sand text-stone"}`}>
        <Icon name={info.icon} className="size-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-navy">{info.label}</span>
        <span className="mt-0.5 block text-[13px] text-muted">{info.description}</span>
        {locked && <span className="mt-1 block text-[12px] text-stone">{locked}</span>}
      </span>
      <Switch name={name} checked={on} disabled={Boolean(locked)} onCheckedChange={onChange} ariaLabel={info.label} />
    </li>
  );
}

export function FeatureSwitches({
  clinicId,
  features,
  isPrimary = false,
}: {
  clinicId?: string;
  features: Feature[];
  /** The main clinic can have every feature; a partner clinic, all but a few (MAIN_CLINIC_ONLY). */
  isPrimary?: boolean;
}) {
  // The new-clinic form keeps its own choice; a clinic's page shows the saved one.
  const [draft, setDraft] = useState(features);
  const [optimistic, setOptimistic] = useOptimistic(features);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const current = clinicId ? optimistic : draft;

  const toggle = (feature: Feature, on: boolean) => {
    const next = cleanFeatures(on ? [...current, feature] : current.filter((f) => f !== feature));
    setError(null);
    if (!clinicId) {
      setDraft(next);
      return;
    }
    startTransition(async () => {
      setOptimistic(next);
      const result = await setClinicFeature(clinicId, feature, on);
      if (result?.error) setError(result.error);
    });
  };

  return (
    <div className="flex flex-col gap-5 px-4 py-5 sm:px-5">
      {FEATURE_GROUPS.map(({ group, features: list }) => (
        <section key={group}>
          <h3 className="mb-2 text-[12px] tracking-[0.04em] text-stone uppercase">{group}</h3>
          <ul className="grid gap-3 lg:grid-cols-2">
            {list.map((feature) => {
              const requires = FEATURE_INFO[feature].requires;
              const mainOnly = isPrimary ? undefined : MAIN_CLINIC_ONLY[feature];
              const locked = mainOnly ?? (requires && !current.includes(requires) ? `Necesita «${FEATURE_INFO[requires].label}».` : null);
              return (
                <Tile
                  key={feature}
                  feature={feature}
                  on={current.includes(feature) && !mainOnly}
                  locked={locked}
                  name={clinicId ? undefined : `feature:${feature}`}
                  onChange={(on) => toggle(feature, on)}
                />
              );
            })}
          </ul>
        </section>
      ))}

      {error && (
        <p role="alert" className="text-sm text-[#b03a36]">
          {error}
        </p>
      )}

      <section>
        <h3 className="mb-2 text-[12px] tracking-[0.04em] text-stone uppercase">Siempre incluido</h3>
        <ul className="flex flex-wrap gap-2">
          {CORE_MODULES.map((module) => (
            <li key={module.label} className="inline-flex h-8 items-center gap-2 rounded-full border border-line bg-cream/60 px-3 text-[13px] text-ink">
              <Icon name={module.icon} className="size-4 text-stone" />
              {module.label}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
