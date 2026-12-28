/**
 * Read the Algorithm Identification (algorithm name, version, manufacturer) that a DICOM SR
 * TID 1500 file records for its measurements, so candidates imported from SR keep model provenance.
 */
import { parseDicomBuffer } from "../dicomSr/dicomSrParser.ts";

export interface SrAlgorithm {
  name?: string;
  version?: string;
  manufacturer?: string;
}

function conceptMeaning(item: Record<string, unknown>): string {
  const cn = item.ConceptNameCodeSequence;
  const first = Array.isArray(cn) ? cn[0] : undefined;
  return first && typeof first === "object" ? String((first as Record<string, unknown>).CodeMeaning ?? "") : "";
}

export function readSrAlgorithm(bytes: ArrayBuffer | Uint8Array): SrAlgorithm {
  const ds = parseDicomBuffer(bytes);
  const found: SrAlgorithm = {};
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const n of node) walk(n);
      return;
    }
    if (!node || typeof node !== "object") return;
    const item = node as Record<string, unknown>;
    const meaning = conceptMeaning(item);
    const text = typeof item.TextValue === "string" ? item.TextValue.trim() : "";
    if (text && meaning === "Algorithm Name" && !found.name) found.name = text;
    if (text && meaning === "Algorithm Version" && !found.version) found.version = text;
    if (text && meaning === "Algorithm Manufacturer" && !found.manufacturer) found.manufacturer = text;
    for (const v of Object.values(item)) if (v && typeof v === "object") walk(v);
  };
  walk(ds);
  return found;
}
