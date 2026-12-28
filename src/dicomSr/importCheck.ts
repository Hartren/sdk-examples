/**
 * Checks that an imported DICOM SR belongs to the patient and study of the report it goes into.
 */

export interface SrOrigin {
  patientId?: string;
  patientName?: string;
  studyUid?: string;
}

export type PatientMatch = "same" | "different" | "unsure";

const normalizeId = (v?: string) => (v ?? "").trim().toLowerCase();
/** Compares the first (alphabetic) name group and ignores case, "^" and extra spaces. */
const normalizeName = (v?: string) => (v ?? "").split("=")[0].replace(/[\^\s]+/g, " ").trim().toLowerCase();

/**
 * Two files are from the same patient only when their patient IDs match. A name alone is not enough,
 * and an equal ID with another name needs a person to look at it.
 */
export function comparePatients(a: SrOrigin, b: SrOrigin): PatientMatch {
  const [idA, idB] = [normalizeId(a.patientId), normalizeId(b.patientId)];
  const [nameA, nameB] = [normalizeName(a.patientName), normalizeName(b.patientName)];
  const namesDiffer = !!nameA && !!nameB && nameA !== nameB;
  if (idA && idB) {
    if (idA !== idB) return "different";
    return namesDiffer ? "unsure" : "same";
  }
  return namesDiffer ? "different" : "unsure";
}

export type ImportCheck = "ok" | "other-patient" | "unsure-patient" | "other-study";

/**
 * @param reportOrigins files whose items are already in Report Data
 * @param priorOrigins  files already added as prior reports (these come from other studies by design)
 */
export function checkImport(
  incoming: SrOrigin,
  reportOrigins: readonly SrOrigin[],
  priorOrigins: readonly SrOrigin[],
  asPrior: boolean,
): ImportCheck {
  const patients = [...reportOrigins, ...priorOrigins].map((o) => comparePatients(incoming, o));
  if (patients.includes("different")) return "other-patient";
  if (patients.length > 0 && !patients.includes("same")) return "unsure-patient";
  if (!asPrior && reportOrigins.length > 0 && !reportOrigins.some((o) => !!o.studyUid && o.studyUid === incoming.studyUid)) {
    return "other-study";
  }
  return "ok";
}

export function patientLabel(o: SrOrigin): string {
  const name = (o.patientName ?? "").split("=")[0].replace(/\^+/g, " ").trim();
  const id = (o.patientId ?? "").trim();
  if (!name && !id) return "a patient who is not named in the file";
  return (name || "no name") + (id ? " (ID " + id + ")" : " (no ID)");
}
