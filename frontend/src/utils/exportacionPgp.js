/** Utilidades compartidas para exportación Excel en cliente (sin backend). */

export function sanitizarNombreArchivo(texto) {
  return String(texto || "reporte")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 120);
}

export function buildNombreArchivoXlsx(partes) {
  const base = partes.filter(Boolean).join("_");
  return `${sanitizarNombreArchivo(base) || "PGP_export"}.xlsx`;
}

export function formatearPreviewNumero(valor) {
  if (valor === null || valor === undefined || valor === "") return "—";
  const n = Number(valor);
  if (Number.isNaN(n)) return String(valor);
  return `$ ${Math.round(n).toLocaleString("es-CO")}`;
}

export function formatearPreviewTexto(valor) {
  if (valor === null || valor === undefined || valor === "") return "—";
  return String(valor);
}

export function formatearPreviewPorcentaje(valor) {
  if (valor === null || valor === undefined || valor === "") return "—";
  const n = Number(valor);
  if (Number.isNaN(n)) return String(valor);
  return `${n.toLocaleString("es-CO", { maximumFractionDigits: 1 })}%`;
}

export const COL_NUM = "numero";
export const COL_TXT = "texto";
export const COL_PCT = "porcentaje";