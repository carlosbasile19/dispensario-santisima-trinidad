import "server-only";
import { cache } from "react";

import { localDay, localTime } from "@/lib/crm/clinic";
import { reportPet } from "@/lib/crm/pets";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/database.types";
import { patientFacts, type PatientFacts } from "./reference";
import { storedSections } from "./report";
import { PATIENT_TYPES, type PatientType, type ReportContent, type ReportPatient, type ReportSigner } from "./types";

// Reads of the laboratory's reports, as the signed-in member (RLS decides
// what comes back: a doctor only gets their own patients' reports).

type Status = Database["public"]["Enums"]["lab_report_status"];

const REPORT_FIELDS =
  "id, number, status, revision, patient_id, appointment_id, patient_type, sampled_at, requested_by, notes, sections, summary, patient_snapshot, signer, finalized_at, finalized_by, reopened_at, reopen_reason, created_by, created_at, updated_at";
const PET_FIELDS = "kind, species, breed, owner_first_name, owner_last_name, owner_id_type, owner_id_number";
const PATIENT_FIELDS = `id, first_name, last_name, id_type, id_number, birth_date, estimated_birth_date, sex, phone, phone_e164, whatsapp_consent, ${PET_FIELDS}`;

/** Today's record of the report's patient. A pet's phone and consent are its owner's. */
export type LabPatient = ReportPatient & {
  id: string;
  phone: string | null;
  phone_e164: string | null;
  whatsapp_consent: boolean | null;
};

/** The patient row as the select returns it. */
type PatientRow = Omit<LabPatient, "pet"> & {
  kind: string;
  species: string | null;
  breed: string | null;
  owner_first_name: string | null;
  owner_last_name: string | null;
  owner_id_type: string | null;
  owner_id_number: string | null;
};

const livePatientOf = (row: PatientRow): LabPatient => ({
  id: row.id,
  first_name: row.first_name,
  last_name: row.last_name,
  id_type: row.id_type,
  id_number: row.id_number,
  birth_date: row.birth_date,
  estimated_birth_date: row.estimated_birth_date,
  sex: row.sex,
  phone: row.phone,
  phone_e164: row.phone_e164,
  whatsapp_consent: row.whatsapp_consent,
  pet: reportPet(row),
});

export type LabReport = {
  id: string;
  number: number;
  status: Status;
  revision: number;
  patientId: string;
  appointmentId: string | null;
  content: ReportContent;
  summary: string[];
  /** The patient as the report identifies them: the copy made at validation, else today's record. */
  patient: ReportPatient;
  /** Today's record (phone and WhatsApp consent for sending). */
  livePatient: LabPatient | null;
  signer: ReportSigner | null;
  finalizedAt: string | null;
  finalizedBy: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  /** Sex and age on the day of the sample, which pick the reference intervals. */
  facts: PatientFacts;
};

const asPatient = (value: unknown): ReportPatient | null => {
  if (typeof value !== "object" || value === null) return null;
  const p = value as Record<string, unknown>;
  const text = (key: string) => (typeof p[key] === "string" ? (p[key] as string) : null);
  return {
    first_name: text("first_name") ?? "",
    last_name: text("last_name") ?? "",
    id_type: text("id_type"),
    id_number: text("id_number"),
    birth_date: text("birth_date"),
    // Copies of patients who gave an age instead of a birth date (none before Edad).
    estimated_birth_date: text("estimated_birth_date"),
    sex: text("sex"),
    // A pet's copy carries its species and owner (reports validated before Mascotas have none).
    pet: reportPet(p),
  };
};

const asSigner = (value: unknown): ReportSigner | null => {
  if (typeof value !== "object" || value === null) return null;
  const s = value as Record<string, unknown>;
  const text = (key: string) => (typeof s[key] === "string" && (s[key] as string).trim() ? (s[key] as string) : null);
  const name = text("name");
  return name ? { name, title: text("title") ?? "", id_number: text("id_number"), registry: text("registry"), college: text("college") } : null;
};

type Row = Database["public"]["Tables"]["lab_reports"]["Row"] & { patients: PatientRow | null };

function toReport(row: Row): LabReport {
  const live = row.patients ? livePatientOf(row.patients) : null;
  const snapshot = row.status === "final" ? asPatient(row.patient_snapshot) : null;
  const patient: ReportPatient = snapshot ??
    (live
      ? { first_name: live.first_name, last_name: live.last_name, id_type: live.id_type, id_number: live.id_number, birth_date: live.birth_date, estimated_birth_date: live.estimated_birth_date, sex: live.sex, pet: live.pet }
      : { first_name: "Paciente", last_name: "", id_type: null, id_number: null, birth_date: null, estimated_birth_date: null, sex: null });
  const sampledDay = localDay(row.sampled_at);
  const patientType = (PATIENT_TYPES as readonly string[]).includes(row.patient_type) ? (row.patient_type as PatientType) : "contado";
  return {
    id: row.id,
    number: row.number,
    status: row.status,
    revision: row.revision,
    patientId: row.patient_id,
    appointmentId: row.appointment_id,
    content: {
      sections: storedSections(row.sections),
      notes: row.notes ?? "",
      requestedBy: row.requested_by ?? "",
      patientType,
      sampledDay,
      sampledTime: localTime(row.sampled_at),
    },
    summary: row.summary ?? [],
    patient,
    livePatient: live,
    signer: asSigner(row.signer),
    finalizedAt: row.finalized_at,
    finalizedBy: row.finalized_by,
    reopenedAt: row.reopened_at,
    reopenReason: row.reopen_reason,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    facts: patientFacts(patient, sampledDay),
  };
}

/** One report the member may see, or null. */
export const getLabReport = cache(async (id: string) => {
  const supabase = await createClient();
  const { data } = await supabase
    .from("lab_reports")
    .select(`${REPORT_FIELDS}, patients(${PATIENT_FIELDS})`)
    .eq("id", id)
    .maybeSingle();
  return data ? toReport(data as unknown as Row) : null;
});

/**
 * What a pet's report starts its rows with: for each catalog test, the
 * reference typed on the newest validated reports of pets of the same
 * species (see withPetReferences). Only reports the member sees count.
 */
export async function petReferences(species: string, exceptReport: string): Promise<Record<string, string>> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("lab_reports")
    .select("sections, patients!inner(species)")
    .eq("status", "final")
    .eq("patients.species", species)
    .neq("id", exceptReport)
    .order("finalized_at", { ascending: false })
    .limit(20);
  const references: Record<string, string> = {};
  for (const report of data ?? []) {
    for (const section of storedSections(report.sections)) {
      for (const row of section.rows) {
        if (row.test && row.refText.trim() && !(row.test in references)) references[row.test] = row.refText;
      }
    }
  }
  return references;
}

export type LabSettings = Database["public"]["Tables"]["lab_settings"]["Row"];

export const getLabSettings = cache(async (): Promise<LabSettings | null> => {
  const supabase = await createClient();
  const { data } = await supabase.from("lab_settings").select("clinic_id, signer_name, signer_title, signer_id_number, signer_registry, signer_college, signer_signature, updated_at, updated_by").maybeSingle();
  return data;
});

/** The signer as a validated report will carry it. */
export const signerOf = (settings: LabSettings | null): ReportSigner | null =>
  settings
    ? {
        name: settings.signer_name,
        title: settings.signer_title,
        id_number: settings.signer_id_number,
        registry: settings.signer_registry,
        college: settings.signer_college,
      }
    : null;

export type Delivery = Omit<Database["public"]["Tables"]["lab_report_deliveries"]["Row"], "clinic_id">;

export async function getDeliveries(reportId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("lab_report_deliveries")
    .select("id, report_id, revision, channel, status, created_at, created_by, automatic, delivered_at, error, error_code, failed_at, read_at, to_phone, wamid")
    .eq("report_id", reportId)
    .order("created_at", { ascending: false })
    .limit(30);
  return data ?? [];
}

export type ReportListItem = {
  id: string;
  number: number;
  status: Status;
  revision: number;
  summary: string[];
  sampledAt: string;
  updatedAt: string;
  finalizedAt: string | null;
  patient: {
    id: string;
    first_name: string;
    last_name: string;
    id_type: string | null;
    id_number: string | null;
    kind: string;
    species: string | null;
    breed: string | null;
    owner_first_name: string | null;
    owner_last_name: string | null;
  } | null;
  delivered: string[];
  /** How far the report got on WhatsApp: its best send ("read" beats "delivered"…), or a failure. */
  whatsApp: "sending" | "sent" | "delivered" | "read" | "failed" | null;
};

const WHATSAPP_RANK = ["failed", "sending", "sent", "delivered", "read"] as const;

/** The furthest any of the report's WhatsApp sends got. */
function whatsAppState(deliveries: { channel: string; status: string }[]): ReportListItem["whatsApp"] {
  let best = -1;
  for (const d of deliveries) {
    if (d.channel === "whatsapp") best = Math.max(best, WHATSAPP_RANK.indexOf(d.status as (typeof WHATSAPP_RANK)[number]));
  }
  return best < 0 ? null : WHATSAPP_RANK[best];
}

/** A bounded page of reports, filtered before pagination and ordered by a unique pair. */
export async function listLabReports({ status, patientId, search = "", limit = 50, offset = 0 }: {
  status?: Status;
  patientId?: string;
  search?: string;
  limit?: number;
  offset?: number;
}) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .rpc("search_lab_reports_page", {
      query: search, report_status: status, patient: patientId, page_offset: offset, page_size: limit,
    })
    .select("id, number, status, revision, summary, sampled_at, updated_at, finalized_at, patients(id, first_name, last_name, id_type, id_number, kind, species, breed, owner_first_name, owner_last_name), lab_report_deliveries(channel, status)");
  if (error) throw new Error("No se pudieron cargar los informes de laboratorio.");
  return (data ?? []).map(
    (row): ReportListItem => ({
      id: row.id,
      number: row.number,
      status: row.status,
      revision: row.revision,
      summary: row.summary ?? [],
      sampledAt: row.sampled_at,
      updatedAt: row.updated_at,
      finalizedAt: row.finalized_at,
      patient: row.patients,
      delivered: [
        ...new Set(
          (row.lab_report_deliveries ?? [])
            .filter((d) => ["done", "sent", "delivered", "read"].includes(d.status))
            .map((d) => d.channel),
        ),
      ],
      whatsApp: whatsAppState(row.lab_report_deliveries ?? []),
    }),
  );
}

/** How many drafts and validated reports the member sees. */
export async function countLabReports() {
  const supabase = await createClient();
  const [drafts, finals] = await Promise.all([
    supabase.from("lab_reports").select("id", { count: "exact", head: true }).eq("status", "draft"),
    supabase.from("lab_reports").select("id", { count: "exact", head: true }).eq("status", "final"),
  ]);
  return { drafts: drafts.count ?? 0, finals: finals.count ?? 0 };
}
