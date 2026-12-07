import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import {
  buildNombreArchivoXlsx,
  COL_NUM,
  COL_PCT,
  COL_TXT,
  formatearPreviewNumero,
  formatearPreviewPorcentaje,
  formatearPreviewTexto,
} from "../utils/exportacionPgp";

const PREVIEW_FILAS = 10;

function IconDownload({ className }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M12 3v12m0 0l4-4m-4 4l-4-4M5 21h14" />
    </svg>
  );
}

function IconSheet({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="3" width="18" height="18" rx="2" stroke="#22c55e" fill="#ecfdf5" />
      <path d="M8 7h8M8 11h8M8 15h5" stroke="#15803d" />
    </svg>
  );
}

function valorCeldaExcel(col, fila) {
  const raw = fila[col.id];
  if (col.tipo === COL_NUM || col.tipo === COL_PCT) {
    if (raw === null || raw === undefined || raw === "") return "";
    const n = Number(raw);
    return Number.isFinite(n) ? n : "";
  }
  return raw ?? "";
}

function valorPreview(col, fila) {
  const raw = fila[col.id];
  if (col.formatPreview) return col.formatPreview(raw, fila);
  if (col.tipo === COL_NUM) return formatearPreviewNumero(raw);
  if (col.tipo === COL_PCT) return formatearPreviewPorcentaje(raw);
  return formatearPreviewTexto(raw);
}

function generarWorkbook({ columnas, filas }) {
  const aoa = [];
  const headerRowIndex = 0;
  aoa.push(columnas.map((c) => c.titulo));

  (filas || []).forEach((fila) => {
    aoa.push(columnas.map((c) => valorCeldaExcel(c, fila)));
  });

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  const dataStart = headerRowIndex + 1;
  for (let r = dataStart; r < aoa.length; r++) {
    columnas.forEach((col, cIdx) => {
      if (col.tipo !== COL_NUM && col.tipo !== COL_PCT) return;
      const addr = XLSX.utils.encode_cell({ r, c: cIdx });
      const cell = ws[addr];
      if (cell && typeof cell.v === "number") {
        cell.t = "n";
        cell.z = col.tipo === COL_PCT ? "0.00" : "#,##0";
      }
    });
  }

  const widths = columnas.map((col, cIdx) => {
    let maxLen = col.titulo.length;
    for (let r = headerRowIndex; r < aoa.length; r++) {
      const cellVal = aoa[r]?.[cIdx];
      const len = String(cellVal ?? "").length;
      if (len > maxLen) maxLen = len;
    }
    return { wch: Math.min(Math.max(maxLen + 2, 10), 48) };
  });
  ws["!cols"] = widths;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Datos");
  return wb;
}

export function ModalPreviewExcel({
  abierto,
  onCerrar,
  tituloReporte,
  nombreArchivo,
  metaNota,
  filtros,
  columnas,
  filas,
  cargandoFilas = false,
  errorCarga = null,
}) {
  const totalFilas = filas?.length ?? 0;
  const previewFilas = useMemo(
    () => (filas || []).slice(0, PREVIEW_FILAS),
    [filas]
  );
  const fechaGen = useMemo(() => new Date().toLocaleString("es-CO"), [abierto]);

  const descargar = useCallback(() => {
    if (!totalFilas || !columnas?.length || cargandoFilas) return;
    const wb = generarWorkbook({ columnas, filas });
    XLSX.writeFile(wb, nombreArchivo);
    onCerrar();
  }, [cargandoFilas, columnas, filas, nombreArchivo, onCerrar, totalFilas]);

  useEffect(() => {
    if (!abierto) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onCerrar();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [abierto, onCerrar]);

  useEffect(() => {
    if (!abierto) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [abierto]);

  if (!abierto) return null;

  const modalJsx = (
    <div
      className="fixed inset-0 z-[99999] bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
      role="presentation"
      onClick={onCerrar}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-preview-excel-titulo"
        className="max-w-5xl w-full bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div className="flex gap-3 min-w-0">
            <IconSheet className="w-10 h-10 shrink-0" />
            <div className="min-w-0">
              <h2 id="modal-preview-excel-titulo" className="text-sm font-extrabold text-[#1B2A59]">
                Vista Previa · {tituloReporte}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5 truncate" title={nombreArchivo}>
                {nombreArchivo} · {fechaGen}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCerrar}
            className="text-slate-400 hover:text-[#D81B60] text-xl font-bold px-2 cursor-pointer"
            aria-label="Cerrar"
          >
            ×
          </button>
        </header>

        <div className="px-5 py-3 border-b border-slate-100 bg-[#FDF7F9] shrink-0 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {(filtros || []).map((f, i) => (
              <span
                key={`${f.etiqueta}-${i}`}
                className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-white border border-[#F2C6D4] text-slate-700"
              >
                <span className="text-[#D81B60]">{f.etiqueta}:</span> {f.valor}
              </span>
            ))}
          </div>
          <p className="text-xs text-[#1B2A59] font-semibold">
            Total a exportar: {totalFilas.toLocaleString("es-CO")} registros filtrados
            {totalFilas > 0 && (
              <span className="text-slate-500 font-normal">
                {" "}
                (vista previa de las primeras {Math.min(PREVIEW_FILAS, totalFilas)} filas)
              </span>
            )}
          </p>
        </div>

        <div className="flex-1 min-h-0 overflow-auto px-5 py-3">
          {cargandoFilas ? (
            <p className="text-sm text-[#1B2A59] text-center py-12 flex flex-col items-center gap-2">
              <span className="w-6 h-6 border-2 border-[#F2C6D4] border-t-[#D81B60] rounded-full animate-spin" />
              Cargando registros completos para exportar…
            </p>
          ) : errorCarga ? (
            <p className="text-sm text-[#D81B60] text-center py-12">{errorCarga}</p>
          ) : totalFilas === 0 ? (
            <p className="text-sm text-slate-500 text-center py-12">
              No hay registros con los filtros aplicados para exportar
            </p>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-auto max-h-[360px]">
              <table className="w-full text-[11px] border-collapse min-w-[640px]">
                <thead className="bg-[#F8E5EC] text-[#1B2A59] sticky top-0">
                  <tr>
                    {columnas.map((c) => (
                      <th key={c.id} className="border border-[#F2C6D4] px-2 py-2 text-left font-bold">
                        {c.titulo}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {previewFilas.map((fila, idx) => (
                    <tr
                      key={idx}
                      className={
                        fila._filaDestacada
                          ? "bg-[#EEF2FF] font-semibold text-[#1B2A59] border-t border-[#C7D2FE]"
                          : "hover:bg-slate-50/80"
                      }
                    >
                      {columnas.map((c) => (
                        <td
                          key={c.id}
                          className={`border border-slate-100 px-2 py-1.5 ${
                            c.tipo === COL_NUM || c.tipo === COL_PCT ? "text-right font-mono" : ""
                          }`}
                        >
                          {valorPreview(c, fila)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <footer className="px-5 py-4 border-t border-slate-100 flex flex-wrap justify-end gap-2 shrink-0 bg-white">
          <button
            type="button"
            onClick={onCerrar}
            className="bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={totalFilas === 0 || cargandoFilas}
            onClick={descargar}
            className="bg-[#D81B60] hover:bg-[#B8144F] disabled:opacity-45 disabled:cursor-not-allowed text-white px-5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 shadow-sm cursor-pointer"
          >
            <IconDownload className="w-4 h-4" />
            Descargar Excel (.xlsx)
          </button>
        </footer>
      </div>
    </div>
  );

  return createPortal(modalJsx, document.body);
}

/**
 * Botón discreto + modal. Props: tituloReporte, nombreArchivo, metaNota, filtros, columnas, filas
 */
export function BotonExportarExcel({
  tituloReporte,
  nombreArchivo,
  metaNota,
  filtros = [],
  columnas = [],
  filas = [],
  resolverFilasAsync,
  totalFilasReferencia,
  className = "",
}) {
  const [abierto, setAbierto] = useState(false);
  const [filasResueltas, setFilasResueltas] = useState(null);
  const [cargandoFilas, setCargandoFilas] = useState(false);
  const [errorCarga, setErrorCarga] = useState(null);

  const totalEstatico = filas?.length ?? 0;
  const totalHint =
    typeof totalFilasReferencia === "number" ? totalFilasReferencia : totalEstatico;
  const filasEfectivas = filasResueltas ?? filas;
  const archivo =
    nombreArchivo || buildNombreArchivoXlsx(["PGP", tituloReporte?.replace(/\s+/g, "_")]);

  const abrirPreview = useCallback(async () => {
    setAbierto(true);
    setErrorCarga(null);
    if (!resolverFilasAsync) {
      setFilasResueltas(null);
      return;
    }
    setCargandoFilas(true);
    setFilasResueltas(null);
    try {
      const resultado = await resolverFilasAsync();
      setFilasResueltas(Array.isArray(resultado) ? resultado : []);
    } catch {
      setErrorCarga("No se pudieron cargar los datos para exportar. Intente de nuevo.");
      setFilasResueltas([]);
    } finally {
      setCargandoFilas(false);
    }
  }, [resolverFilasAsync]);

  const cerrar = useCallback(() => {
    setAbierto(false);
    setFilasResueltas(null);
    setErrorCarga(null);
    setCargandoFilas(false);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={abrirPreview}
        title={`Vista previa y descarga Excel (${totalHint.toLocaleString("es-CO")} registros filtrados)`}
        className={`opacity-25 group-hover:opacity-100 focus:opacity-100 hover:!opacity-100 text-slate-400 hover:text-[#D81B60] hover:bg-[#FFF0F5] border border-transparent hover:border-[#F2C6D4] p-1.5 rounded-lg transition-all duration-200 flex items-center gap-1.5 cursor-pointer ${className}`}
      >
        <IconDownload className="w-4 h-4" />
        <span className="hidden sm:inline text-[11px] font-semibold">Excel</span>
      </button>
      <ModalPreviewExcel
        abierto={abierto}
        onCerrar={cerrar}
        tituloReporte={tituloReporte}
        nombreArchivo={archivo}
        metaNota={metaNota}
        filtros={filtros}
        columnas={columnas}
        filas={filasEfectivas}
        cargandoFilas={cargandoFilas}
        errorCarga={errorCarga}
      />
    </>
  );
}

/** Envuelve tabla/gráfica con `group` y posiciona el botón arriba a la derecha. */
export function ContenedorExportable({
  children,
  className = "",
  exportar,
  barraExtra,
}) {
  if (!exportar) {
    return <div className={className}>{children}</div>;
  }
  return (
    <div className={`group relative ${className}`}>
      <div className="absolute top-2 right-2 z-20 flex items-center gap-1">
        {barraExtra}
        <BotonExportarExcel {...exportar} />
      </div>
      {children}
    </div>
  );
}