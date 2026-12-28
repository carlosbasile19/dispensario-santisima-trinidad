// CULTIVOS.xls. The three urine sheets are different outcomes of the same
// exam. The cover, date and time already come from the report.
import type { CategoryKey, ReportRow, TestDef } from "./types";

/** The first name is also the short caption while dictating. */
export const CULTURE_NAMES = {
  urocultivo: ["Urocultivo", "uro cultivo", "cultivo de orina", "cultivo orina"],
  cultivo_uretral: ["Cultivo de secreción uretral", "cultivo uretral", "secreción uretral"],
  cultivo_faringeo: ["Cultivo de exudado faríngeo", "cultivo faríngeo", "exudado faríngeo", "cultivo de garganta"],
  antibiograma: ["Antibiograma"],
} as const;

// ANTIBIOG and uro+ each list 55 drugs. Keep the entries unique to either
// sheet and make the workbook spellings searchable.
const DRUGS: readonly [key: string, label: string, keywords?: string][] = [
  ["penicilina_g", "Penicilina G"],
  ["ampicilina", "Ampicilina"],
  ["piperacilina", "Piperacilina"],
  ["oxacilina", "Oxacilina"],
  ["ticarcilina", "Ticarcilina"],
  ["carbenicilina", "Carbenicilina"],
  ["rifampicina", "Rifampicina", "rifampicilina"],
  ["tetraciclina", "Tetraciclina"],
  ["amoxicilina_clavulanico", "Amoxicilina / ácido clavulánico", "amoxacilina ac clavul amoxicilina clavulanato"],
  ["trimetoprim_sulfametoxazol", "Trimetoprim / sulfametoxazol", "trimetoprima sulfamet cotrimoxazol"],
  ["piperacilina_tazobactam", "Piperacilina / tazobactam"],
  ["sulbactam_ampicilina", "Sulbactam / ampicilina"],
  ["sulbactam_cefoperazona", "Sulbactam / cefoperazona"],
  ["vancomicina", "Vancomicina"],
  ["aztreonam", "Aztreonam"],
  ["amikacina", "Amikacina"],
  ["gentamicina", "Gentamicina"],
  ["netilmicina", "Netilmicina"],
  ["kanamicina", "Kanamicina"],
  ["tobramicina", "Tobramicina"],
  ["imipenem", "Imipenem"],
  ["eritromicina", "Eritromicina"],
  ["azitromicina", "Azitromicina"],
  ["claritromicina", "Claritromicina"],
  ["clindamicina", "Clindamicina"],
  ["cloranfenicol", "Cloranfenicol"],
  ["nitrofurantoina", "Nitrofurantoína"],
  ["ciprofloxacina", "Ciprofloxacina", "ciprofloxacino"],
  ["lomefloxacina", "Lomefloxacina"],
  ["norfloxacina", "Norfloxacina"],
  ["ofloxacina", "Ofloxacina"],
  ["levofloxacina", "Levofloxacina", "levofloxacino"],
  ["cinoxacin", "Cinoxacín"],
  ["cefazolina", "Cefazolina"],
  ["cefalotina", "Cefalotina"],
  ["cefamandol", "Cefamandol"],
  ["cefonicid", "Cefonicid"],
  ["cefuroxima_sodica", "Cefuroxima sódica"],
  ["cefotetan", "Cefotetán"],
  ["cefoxitina", "Cefoxitina"],
  ["cefaclor", "Cefaclor"],
  ["ceftibuten", "Ceftibuten"],
  ["cefmetazol", "Cefmetazol"],
  ["cefoperazona", "Cefoperazona", "cefoperazone"],
  ["cefotaxima", "Cefotaxima"],
  ["ceftriaxona", "Ceftriaxona"],
  ["cefepime", "Cefepime"],
  ["ceftazidima", "Ceftazidima"],
  ["ceftizoxima", "Ceftizoxima"],
  ["cefixima", "Cefixima"],
  ["cefuroxima_axetil", "Cefuroxima axetil (oral)"],
  ["netromicina", "Netromicina"],
  ["linezolid", "Linezolid"],
  ["ertapenem", "Ertapenem", "ertopenem"],
  ["acido_nalidixico", "Ácido nalidíxico"],
  ["enoxacina", "Enoxacina"],
  ["meropenem", "Meropenem"],
];

const SUSCEPTIBILITY = ["Sensible", "Intermedio", "Resistente"] as const;

// A drug may have different results for two specimens on the same report.
// Test keys also identify corrections and replacements in the dictation review.
const scopes: Partial<Record<CategoryKey, string>> = {
  microbiologia: "",
  urocultivo: "uro_",
  cultivo_uretral: "uretral_",
  cultivo_faringeo: "faringeo_",
};

// Dictation sends a single drug key and the specimen's category. The saved
// row carries both in its key, so the usual merge and review work unchanged.
export const ANTIBIOTICS: TestDef[] = DRUGS.map(([key, label, keywords]) => ({
  category: "microbiologia",
  key: `atb_${key}`,
  label,
  keywords,
  kind: "option",
  options: SUSCEPTIBILITY,
}));

export const ANTIBIOGRAMS: Partial<Record<CategoryKey, TestDef[]>> = {};
const drugKeys = new Map<string, string>();
for (const [category, prefix] of Object.entries(scopes)) {
  const area = category as CategoryKey;
  ANTIBIOGRAMS[area] = ANTIBIOTICS.map((drug) => {
    const key = prefix + drug.key;
    drugKeys.set(key, drug.key);
    return { ...drug, category: area, key };
  });
}

export const isAntibiotic = (key: string | null) => key !== null && drugKeys.has(key);
export const dictationKey = (key: string) => drugKeys.get(key) ?? key;
export const specimenKey = (key: string, category: CategoryKey) => key.startsWith("atb_") ? (scopes[category] ?? "") + key : key;

/** Expand only the workbook codes and their spoken equivalents. */
export function susceptibility(value: string) {
  switch (value.trim().toLowerCase().replace(/\.$/, "")) {
    case "s":
    case "ese":
    case "sensible":
    case "susceptible":
      return "Sensible";
    case "i":
    case "intermedio":
    case "intermedia":
      return "Intermedio";
    case "r":
    case "erre":
    case "resistente":
      return "Resistente";
    default: return null;
  }
}

export function antibiogramTotals(rows: readonly Pick<ReportRow, "test" | "value">[]) {
  const counts = { Sensible: 0, Intermedio: 0, Resistente: 0 };
  for (const row of rows) {
    if (!isAntibiotic(row.test)) continue;
    const answer = susceptibility(row.value);
    if (answer) counts[answer]++;
  }
  return counts;
}
