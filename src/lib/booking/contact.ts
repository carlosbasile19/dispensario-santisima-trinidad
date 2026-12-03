// Who a public page speaks for: the clinic's name and how to reach it. The
// main clinic's pages (/agendar, /informacion) use its site details; a
// partner clinic's pages live under /c/<slug>/ and use what the platform
// knows about that clinic. Shared by server and client code.

import { ADDRESS_SHORT, LEGAL_NAME, MAPS_URL, PHONE_DISPLAY, PHONE_TEL, WHATSAPP_URL } from "@/lib/site-config";
import { isBookingPhone, normalizePhone } from "./phone";

export type ClinicContact = {
  /** As patients read it: "Santísima Trinidad". */
  name: string;
  /** Who keeps the patient's details, for the consent text. */
  legalName: string;
  isPrimary: boolean;
  /** Where its public pages hang from: "" for the main clinic, "/c/<slug>" for a partner. */
  basePath: string;
  phone: string | null;
  phoneTel: string | null;
  /** A chat with the clinic, when its phone is a mobile. */
  whatsappUrl: string | null;
  address: string | null;
  mapsUrl: string | null;
};

export const MAIN_CLINIC: ClinicContact = {
  name: "Santísima Trinidad",
  legalName: LEGAL_NAME,
  isPrimary: true,
  basePath: "",
  phone: PHONE_DISPLAY,
  phoneTel: PHONE_TEL,
  whatsappUrl: WHATSAPP_URL,
  address: ADDRESS_SHORT,
  mapsUrl: MAPS_URL,
};

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);

/** A clinic as public_clinic() and booking_calendar() describe it, or null when it is not one. */
export function clinicContact(value: unknown): ClinicContact | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const slug = text(raw.slug);
  const name = text(raw.name);
  if (!slug || !name) return null;
  if (raw.is_primary === true) return MAIN_CLINIC;

  const phone = text(raw.phone);
  const e164 = normalizePhone(phone);
  const address = text(raw.address);
  return {
    name,
    legalName: text(raw.legal_name) ?? name,
    isPrimary: false,
    basePath: `/c/${slug}`,
    phone,
    phoneTel: e164 ? `tel:${e164}` : null,
    whatsappUrl: isBookingPhone(e164) ? `https://wa.me/${e164.slice(1)}` : null,
    address,
    mapsUrl: address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : null,
  };
}

/** The slug in a contact's base path ("/c/dr-perez" → "dr-perez"), or undefined for the main clinic. */
export const clinicSlugOf = (contact: ClinicContact) => (contact.basePath ? contact.basePath.slice(3) : undefined);
