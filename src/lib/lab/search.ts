// Finding tests and panels in the catalog, and the panels a visit's
// services point at ("Hematología completa" booked → that panel suggested).

import { CATEGORY, PANELS, TESTS, panelTests } from "./catalog";
import { CULTURE_NAMES, isAntibiotic } from "./cultures";
import type { CategoryKey, PanelDef, TestDef } from "./types";

export const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Expand the workbook's "Hep" and "Ig M" spellings in search and live dictation. */
export const expandMarkerNames = (text: string) => text
  .replace(/\bhep (?=[abc]\b|chagas?\b)/g, "hepatitis ")
  .replace(/\big ([gm])\b/g, "ig$1");

const catalogQuery = (query: string) => expandMarkerNames(normalize(query));

/** Match normalized catalog entries in reports, quotes and the price list. */
export function catalogMatcher(query: string) {
  const words = catalogQuery(query).split(" ").filter(Boolean);
  // Enter in Presupuesto adds the first match. Keep a single test search
  // from selecting a combined profile, or matching the "a" in "hepatitis".
  const types = words.includes("hepatitis") ? words.filter((word) => /^[abc]$/.test(word)) : [];
  const chagasOnly = words.length === 1 && /^chagas?$/.test(words[0]);
  return (text: string) => {
    if (!words.every((word) => text.includes(word))) return false;
    if (chagasOnly && text.includes("hepatitis")) return false;
    if (!types.length) return true;
    const letters = text.split(" ").filter((word) => /^[abc]$/.test(word));
    return letters.length === types.length && types.every((type) => letters.includes(type));
  };
}

const panelText = (panel: PanelDef) => `${panel.title} ${panel.description ?? ""} ${panel.keywords ?? ""} ${CATEGORY[panel.category].title}`;
const testText = (test: TestDef) => `${test.label} ${test.keywords ?? ""} ${test.unit ?? ""} ${CATEGORY[test.category].title}`;

export function searchCatalog(query: string, category: CategoryKey | "all") {
  const inCategory = <T extends { category: CategoryKey }>(item: T) => category === "all" || item.category === category;
  const q = query.trim();
  const matches = catalogMatcher(q);
  const panels = PANELS.filter((panel) => inCategory(panel) && (!q || matches(normalize(panelText(panel)))));
  // The exam has its own drug picker. Only offer individual susceptibilities
  // here when searching for a drug, not 57 more rows per specimen.
  const tests = Object.values(TESTS).filter((test) => {
    if (!inCategory(test)) return false;
    if (isAntibiotic(test.key)) return !!q && matches(normalize(`${test.label} ${test.keywords ?? ""}`));
    return !q || matches(normalize(testText(test)));
  });
  return { panels, tests };
}

/** Panels whose name a visit's services mention, best match first. */
export function suggestPanels(serviceNames: string[]) {
  const found = new Set<string>();
  for (const name of serviceNames.map(catalogQuery)) {
    if (!name) continue;
    const exact = PANELS.find((panel) => normalize(panel.title) === name);
    if (exact) {
      found.add(exact.key);
      continue;
    }
    // Only suggest a combined profile when the service names the combination.
    // A booking for Chagas alone still refers to the standalone test.
    if (/\bhepatitis\b/.test(name)) {
      if (/\bhepatitis (?:a b (?:y )?c (?:y )?)?chagas?\b/.test(name)) found.add("hepatitis_chagas");
      else if (/\bhepatitis a b (?:y )?c\b/.test(name)) found.add("hepatitis_abc");
      else if (/\bhepatitis a (?:y )?b\b/.test(name)) found.add("hepatitis_ab");
      continue;
    }
    // Match the specimen before partial matches like "orina" or "cultivo".
    const culture = Object.entries(CULTURE_NAMES).find(([, phrases]) => phrases.some((phrase) => name.includes(normalize(phrase))));
    if (culture) {
      found.add(culture[0]);
      continue;
    }
    for (const panel of PANELS) {
      if (panel.key in CULTURE_NAMES || panel.key.startsWith("hepatitis_")) continue;
      const words = [panel.title, ...(panel.keywords ?? "").split(" ")].map(normalize).filter((w) => w.length > 4);
      if (words.some((word) => name.includes(word) || word.includes(name))) {
        found.add(panel.key);
        break;
      }
    }
  }
  return [...found].slice(0, 6);
}

export const panelSize = (panel: PanelDef) => panelTests(panel).length;
