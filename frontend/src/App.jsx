import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  LabelList,
  ReferenceLine,
} from "recharts";
import faviconSvg from "../IMG/logo.svg";
import logoLiga from "../IMG/logo.png";
import {
  iniciarTourGuia,
  destruirGuiaActiva,
  tourTipoDesdeVista,
} from "./utils/guiaInteractiva";
import DocumentacionPage from "./pages/DocumentacionPage";
import { DESTINOS_APP } from "./data/documentacionData";
import { BotonExportarExcel, ContenedorExportable } from "./components/ExportarExcel";
import { useExportacionesApp } from "./hooks/useExportacionesApp";
import { filasExportDesdeDetallePacientes } from "./utils/exportBuildersApp";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000/api";

const AUTH_TOKEN_KEY = "nt_token";
const AUTH_USER_KEY = "nt_user";
const LEGACY_AUTH_LOCAL_KEYS = ["nt_token", "nt_user", "token", "usuario", "pgp_token", "pgp_user"];

function readStoredToken() {
  try {
    const raw = sessionStorage.getItem(AUTH_TOKEN_KEY);
    if (!raw || raw === "null" || raw === "undefined") return "";
    return raw;
  } catch {
    return "";
  }
}

function readStoredUser() {
  try {
    const raw = sessionStorage.getItem(AUTH_USER_KEY);
    if (!raw || raw === "null" || raw === "undefined") return null;
    return JSON.parse(raw);
  } catch {
    sessionStorage.removeItem(AUTH_USER_KEY);
    return null;
  }
}

/** Lee cuerpo de respuesta HTTP; si no es JSON, devuelve mensaje legible con código de estado. */
async function parseApiResponse(res) {
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const raw = await res.text();
  if (!raw) {
    return { ok: res.ok, data: null, raw: "", parseError: null };
  }
  if (contentType.includes("application/json") || raw.trim().startsWith("{")) {
    try {
      return { ok: res.ok, data: JSON.parse(raw), raw, parseError: null };
    } catch (parseError) {
      return { ok: res.ok, data: null, raw, parseError };
    }
  }
  return { ok: res.ok, data: null, raw, parseError: null };
}

const PATRON_FECHA_PGP = /^\d{4}-\d{2}-\d{2}$/;

function esFechaPgpValida(fecha) {
  return PATRON_FECHA_PGP.test(String(fecha || ""));
}

function normalizarTextoBusquedaPgp(texto) {
  return String(texto || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function cupsRelacionadosServicioPgp(catalogo, servicioElegido) {
  const q = String(servicioElegido || "").trim().toUpperCase();
  if (!q || !Array.isArray(catalogo)) return [];
  return [
    ...new Set(
      catalogo
        .filter((item) => String(item.servicio || "").trim().toUpperCase() === q)
        .map((item) => String(item.codserv || "").trim())
        .filter(Boolean)
    ),
  ];
}

function resolverServicioDesdeCodservPgp(catalogo, valorCodserv) {
  const codigoLimpio = String(valorCodserv || "").trim().toUpperCase();
  if (!codigoLimpio || !Array.isArray(catalogo)) return { servicio: "", vinculo: null };
  const exacta = catalogo.find(
    (item) => String(item.codserv || "").trim().toUpperCase() === codigoLimpio
  );
  if (exacta) return { servicio: exacta.servicio, vinculo: "cups" };
  const porPrefijo = catalogo.filter((item) =>
    String(item.codserv || "")
      .trim()
      .toUpperCase()
      .startsWith(codigoLimpio)
  );
  const serviciosUnicos = [...new Set(porPrefijo.map((item) => item.servicio))];
  if (serviciosUnicos.length === 1) return { servicio: serviciosUnicos[0], vinculo: "cups" };
  return { servicio: "", vinculo: null };
}

function resolverCodservConsultaApiPgp(vinculo, servicio, codservVisual, catalogo) {
  const serv = String(servicio || "").trim();
  if (vinculo === "servicio" && serv) {
    const cups = cupsRelacionadosServicioPgp(catalogo, serv);
    return cups.length === 1 ? cups[0] : "";
  }
  return String(codservVisual || "").trim();
}

function claveFiltrosPgpFromValues({
  notaId,
  fechaInicio,
  fechaFin,
  empresa,
  agrupadorPrincipal,
  codserv,
  servicio,
  agrupador,
  dx1,
}) {
  return JSON.stringify({
    notaId,
    fechaInicio,
    fechaFin,
    empresa: empresa || "ALL",
    agrupadorPrincipal: agrupadorPrincipal || "ALL",
    codserv: (codserv || "").trim(),
    servicio: (servicio || "").trim(),
    agrupador: agrupador || "ALL",
    dx1: (dx1 || "").trim(),
  });
}

function mensajeErrorHttp(res, raw, data) {
  if (data?.detail) {
    if (typeof data.detail === "string") return data.detail;
    if (Array.isArray(data.detail)) {
      return data.detail.map((d) => d.msg || JSON.stringify(d)).join("; ");
    }
    return JSON.stringify(data.detail);
  }
  const cuerpo = (raw || "").trim().slice(0, 280);
  return cuerpo || `Error del servidor (HTTP ${res.status})`;
}

const formatCOP = (val) =>
  new Intl.NumberFormat("es-CO", {
    style: "currency",
    currency: "COP",
    maximumFractionDigits: 0,
  }).format(val || 0);

/** Millones con 3 decimales truncados (sin redondear hacia arriba). */
const formatearMillonesExactos = (valor) => {
  const num = Number(valor) || 0;
  if (num === 0) return "$0";
  const millonesTruncados = Math.trunc((num / 1_000_000) * 1000) / 1000;
  const [entero, dec = ""] = String(millonesTruncados).split(".");
  const decimalesExactos = dec.padEnd(3, "0").slice(0, 3);
  return `$${Number(entero).toLocaleString("es-CO")}.${decimalesExactos}M`;
};

const obtenerMontoNumericoDetallePgp = (row) => {
  const raw = row?.total ?? row?.TOTAL ?? 0;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : 0;
  const limpio = String(raw).replace(/[^\d.-]/g, "");
  const parsed = Number(limpio);
  return Number.isFinite(parsed) ? parsed : 0;
};

const formatNum = (val, dec = 2) =>
  new Intl.NumberFormat("es-CO", {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  }).format(val || 0);

const MESES_PGP = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];

const MESES_KEYS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
  "acumulado",
];

const OPCIONES_EMPRESA_PGP = [
  { value: "ALL", label: "Todas (10243 Contributivo + 10244 Subsidiado)" },
  { value: "10243", label: "10243 · EPS SANITAS CONTRIBUTIVO" },
  { value: "10244", label: "10244 · EPS SANITAS SUBSIDIADO" },
];

const OPCIONES_COMP_ESTADO = [
  { value: "TODOS", label: "Todos los ítems" },
  { value: "SOBRECOSTO", label: "Solo con Sobrecosto (>100%)" },
  { value: "PREVENTIVO", label: "Preventivos (85%-100%)" },
  { value: "DENTRO", label: "Dentro de Techo (<85%)" },
];

const COMP_SERV_ESTADO_OPTS = [
  { value: "ALL", label: "Todos los estados", dotClass: "bg-slate-400" },
  { value: "CRITICA", label: "CRITICA · Sobrecosto (>100%)", dotClass: "bg-[#D81B60]" },
  { value: "PREVENTIVA", label: "PREVENTIVA · Cerca del techo (85%–100%)", dotClass: "bg-amber-500" },
  { value: "OK", label: "OK · Controlado (≤100%)", dotClass: "bg-emerald-500" },
  { value: "SIN_CONSUMO", label: "SIN CONSUMO · Ejecutado $ 0", dotClass: "bg-slate-400" },
];

const MESES_GRAFICA = [
  { key: "enero", corto: "Ene", largo: "Enero" },
  { key: "febrero", corto: "Feb", largo: "Febrero" },
  { key: "marzo", corto: "Mar", largo: "Marzo" },
  { key: "abril", corto: "Abr", largo: "Abril" },
  { key: "mayo", corto: "May", largo: "Mayo" },
  { key: "junio", corto: "Jun", largo: "Junio" },
  { key: "julio", corto: "Jul", largo: "Julio" },
  { key: "agosto", corto: "Ago", largo: "Agosto" },
  { key: "septiembre", corto: "Sep", largo: "Septiembre" },
  { key: "octubre", corto: "Oct", largo: "Octubre" },
  { key: "noviembre", corto: "Nov", largo: "Noviembre" },
  { key: "diciembre", corto: "Dic", largo: "Diciembre" },
];

const MESES_PGP_LABELS = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

const PAGE_SIZE_PACIENTES = 50;
const ITEMS_POR_PAGINA_SERVICIOS = 15;

const COMP_MESES_OPTS = [
  { value: "ALL", label: "Todos los meses (Anual)" },
  ...MESES_PGP_LABELS.map((label, i) => ({
    value: String(i + 1).padStart(2, "0"),
    label,
  })),
];

function CustomTooltipPacientes({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  return (
    <div className="bg-white/95 backdrop-blur-xs border border-slate-200 shadow-xl rounded-xl p-3 text-xs text-slate-700 min-w-[210px]">
      <p className="font-bold text-[#1B2A59] text-sm mb-1.5 border-b border-slate-100 pb-1">{d.largo}</p>
      <div className="flex items-center justify-between font-bold text-[#1B2A59] mb-1">
        <span>Total Pacientes:</span>
        <span>{Math.round(d.pacientesTotal).toLocaleString("es-CO")}</span>
      </div>
      <div className="flex items-center justify-between text-slate-600">
        <span>10243 Contributivo:</span>
        <span className="font-semibold">{Math.round(d.pacientes10243).toLocaleString("es-CO")}</span>
      </div>
      <div className="flex items-center justify-between text-slate-600">
        <span>10244 Subsidiado:</span>
        <span className="font-semibold">{Math.round(d.pacientes10244).toLocaleString("es-CO")}</span>
      </div>
    </div>
  );
}

function CustomTooltipAgrupappalPgp({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const nombre = d.nombreCompleto || d.agrupappal || d.nombre || "—";
  return (
    <div className="bg-white/95 backdrop-blur-xs border border-[#F2C6D4] shadow-xl rounded-xl p-3.5 text-xs text-slate-700 min-w-[260px] max-w-[360px]">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FCE7EF] text-[#D81B60]">
          Top #{d.ranking}
        </span>
        <span className="text-[11px] font-semibold text-slate-500">
          {Number(d.porcentaje ?? 0).toFixed(2)}% del total
        </span>
      </div>
      <p className="font-bold text-[#1B2A59] text-sm mb-2 border-b border-slate-100 pb-1.5 leading-snug">
        {nombre}
      </p>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 mb-1.5">
        Agrupador Principal (agrupappal)
      </p>
      <div className="flex items-center justify-between font-bold text-[#D81B60] mb-1.5">
        <span>Valor Total Facturado ($):</span>
        <span>$ {Math.round(d.total || 0).toLocaleString("es-CO")}</span>
      </div>
      <div className="flex items-center justify-between text-slate-600 mb-1">
        <span>Pacientes únicos:</span>
        <span className="font-semibold">{Number(d.pacientes || 0).toLocaleString("es-CO")}</span>
      </div>
      <div className="flex items-center justify-between text-[11px] text-slate-500 border-t border-slate-100 pt-1">
        <span>Registros:</span>
        <span className="font-semibold text-slate-700">
          {Number(d.registros || 0).toLocaleString("es-CO")}
        </span>
      </div>
    </div>
  );
}

function CustomTooltipMedOncologicosPgp({ active, payload, metrica }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const valorBarra =
    metrica === "valor" ? Number(d.valor_total || 0) : Number(d.cantidad_consumida || 0);
  return (
    <div className="bg-white/95 backdrop-blur-xs border border-[#F2C6D4] shadow-xl rounded-xl p-3.5 text-xs text-slate-700 min-w-[280px] max-w-[420px]">
      <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-[#1B2A59] text-white mb-2">
        {d.codserv || "SIN_CODIGO"}
      </span>
      <p className="font-bold text-[#1B2A59] text-sm mb-2 border-b border-slate-100 pb-1.5 leading-snug">
        {d.servicio || "Sin descripción"}
      </p>
      <div className="space-y-1.5">
        <div className="flex justify-between gap-3">
          <span className="text-slate-500">Cantidad consumida</span>
          <span className="font-bold text-[#1B2A59]">
            {Math.round(d.cantidad_consumida || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-slate-500">Aplicaciones / Registros</span>
          <span className="font-semibold text-slate-700">
            {Number(d.registros || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-slate-500">Pacientes únicos</span>
          <span className="font-semibold text-slate-700">
            {Number(d.pacientes_unicos || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3 pt-1 border-t border-slate-100">
          <span className="text-slate-500">Valor total facturado</span>
          <span className="font-extrabold text-[#D81B60]">
            $ {Math.round(d.valor_total || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3 text-[11px] text-slate-400">
          <span>Barra actual ({metrica === "valor" ? "valor" : "cantidad"})</span>
          <span className="font-mono">
            {metrica === "valor"
              ? `$ ${Math.round(valorBarra).toLocaleString("es-CO")}`
              : Math.round(valorBarra).toLocaleString("es-CO")}
          </span>
        </div>
      </div>
    </div>
  );
}

function CustomTooltipMedicosPgp({ active, payload, metrica }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const valorBarra =
    metrica === "valor" ? Number(d.valor_total || 0) : Number(d.cantidad_atenciones || 0);
  return (
    <div className="bg-white/95 backdrop-blur-xs border border-[#F2C6D4] shadow-xl rounded-xl p-3.5 text-xs text-slate-700 min-w-[280px] max-w-[420px]">
      <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-[#1B2A59] text-white mb-2">
        {d.especialidad || "SIN ESPECIALIDAD"}
      </span>
      <p className="font-bold text-[#1B2A59] text-sm mb-2 border-b border-slate-100 pb-1.5 leading-snug">
        {d.medico || "Sin médico asignado"}
      </p>
      <div className="space-y-1.5">
        <div className="flex justify-between gap-3">
          <span className="text-slate-500">Atenciones / Servicios</span>
          <span className="font-bold text-[#1B2A59]">
            {Math.round(d.cantidad_atenciones || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-slate-500">Pacientes únicos</span>
          <span className="font-semibold text-slate-700">
            {Number(d.pacientes_unicos || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3 pt-1 border-t border-slate-100">
          <span className="text-slate-500">Valor total facturado</span>
          <span className="font-extrabold text-[#D81B60]">
            $ {Math.round(d.valor_total || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3 text-[11px] text-slate-400">
          <span>Barra actual ({metrica === "valor" ? "valor" : "atenciones"})</span>
          <span className="font-mono">
            {metrica === "valor"
              ? `$ ${Math.round(valorBarra).toLocaleString("es-CO")}`
              : Math.round(valorBarra).toLocaleString("es-CO")}
          </span>
        </div>
      </div>
    </div>
  );
}

function CustomTooltipComparativoBarras({ active, payload }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const pct = Number(d.porcentajeChart ?? 0);
  return (
    <div className="bg-white/95 backdrop-blur-xs border border-[#F2C6D4] shadow-xl rounded-xl p-3.5 text-xs text-slate-700 min-w-[240px]">
      <p className="font-bold text-[#1B2A59] text-sm mb-2 border-b border-slate-100 pb-1.5 leading-snug">
        {d.nombreCompleto}
      </p>
      <div className="space-y-1">
        <div className="flex justify-between gap-3">
          <span className="text-slate-500">Pactado NT ($)</span>
          <span className="font-bold text-[#1B2A59]">
            $ {Math.round(d.pactadoChart || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-slate-500">Ejecutado Real ($)</span>
          <span className="font-bold text-[#D81B60]">
            $ {Math.round(d.ejecutadoChart || 0).toLocaleString("es-CO")}
          </span>
        </div>
        <div className="flex justify-between gap-3 pt-1 border-t border-slate-100">
          <span className="text-slate-500">% Ejecución</span>
          <span className="font-bold">{pct.toFixed(1)}%</span>
        </div>
      </div>
    </div>
  );
}

function CustomTooltipValorPgp({ active, payload, techoMensual = 0 }) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload;
  const valorMes = Number(d.valorTotal) || 0;
  const techo = Number(techoMensual) || 0;
  const excedeTecho = techo > 0 && valorMes > techo;
  const diferencia = techo > 0 ? Math.abs(valorMes - techo) : 0;

  return (
    <div className="bg-white/95 backdrop-blur-xs border border-[#F2C6D4] shadow-xl rounded-xl p-3.5 text-xs text-slate-700 min-w-[260px]">
      <p className="font-bold text-[#1B2A59] text-sm mb-2 border-b border-[#FCE7EF] pb-1.5">{d.largo}</p>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-slate-500">Ejecutado Real</span>
          <span className="font-extrabold text-[#D81B60]">
            $ {Math.round(valorMes).toLocaleString("es-CO")}
          </span>
        </div>
        {techo > 0 && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-slate-500">Techo Nota Técnica</span>
              <span className="font-extrabold text-[#1B2A59]">
                $ {Math.round(techo).toLocaleString("es-CO")}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 pt-1 border-t border-slate-100">
              <span className="text-slate-500">Diferencia vs. Techo</span>
              <div className="text-right">
                <span
                  className={`font-bold block ${
                    excedeTecho ? "text-[#D81B60]" : "text-emerald-600"
                  }`}
                >
                  $ {Math.round(diferencia).toLocaleString("es-CO")}
                </span>
                <span
                  className={`text-[10px] font-semibold ${
                    excedeTecho ? "text-[#D81B60]" : "text-emerald-600"
                  }`}
                >
                  {excedeTecho ? "Excedente sobre techo" : "Bajo el techo"}
                </span>
              </div>
            </div>
          </>
        )}
        <div className="flex items-center justify-between text-slate-600 pt-1 border-t border-slate-100">
          <span>10243 Contributivo:</span>
          <span className="font-semibold">$ {Math.round(d.valor10243 || 0).toLocaleString("es-CO")}</span>
        </div>
        <div className="flex items-center justify-between text-slate-600">
          <span>10244 Subsidiado:</span>
          <span className="font-semibold">$ {Math.round(d.valor10244 || 0).toLocaleString("es-CO")}</span>
        </div>
      </div>
    </div>
  );
}

function IconChevronDownCompSrv({ open }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
      className={`w-4 h-4 shrink-0 transition-transform duration-200 ease-out ${
        open ? "rotate-180 text-[#D81B60]" : "text-slate-400"
      }`}
    >
      <path
        fillRule="evenodd"
        d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function claseZIndexDropdown(abierto, extra = "") {
  return `relative ${abierto ? "z-50" : "z-10"} ${extra}`.trim();
}

function CompSrvAnimatedDropdownPanel({ open, className = "", children }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!open) {
      setVisible(false);
      return undefined;
    }
    setVisible(false);
    let innerId;
    const outerId = requestAnimationFrame(() => {
      innerId = requestAnimationFrame(() => setVisible(true));
    });
    return () => {
      cancelAnimationFrame(outerId);
      if (innerId !== undefined) cancelAnimationFrame(innerId);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div
      className={`absolute left-0 top-full mt-1.5 z-[999] bg-white border border-slate-200 rounded-xl shadow-xl max-h-64 overflow-y-auto py-1 transition-all duration-150 origin-top ${
        visible
          ? "opacity-100 translate-y-0 scale-100"
          : "opacity-0 -translate-y-1 scale-[0.98] pointer-events-none"
      } ${className}`}
    >
      {children}
    </div>
  );
}

export default function App() {
  const [token, setToken] = useState(readStoredToken);
  const [user, setUser] = useState(readStoredUser);

  const [usuarioInput, setUsuarioInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [loginError, setLoginError] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState("");

  const [notasList, setNotasList] = useState([]);
  const [nota, setNota] = useState(null);
  const [expandedGroups, setExpandedGroups] = useState({});
  const [filtroTexto, setFiltroTexto] = useState("");
  const [filtroEstado, setFiltroEstado] = useState("TODOS");
  const [soloConFrecuencia, setSoloConFrecuencia] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const [modalCupsAgrId, setModalCupsAgrId] = useState(null);
  const [nuevoCups, setNuevoCups] = useState({
    codigo_cups: "",
    descripcion: "",
    frecuencia_anual: 0,
    costo_medio_evento: 0,
    observacion: "",
  });
  const [modalObs, setModalObs] = useState(null);

  const [vistaActiva, setVistaActiva] = useState("NOTA_TECNICA");
  const [sidebarColapsado, setSidebarColapsado] = useState(() => {
    try {
      return localStorage.getItem("pgp_sidebar_colapsado") === "true";
    } catch {
      return false;
    }
  });
  const [sidebarMovilAbierto, setSidebarMovilAbierto] = useState(false);
  const [modoGuiaActivo, setModoGuiaActivo] = useState(false);
  const [menuGuiaOpen, setMenuGuiaOpen] = useState(false);
  const menuGuiaRef = useRef(null);
  const importExcelInputRef = useRef(null);
  const [rutaActual, setRutaActual] = useState(() => window.location.pathname);

  useEffect(() => {
    try {
      LEGACY_AUTH_LOCAL_KEYS.forEach((k) => localStorage.removeItem(k));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const manejarPopState = () => setRutaActual(window.location.pathname);
    window.addEventListener("popstate", manejarPopState);
    return () => window.removeEventListener("popstate", manejarPopState);
  }, []);

  const navegarA = useCallback((nuevaRuta) => {
    if (window.location.pathname !== nuevaRuta) {
      window.history.pushState({}, "", nuevaRuta);
    }
    setRutaActual(nuevaRuta);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);
  const anioActual = new Date().getFullYear();
  const [pgpFechaInicio, setPgpFechaInicio] = useState(`${anioActual}-01-01`);
  const [pgpFechaFin, setPgpFechaFin] = useState(`${anioActual}-12-31`);
  const [subVistaPgp, setSubVistaPgp] = useState("MENSUAL");
  const [resumenPgp, setResumenPgp] = useState([]);
  const [detallePacientesPgp, setDetallePacientesPgp] = useState([]);
  const [cargandoPgp, setCargandoPgp] = useState(false);
  const [cargandoDetallePgp, setCargandoDetallePgp] = useState(false);
  const [pacientesUnicosRango, setPacientesUnicosRango] = useState(null);
  const pgpRequestIdRef = useRef(0);
  const pgpAbortControllerRef = useRef(null);
  const [busquedaPaciente, setBusquedaPaciente] = useState("");
  const [paginaPacientes, setPaginaPacientes] = useState(1);
  const [pgpOrdenTotal, setPgpOrdenTotal] = useState("default");
  const pgpDetalleRequestIdRef = useRef(0);
  const pgpClientCacheRef = useRef(new Map());
  const ultimaClaveFiltrosPgpRef = useRef("");
  const pgpDebounceFiltrosTextoRef = useRef(null);
  const PGP_CLIENT_CACHE_TTL_MS = 10 * 60 * 1000;
  const [pgpConfigurado, setPgpConfigurado] = useState(true);
  const [pgpCodEmpresa, setPgpCodEmpresa] = useState("ALL");
  const [pgpAgrupappal, setPgpAgrupappal] = useState("ALL");
  const [pgpCodservInput, setPgpCodservInput] = useState("");
  const [pgpServicio, setPgpServicio] = useState("");
  const [opcionesServicio, setOpcionesServicio] = useState([]);
  const [catalogoCupsServicios, setCatalogoCupsServicios] = useState([]);
  const [vinculoServicioOrigen, setVinculoServicioOrigen] = useState(null);
  const [busquedaServicioPgp, setBusquedaServicioPgp] = useState("");
  const [dropdownServicioOpen, setDropdownServicioOpen] = useState(false);
  const dropdownServicioRef = useRef(null);
  const [opcionesAgrupappal, setOpcionesAgrupappal] = useState([]);
  const [dropdownAgrupappalOpen, setDropdownAgrupappalOpen] = useState(false);
  const [busquedaAgrupappal, setBusquedaAgrupappal] = useState("");
  const dropdownAgrupappalRef = useRef(null);
  const [detalleServicioModal, setDetalleServicioModal] = useState(null);
  const [pgpAgrupador, setPgpAgrupador] = useState("ALL"); // locnom (hiloc); 'OTROS' si sin cruce
  const [pgpDx1Input, setPgpDx1Input] = useState("");
  const [opcionesAgrupador, setOpcionesAgrupador] = useState([]);
  const [dropdownEmpresaOpen, setDropdownEmpresaOpen] = useState(false);
  const [dropdownAgrupadorOpen, setDropdownAgrupadorOpen] = useState(false);
  const [busquedaAgrupador, setBusquedaAgrupador] = useState("");
  const dropdownEmpresaRef = useRef(null);
  const dropdownAgrupadorRef = useRef(null);
  const [mostrarGraficasPgp, setMostrarGraficasPgp] = useState(false);
  const [rankingAgrupappalPgp, setRankingAgrupappalPgp] = useState([]);
  const [mostrarGraficaAgrupadores, setMostrarGraficaAgrupadores] = useState(false);
  const [valorTotalPgpRango, setValorTotalPgpRango] = useState(null);
  const [pgpMedOncologicos, setPgpMedOncologicos] = useState([]);
  const [loadingMedOncologicos, setLoadingMedOncologicos] = useState(false);
  const [mostrarGraficaMedOncologicos, setMostrarGraficaMedOncologicos] = useState(false);
  const [metricaMedOncologicos, setMetricaMedOncologicos] = useState("cantidad");
  const [verTodosMedOncologicos, setVerTodosMedOncologicos] = useState(false);
  const [busquedaMedOncologico, setBusquedaMedOncologico] = useState("");
  const [pgpMedicos, setPgpMedicos] = useState([]);
  const [loadingMedicos, setLoadingMedicos] = useState(false);
  const [mostrarGraficaMedicos, setMostrarGraficaMedicos] = useState(false);
  const [metricaMedicos, setMetricaMedicos] = useState("cantidad");
  const [verTodosMedicos, setVerTodosMedicos] = useState(false);
  const [busquedaMedico, setBusquedaMedico] = useState("");
  const [comparativoPgp, setComparativoPgp] = useState(null);
  const [cargandoComparativo, setCargandoComparativo] = useState(false);
  const [compAnio, setCompAnio] = useState(() => new Date().getFullYear());
  const [compCodEmpresa, setCompCodEmpresa] = useState("ALL");
  const [compMesFiltro, setCompMesFiltro] = useState(
    () => String(new Date().getMonth() + 1).padStart(2, "0")
  );
  const [compFiltroEstado, setCompFiltroEstado] = useState("TODOS");
  const [compBusqueda, setCompBusqueda] = useState("");
  const [dropdownCompMesOpen, setDropdownCompMesOpen] = useState(false);
  const [busquedaCompMes, setBusquedaCompMes] = useState("");
  const dropdownCompMesRef = useRef(null);
  const [dropdownCompEmpresaOpen, setDropdownCompEmpresaOpen] = useState(false);
  const dropdownCompEmpresaRef = useRef(null);
  const [dropdownCompEstadoOpen, setDropdownCompEstadoOpen] = useState(false);
  const dropdownCompEstadoRef = useRef(null);
  const [dropdownCompAgrupadorOpen, setDropdownCompAgrupadorOpen] = useState(false);
  const [busquedaCompAgrupador, setBusquedaCompAgrupador] = useState("");
  const dropdownCompAgrupadorRef = useRef(null);
  const [subVistaComparativo, setSubVistaComparativo] = useState("DETALLE");
  const [mostrarKpisComparativo, setMostrarKpisComparativo] = useState(false);
  const [mostrarGraficaComparativo, setMostrarGraficaComparativo] = useState(false);
  const [drawerAlertasOpen, setDrawerAlertasOpen] = useState(false);
  const [drawerAlertasAlcance, setDrawerAlertasAlcance] = useState("MES");
  const [drawerAlertasSeveridad, setDrawerAlertasSeveridad] = useState("TODAS");
  const [drawerAlertasBusqueda, setDrawerAlertasBusqueda] = useState("");
  const [totalAlertasCriticas, setTotalAlertasCriticas] = useState(0);
  const [comparativoServicios, setComparativoServicios] = useState(null);
  const [cargandoComparativoServicios, setCargandoComparativoServicios] = useState(false);
  const [compSrvAnio, setCompSrvAnio] = useState(() => new Date().getFullYear());
  const [compSrvCodEmpresa, setCompSrvCodEmpresa] = useState("ALL");
  const [compSrvMesFiltro, setCompSrvMesFiltro] = useState("ALL");
  const [compSrvFiltroEstado, setCompSrvFiltroEstado] = useState("ALL");
  const [ordenEjecutadoServicios, setOrdenEjecutadoServicios] = useState("default");
  const [compSrvBusqueda, setCompSrvBusqueda] = useState("");
  const [dropdownCompSrvMesOpen, setDropdownCompSrvMesOpen] = useState(false);
  const [busquedaCompSrvMes, setBusquedaCompSrvMes] = useState("");
  const dropdownCompSrvMesRef = useRef(null);
  const [dropdownCompSrvEmpresaOpen, setDropdownCompSrvEmpresaOpen] = useState(false);
  const dropdownCompSrvEmpresaRef = useRef(null);
  const [dropdownCompSrvEstadoOpen, setDropdownCompSrvEstadoOpen] = useState(false);
  const dropdownCompSrvEstadoRef = useRef(null);
  const [subVistaComparativoServicios, setSubVistaComparativoServicios] = useState("DETALLE");
  const [mostrarGraficaCompServ, setMostrarGraficaCompServ] = useState(false);
  const compSrvMesAutoRef = useRef(false);
  const [divisionMensual, setDivisionMensual] = useState(null);
  const [cargandoDivisionMensual, setCargandoDivisionMensual] = useState(false);
  const [divAnio, setDivAnio] = useState(() => new Date().getFullYear());
  const [divMes, setDivMes] = useState(() => new Date().getMonth() + 1);
  const [divEmpresa, setDivEmpresa] = useState("ALL");
  const [divAgrupador, setDivAgrupador] = useState("ALL");
  const [divServicio, setDivServicio] = useState("ALL");
  const [divCupsInput, setDivCupsInput] = useState("");
  const [divCupsDebounced, setDivCupsDebounced] = useState("");
  const [divVinculoOrigen, setDivVinculoOrigen] = useState(null);
  const [subVistaDivision, setSubVistaDivision] = useState("AGRUPADOR");
  const [mostrarTarjetasDivision, setMostrarTarjetasDivision] = useState(false);
  const [escalaMatrizDivision, setEscalaMatrizDivision] = useState("MENSUAL");
  const [paginaDivisionServicios, setPaginaDivisionServicios] = useState(1);
  const [ordenDivisionServicios, setOrdenDivisionServicios] = useState({ col: null, dir: "desc" });
  const [dropdownDivMesOpen, setDropdownDivMesOpen] = useState(false);
  const [busquedaDivMes, setBusquedaDivMes] = useState("");
  const dropdownDivMesRef = useRef(null);
  const [dropdownDivEmpresaOpen, setDropdownDivEmpresaOpen] = useState(false);
  const dropdownDivEmpresaRef = useRef(null);
  const [dropdownDivAgrupadorOpen, setDropdownDivAgrupadorOpen] = useState(false);
  const [busquedaDivAgrupador, setBusquedaDivAgrupador] = useState("");
  const dropdownDivAgrupadorRef = useRef(null);
  const [dropdownDivServicioOpen, setDropdownDivServicioOpen] = useState(false);
  const [busquedaDivServicio, setBusquedaDivServicio] = useState("");
  const dropdownDivServicioRef = useRef(null);
  const divCupsDebounceRef = useRef(null);
  const [paginaCompServicios, setPaginaCompServicios] = useState(1);
  const [listaUsuariosIntranet, setListaUsuariosIntranet] = useState([]);
  const [cargandoUsuariosIntranet, setCargandoUsuariosIntranet] = useState(false);
  const [busquedaUsuariosAdmin, setBusquedaUsuariosAdmin] = useState("");
  const [filtroRolUsuariosAdmin, setFiltroRolUsuariosAdmin] = useState("ALL");
  const [modalUsuarioAdminOpen, setModalUsuarioAdminOpen] = useState(false);
  const [usuarioAdminEditando, setUsuarioAdminEditando] = useState(null);
  const [formUsuarioAdmin, setFormUsuarioAdmin] = useState({
    usuario: "",
    contrasena: "",
    nombres: "",
    portal_rol: "lector",
    id_area: 1,
    id_clase: 1,
    estado: "1",
  });
  const [busquedaIntranet, setBusquedaIntranet] = useState("");
  const [resultadosIntranet, setResultadosIntranet] = useState([]);
  const [cargandoIntranet, setCargandoIntranet] = useState(false);
  const [dropdownIntranetOpen, setDropdownIntranetOpen] = useState(false);
  const [panelVincularAbierto, setPanelVincularAbierto] = useState(true);
  const [usuarioIntranetVinculado, setUsuarioIntranetVinculado] = useState(null);
  const debounceIntranetRef = useRef(null);
  const intranetSearchContainerRef = useRef(null);
  const [errorUsuarioAdmin, setErrorUsuarioAdmin] = useState("");
  const [toastUsuarioAdmin, setToastUsuarioAdmin] = useState(null);
  const [confirmEliminarUsuario, setConfirmEliminarUsuario] = useState(null);
  const [pgpFiltrosAplicados, setPgpFiltrosAplicados] = useState({
    fechaInicio: `${anioActual}-01-01`,
    fechaFin: `${anioActual}-12-31`,
    codEmpresa: "ALL",
    agrupappal: "ALL",
    codserv: "",
    servicio: "",
    agrupador: "ALL",
    dx1: "",
  });

  const authHeaders = { Authorization: `Bearer ${token}` };

  const esAdmin = useMemo(() => {
    const portal = String(user?.portal_rol || "").trim().toLowerCase();
    if (portal === "admin") return true;
    const legado = String(user?.rol || "").trim().toLowerCase();
    return legado === "admin" || legado === "administrador";
  }, [user]);

  const syncUsuarioSesion = async () => {
    if (!token) return;
    try {
      const res = await fetch(`${API_URL}/auth/me`, { headers: authHeaders });
      if (res.status === 401) return handleLogout();
      if (!res.ok) return;
      const data = await res.json();
      sessionStorage.setItem(AUTH_USER_KEY, JSON.stringify(data));
      setUser(data);
    } catch {
      /* sesión local conservada */
    }
  };

  useEffect(() => {
    if (token) syncUsuarioSesion();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => {
    if (!esAdmin && vistaActiva === "USUARIOS") {
      setVistaActiva("NOTA_TECNICA");
    }
  }, [esAdmin, vistaActiva]);

  useEffect(() => {
    if (!toastUsuarioAdmin) return undefined;
    const t = window.setTimeout(() => setToastUsuarioAdmin(null), 4500);
    return () => window.clearTimeout(t);
  }, [toastUsuarioAdmin]);

  const cargarUsuariosIntranet = async () => {
    setCargandoUsuariosIntranet(true);
    try {
      const res = await fetch(`${API_URL}/usuarios`, { headers: authHeaders });
      if (res.status === 401) return handleLogout();
      const { data, raw, parseError } = await parseApiResponse(res);
      if (parseError) throw new Error(raw.slice(0, 200));
      if (!res.ok) throw new Error(mensajeErrorHttp(res, raw, data));
      setListaUsuariosIntranet(Array.isArray(data) ? data : []);
    } catch (err) {
      setToastUsuarioAdmin({ tipo: "error", mensaje: err.message || "No se pudo cargar la lista de usuarios." });
    } finally {
      setCargandoUsuariosIntranet(false);
    }
  };

  useEffect(() => {
    if (token && esAdmin && vistaActiva === "USUARIOS") {
      cargarUsuariosIntranet();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, esAdmin, vistaActiva]);

  const resetVinculoIntranetModal = () => {
    setBusquedaIntranet("");
    setResultadosIntranet([]);
    setDropdownIntranetOpen(false);
    setPanelVincularAbierto(true);
    setUsuarioIntranetVinculado(null);
    setCargandoIntranet(false);
  };

  const cargarIntranetDisponibles = async (termino, { abrirLista = false } = {}) => {
    setCargandoIntranet(true);
    try {
      const params = new URLSearchParams();
      if (termino?.trim()) params.set("q", termino.trim());
      const res = await fetch(`${API_URL}/usuarios/intranet-disponibles?${params.toString()}`, {
        headers: authHeaders,
      });
      if (res.status === 401) return handleLogout();
      const { data, raw, parseError } = await parseApiResponse(res);
      if (parseError) throw new Error(raw.slice(0, 200));
      if (!res.ok) throw new Error(mensajeErrorHttp(res, raw, data));
      setResultadosIntranet(Array.isArray(data?.items) ? data.items : []);
      if (abrirLista) setDropdownIntranetOpen(true);
    } catch (err) {
      setResultadosIntranet([]);
      setErrorUsuarioAdmin(err.message || "No se pudo buscar en INTRANET_USUARIOS.");
    } finally {
      setCargandoIntranet(false);
    }
  };

  useEffect(() => {
    if (!modalUsuarioAdminOpen || usuarioAdminEditando) return undefined;
    if (debounceIntranetRef.current) window.clearTimeout(debounceIntranetRef.current);
    debounceIntranetRef.current = window.setTimeout(() => {
      if (usuarioIntranetVinculado) return;
      cargarIntranetDisponibles(busquedaIntranet);
    }, 250);
    return () => {
      if (debounceIntranetRef.current) window.clearTimeout(debounceIntranetRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busquedaIntranet, modalUsuarioAdminOpen, usuarioAdminEditando, usuarioIntranetVinculado]);

  useEffect(() => {
    if (!dropdownIntranetOpen) return undefined;

    const onMouseDown = (e) => {
      const el = intranetSearchContainerRef.current;
      if (el && !el.contains(e.target)) {
        setDropdownIntranetOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setDropdownIntranetOpen(false);
      }
    };

    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [dropdownIntranetOpen]);

  const seleccionarUsuarioIntranet = (item) => {
    setUsuarioIntranetVinculado(item);
    setFormUsuarioAdmin((p) => ({
      ...p,
      nombres: item.nombres || "",
      usuario: item.usuario || "",
      contrasena: "",
      estado: String(item.estado || "1").trim(),
      id_area: item.id_area ?? p.id_area,
      id_clase: item.id_clase ?? p.id_clase,
    }));
    setBusquedaIntranet(item.nombres || item.usuario || "");
    setDropdownIntranetOpen(false);
  };

  const desvincularUsuarioIntranet = () => {
    setUsuarioIntranetVinculado(null);
    setFormUsuarioAdmin({
      usuario: "",
      contrasena: "",
      nombres: "",
      portal_rol: "lector",
      id_area: 1,
      id_clase: 1,
      estado: "1",
    });
    setBusquedaIntranet("");
    setResultadosIntranet([]);
    cargarIntranetDisponibles("");
  };

  const alternarListaIntranet = () => {
    setDropdownIntranetOpen((prev) => {
      if (prev) return false;
      cargarIntranetDisponibles(busquedaIntranet, { abrirLista: true });
      return true;
    });
  };

  const abrirModalNuevoUsuario = () => {
    setUsuarioAdminEditando(null);
    setErrorUsuarioAdmin("");
    resetVinculoIntranetModal();
    setFormUsuarioAdmin({
      usuario: "",
      contrasena: "",
      nombres: "",
      portal_rol: "lector",
      id_area: 1,
      id_clase: 1,
      estado: "1",
    });
    setModalUsuarioAdminOpen(true);
  };

  const abrirModalEditarUsuario = (u) => {
    setUsuarioAdminEditando(u);
    setErrorUsuarioAdmin("");
    resetVinculoIntranetModal();
    setFormUsuarioAdmin({
      usuario: u.usuario || "",
      contrasena: "",
      nombres: u.nombres || "",
      portal_rol: (u.portal_rol || "lector").toLowerCase(),
      id_area: u.id_area ?? 1,
      id_clase: u.id_clase ?? 1,
      estado: String(u.estado ?? "1").trim(),
    });
    setModalUsuarioAdminOpen(true);
  };

  const guardarUsuarioAdmin = async (e) => {
    e.preventDefault();
    setErrorUsuarioAdmin("");
    const esEdicion = Boolean(usuarioAdminEditando?.id);
    const contrasenaTrim = formUsuarioAdmin.contrasena.trim();
    const body = {
      usuario: formUsuarioAdmin.usuario.trim(),
      nombres: formUsuarioAdmin.nombres.trim(),
      portal_rol: formUsuarioAdmin.portal_rol,
      id_area: Number(formUsuarioAdmin.id_area) || 1,
      id_clase: Number(formUsuarioAdmin.id_clase) || 1,
      estado: formUsuarioAdmin.estado,
    };
    if (!esEdicion && usuarioIntranetVinculado?.id) {
      body.intranet_user_id = usuarioIntranetVinculado.id;
      if (contrasenaTrim) body.contrasena = contrasenaTrim;
    } else if (!esEdicion) {
      body.contrasena = contrasenaTrim;
    } else if (contrasenaTrim) {
      body.contrasena = contrasenaTrim;
    }
    if (!body.usuario || !body.nombres) {
      setErrorUsuarioAdmin("Usuario y nombre completo son obligatorios.");
      return;
    }
    if (!esEdicion && !usuarioIntranetVinculado && !contrasenaTrim) {
      setErrorUsuarioAdmin("La contraseña es obligatoria al crear un usuario nuevo.");
      return;
    }
    setCargandoUsuariosIntranet(true);
    try {
      const url = esEdicion
        ? `${API_URL}/usuarios/${usuarioAdminEditando.id}`
        : `${API_URL}/usuarios`;
      const res = await fetch(url, {
        method: esEdicion ? "PUT" : "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.status === 401) return handleLogout();
      const { data, raw, parseError } = await parseApiResponse(res);
      if (parseError) throw new Error(raw.slice(0, 200));
      if (!res.ok) throw new Error(mensajeErrorHttp(res, raw, data));
      setModalUsuarioAdminOpen(false);
      resetVinculoIntranetModal();
      setToastUsuarioAdmin({
        tipo: "ok",
        mensaje: esEdicion
          ? "Usuario actualizado correctamente."
          : usuarioIntranetVinculado
            ? "Acceso al portal habilitado correctamente."
            : "Usuario creado correctamente.",
      });
      await cargarUsuariosIntranet();
    } catch (err) {
      setErrorUsuarioAdmin(err.message || "Error al guardar el usuario.");
    } finally {
      setCargandoUsuariosIntranet(false);
    }
  };

  const ejecutarEliminarUsuario = async () => {
    if (!confirmEliminarUsuario?.id) return;
    setCargandoUsuariosIntranet(true);
    try {
      const res = await fetch(`${API_URL}/usuarios/${confirmEliminarUsuario.id}`, {
        method: "DELETE",
        headers: authHeaders,
      });
      if (res.status === 401) return handleLogout();
      const { data, raw, parseError } = await parseApiResponse(res);
      if (parseError) throw new Error(raw.slice(0, 200));
      if (!res.ok) throw new Error(mensajeErrorHttp(res, raw, data));
      setConfirmEliminarUsuario(null);
      setToastUsuarioAdmin({ tipo: "ok", mensaje: "Usuario eliminado." });
      await cargarUsuariosIntranet();
    } catch (err) {
      setToastUsuarioAdmin({ tipo: "error", mensaje: err.message || "No se pudo eliminar el usuario." });
    } finally {
      setCargandoUsuariosIntranet(false);
    }
  };

  const usuariosAdminFiltrados = useMemo(() => {
    const q = busquedaUsuariosAdmin.trim().toLowerCase();
    return listaUsuariosIntranet.filter((u) => {
      if (filtroRolUsuariosAdmin !== "ALL") {
        const rol = (u.portal_rol || "lector").toLowerCase();
        if (filtroRolUsuariosAdmin === "admin" && rol !== "admin") return false;
        if (filtroRolUsuariosAdmin === "lector" && rol !== "lector") return false;
      }
      if (!q) return true;
      const blob = `${u.usuario} ${u.nombres}`.toLowerCase();
      return blob.includes(q);
    });
  }, [listaUsuariosIntranet, busquedaUsuariosAdmin, filtroRolUsuariosAdmin]);

  const abortPgpRequests = () => {
    if (pgpAbortControllerRef.current) {
      pgpAbortControllerRef.current.abort();
    }
    pgpRequestIdRef.current += 1;
    setCargandoPgp(false);
    setCargandoDetallePgp(false);
    setLoadingMedOncologicos(false);
    setLoadingMedicos(false);
  };

  useEffect(() => {
    let link = document.querySelector("link[rel~='icon']");
    if (!link) {
      link = document.createElement("link");
      link.rel = "icon";
      document.head.appendChild(link);
    }
    link.type = "image/svg+xml";
    link.href = faviconSvg;
  }, []);

  const handleLogout = () => {
    try {
      sessionStorage.removeItem(AUTH_TOKEN_KEY);
      sessionStorage.removeItem(AUTH_USER_KEY);
    } catch {
      /* ignore */
    }
    pgpClientCacheRef.current.clear();
    setToken("");
    setUser(null);
    setNota(null);
  };

  const resetContextoPgp = () => {
    abortPgpRequests();
    setVistaActiva("NOTA_TECNICA");
    setResumenPgp([]);
    setDetallePacientesPgp([]);
    setRankingAgrupappalPgp([]);
    setPgpMedOncologicos([]);
    setBusquedaMedOncologico("");
    setPgpMedicos([]);
    setBusquedaMedico("");
    setComparativoPgp(null);
    setTotalAlertasCriticas(0);
    setPgpConfigurado(true);
    setBusquedaPaciente("");
    setPaginaPacientes(1);
    setPgpOrdenTotal("default");
    setPgpCodEmpresa("ALL");
    setPgpAgrupappal("ALL");
    setOpcionesAgrupappal([]);
    setPgpCodservInput("");
    setPgpServicio("");
    setOpcionesServicio([]);
    setCatalogoCupsServicios([]);
    setVinculoServicioOrigen(null);
    setBusquedaServicioPgp("");
    setDropdownServicioOpen(false);
    setDetalleServicioModal(null);
    setPgpAgrupador("ALL");
    setPgpDx1Input("");
    setOpcionesAgrupador([]);
    setDropdownAgrupappalOpen(false);
    setBusquedaAgrupappal("");
    setDropdownEmpresaOpen(false);
    setDropdownAgrupadorOpen(false);
    setBusquedaAgrupador("");
    setPgpFiltrosAplicados({
      fechaInicio: `${anioActual}-01-01`,
      fechaFin: `${anioActual}-12-31`,
      codEmpresa: "ALL",
      agrupappal: "ALL",
      codserv: "",
      servicio: "",
      agrupador: "ALL",
      dx1: "",
    });
    setPacientesUnicosRango(null);
    setValorTotalPgpRango(null);
    ultimaClaveFiltrosPgpRef.current = "";
  };

  const cargarDetalleNota = async (idNota) => {
    resetContextoPgp();
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/notas-tecnicas/${idNota}`, { headers: authHeaders });
      if (res.status === 401) return handleLogout();
      const data = await res.json();
      setNota(data);
      setExpandedGroups({});
    } finally {
      setLoading(false);
    }
  };

  const cargarListaNotas = async () => {
    const res = await fetch(`${API_URL}/notas-tecnicas`, { headers: authHeaders });
    if (res.status === 401) return handleLogout();
    const list = await res.json();
    setNotasList(list);
    if (list.length > 0 && !nota) {
      await cargarDetalleNota(list[0].id_nota);
    }
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError("");
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usuario: usuarioInput, password: passwordInput }),
      });
      const { data, raw, parseError } = await parseApiResponse(res);
      if (parseError) {
        throw new Error(`Respuesta inválida del servidor (HTTP ${res.status}). ${raw.slice(0, 120)}`);
      }
      if (!res.ok) throw new Error(mensajeErrorHttp(res, raw, data));
      if (!data?.access_token) throw new Error("El servidor no devolvió un token de sesión.");
      sessionStorage.setItem(AUTH_TOKEN_KEY, data.access_token);
      sessionStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
      setToken(data.access_token);
      setUser(data.user);
    } catch (err) {
      setLoginError(err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token && !rutaActual.startsWith("/documentacion")) {
      cargarListaNotas();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, rutaActual]);

  const finalizarModoGuia = useCallback(() => {
    setModoGuiaActivo(false);
    setMenuGuiaOpen(false);
  }, []);

  const callbacksTourGuia = useMemo(
    () => ({
      irANotaTecnica: () => setVistaActiva("NOTA_TECNICA"),
      irAPacientesPgp: () => setVistaActiva("PACIENTES_PGP"),
      irAComparativoPgp: () => setVistaActiva("COMPARATIVO_PGP"),
      irAComparativoServicios: () => setVistaActiva("COMPARATIVO_SERVICIOS"),
      irADivisionMensual: () => setVistaActiva("DIVISION_MENSUAL_DIA"),
      irAMatrizDivision: () => setSubVistaDivision("MATRIZ"),
      irAUsuarios: () => setVistaActiva("USUARIOS"),
      irAConsolidadoMensual: () => setSubVistaPgp("MENSUAL"),
      irADetallePacientes: () => setSubVistaPgp("DETALLE"),
      esAdmin,
      onTourFinish: finalizarModoGuia,
      expandirPrimerAgrupador: () => {
        if (nota?.agrupadores?.length > 0) {
          const primerId = nota.agrupadores[0].id_agrupador;
          setExpandedGroups((prev) => ({ ...prev, [primerId]: true }));
        }
      },
    }),
    [nota?.agrupadores, esAdmin, finalizarModoGuia]
  );

  const iniciarTourVistaActual = useCallback(() => {
    const tipo = tourTipoDesdeVista(vistaActiva);
    iniciarTourGuia(tipo, callbacksTourGuia);
  }, [vistaActiva, callbacksTourGuia]);

  const manejarNavegacionDesdeDocs = useCallback(
    (destino, opciones = {}) => {
      const cfg = DESTINOS_APP[destino];
      if (!cfg) return;
      destruirGuiaActiva();
      navegarA("/");
      window.setTimeout(() => {
        if (cfg.vista) setVistaActiva(cfg.vista);
        if (cfg.subVista) setSubVistaPgp(cfg.subVista);
        if (cfg.expandFirst) {
          if (nota?.agrupadores?.length > 0) {
            const primerId = nota.agrupadores[0].id_agrupador;
            setExpandedGroups((prev) => ({ ...prev, [primerId]: true }));
          }
        }
        if (cfg.dataTour) {
          const el = document.querySelector(`[data-tour="${cfg.dataTour}"]`);
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            el.classList.add("liga-doc-highlight");
            window.setTimeout(() => el.classList.remove("liga-doc-highlight"), 2200);
          }
        }
        if (opciones.tour && opciones.tourType) {
          iniciarTourGuia(opciones.tourType, callbacksTourGuia);
        }
      }, 380);
    },
    [navegarA, nota?.agrupadores, callbacksTourGuia]
  );

  const limpiarCachePgpCliente = useCallback(() => {
    pgpClientCacheRef.current.clear();
  }, []);

  const pgpUrlEnCache = useCallback((url) => {
    const hit = pgpClientCacheRef.current.get(url);
    if (!hit) return false;
    return Date.now() - hit.ts < PGP_CLIENT_CACHE_TTL_MS;
  }, []);

  const fetchJsonConCache = useCallback(
    async (url, { signal, forceRefresh = false } = {}) => {
      const now = Date.now();
      if (!forceRefresh) {
        const hit = pgpClientCacheRef.current.get(url);
        if (hit && now - hit.ts < PGP_CLIENT_CACHE_TTL_MS) {
          return hit.data;
        }
      }
      const res = await fetch(url, { headers: authHeaders, signal });
      if (res.status === 401) {
        handleLogout();
        throw new Error("Sesión expirada");
      }
      if (!res.ok) throw new Error(`Error HTTP ${res.status}`);
      const data = await res.json();
      pgpClientCacheRef.current.set(url, { ts: now, data });
      return data;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token]
  );

  const aplicarPayloadResumenPgp = useCallback((data, agrPpal, codServVal, servicioFiltro, agr, dx1Val, fIni, fFin, codEmp) => {
    setPgpConfigurado(data.configurado !== false);
    setResumenPgp(data.data || []);
    if (Array.isArray(data.agrupadores)) {
      setOpcionesAgrupador(data.agrupadores);
    }
    let agrupappalAplicado = agrPpal || "ALL";
    let codservAplicado = (codServVal || "").trim();
    const servicioAplicado = servicioFiltro;
    if (Array.isArray(data.agrupappales)) {
      setOpcionesAgrupappal(data.agrupappales);
      if (agrupappalAplicado !== "ALL" && !data.agrupappales.includes(agrupappalAplicado)) {
        setPgpAgrupappal("ALL");
        agrupappalAplicado = "ALL";
      }
    }
    if (Array.isArray(data.servicios)) {
      setOpcionesServicio(data.servicios);
    }
    if (Array.isArray(data.catalogo_cups_servicios)) {
      setCatalogoCupsServicios(data.catalogo_cups_servicios);
    }
    if (typeof data.pacientes_unicos_rango === "number") {
      setPacientesUnicosRango(data.pacientes_unicos_rango);
    }
    if (typeof data.valor_total_pgp === "number") {
      setValorTotalPgpRango(data.valor_total_pgp);
    } else {
      const filasResumen = Array.isArray(data.data) ? data.data : [];
      const sumaTotal = filasResumen
        .filter((r) => r.metrica === "Total")
        .reduce((s, r) => s + (Number(r.acumulado) || 0), 0);
      setValorTotalPgpRango(sumaTotal);
    }
    setRankingAgrupappalPgp(Array.isArray(data.ranking_agrupappal) ? data.ranking_agrupappal : []);
    setPaginaPacientes(1);
    setPgpFiltrosAplicados({
      fechaInicio: fIni,
      fechaFin: fFin,
      codEmpresa: codEmp || "ALL",
      agrupappal: agrupappalAplicado,
      codserv: codservAplicado,
      servicio: servicioAplicado,
      agrupador: agr || "ALL",
      dx1: (dx1Val || "").trim(),
    });
  }, []);

  const buildParamsDetallePgp = (filtros, ordenTotal = "default") => {
    const params = new URLSearchParams({
      fecha_inicio: filtros.fechaInicio,
      fecha_fin: filtros.fechaFin,
      codempresa: filtros.codEmpresa || "ALL",
      agrupappal: filtros.agrupappal || "ALL",
      codserv: (filtros.codserv || "").trim(),
      agrupador: filtros.agrupador || "ALL",
      dx1: (filtros.dx1 || "").trim(),
      orden_total: ordenTotal || "default",
    });
    const serv = (filtros.servicio || "").trim();
    if (serv) params.set("servicio", serv);
    return params;
  };

  const prefetchPgpVistasEnSegundoPlano = useCallback(
    (idNota) => {
      if (!idNota || !token) return;
      const anio = new Date().getFullYear();
      const fIni = `${anio}-01-01`;
      const fFin = `${anio}-12-31`;
      const base = new URLSearchParams({
        fecha_inicio: fIni,
        fecha_fin: fFin,
        codempresa: "ALL",
        agrupappal: "ALL",
        codserv: "",
        agrupador: "ALL",
        dx1: "",
      });
      const urls = [
        `${API_URL}/notas-tecnicas/${idNota}/pgp-resumen-mensual?${base.toString()}`,
        `${API_URL}/notas-tecnicas/${idNota}/pgp-medicamentos-oncologicos?${base.toString()}`,
        `${API_URL}/notas-tecnicas/${idNota}/pgp-medicos?${base.toString()}`,
        `${API_URL}/notas-tecnicas/${idNota}/pgp-comparativo?anio=${anio}&codempresa=ALL`,
        `${API_URL}/notas-tecnicas/${idNota}/pgp-comparativo-servicios?anio=${anio}&codempresa=ALL`,
        `${API_URL}/notas-tecnicas/${idNota}/division-mensual?anio=${anio}&mes=1&empresa=TODAS`,
      ];
      const paramsDetalle = buildParamsDetallePgp(
        {
          fechaInicio: fIni,
          fechaFin: fFin,
          codEmpresa: "ALL",
          agrupappal: "ALL",
          codserv: "",
          servicio: "",
          agrupador: "ALL",
          dx1: "",
        },
        "default"
      );
      urls.push(`${API_URL}/notas-tecnicas/${idNota}/pgp-detalle-pacientes?${paramsDetalle.toString()}`);
      urls.forEach((url) => {
        if (pgpUrlEnCache(url)) return;
        fetchJsonConCache(url, {}).catch(() => {});
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, fetchJsonConCache, pgpUrlEnCache]
  );

  const cargarDetallePacientesPgp = async (ordenTotal = pgpOrdenTotal) => {
    if (!nota?.id_nota) return;
    const requestId = ++pgpDetalleRequestIdRef.current;
    const params = buildParamsDetallePgp(pgpFiltrosAplicados, ordenTotal);
    const url = `${API_URL}/notas-tecnicas/${nota.id_nota}/pgp-detalle-pacientes?${params.toString()}`;
    const enCache = pgpUrlEnCache(url);
    if (!enCache) setCargandoDetallePgp(true);
    try {
      const data = await fetchJsonConCache(url, {});
      if (requestId !== pgpDetalleRequestIdRef.current) return;
      setDetallePacientesPgp(data.data || []);
      if (data.configurado === false) {
        setPgpConfigurado(false);
      }
    } catch (err) {
      console.error("Error detalle PGP (orden):", err);
    } finally {
      if (requestId === pgpDetalleRequestIdRef.current) {
        setCargandoDetallePgp(false);
      }
    }
  };

  const alternarOrdenTotalDetalle = () => {
    const siguienteOrden =
      pgpOrdenTotal === "default" ? "desc" : pgpOrdenTotal === "desc" ? "asc" : "default";
    setPgpOrdenTotal(siguienteOrden);
    setPaginaPacientes(1);
    cargarDetallePacientesPgp(siguienteOrden);
  };

  const restablecerOrdenTotalDetalle = () => {
    setPgpOrdenTotal("default");
    setPaginaPacientes(1);
    cargarDetallePacientesPgp("default");
  };

  const normalizarItemsPgp = (data) =>
    Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];

  const cargarDatosPgp = async (
    idNota = nota?.id_nota,
    fIni = pgpFechaInicio,
    fFin = pgpFechaFin,
    codEmp = pgpCodEmpresa,
    agrPpal = pgpAgrupappal,
    codServVal = null,
    agr = pgpAgrupador,
    dx1Val = pgpDx1Input,
    ordenTotal = pgpOrdenTotal,
    servicioOverride = null,
    forceRefresh = false
  ) => {
    const servicioFiltro =
      servicioOverride !== null && servicioOverride !== undefined
        ? String(servicioOverride).trim()
        : (pgpServicio || "").trim();
    const codservParaConsulta =
      codServVal === null
        ? resolverCodservConsultaApiPgp(
            vinculoServicioOrigen,
            servicioFiltro,
            pgpCodservInput,
            catalogoCupsServicios
          )
        : String(codServVal ?? "").trim();
    if (!idNota) {
      setCargandoPgp(false);
      setCargandoDetallePgp(false);
      return;
    }

    ultimaClaveFiltrosPgpRef.current = claveFiltrosPgpFromValues({
      notaId: idNota,
      fechaInicio: fIni,
      fechaFin: fFin,
      empresa: codEmp,
      agrupadorPrincipal: agrPpal,
      codserv: codservParaConsulta,
      servicio: servicioFiltro,
      agrupador: agr,
      dx1: dx1Val,
    });

    if (pgpAbortControllerRef.current) {
      pgpAbortControllerRef.current.abort();
    }
    const controller = new AbortController();
    pgpAbortControllerRef.current = controller;

    const currentRequestId = ++pgpRequestIdRef.current;

    const params = new URLSearchParams({
      fecha_inicio: fIni,
      fecha_fin: fFin,
      codempresa: codEmp || "ALL",
      agrupappal: agrPpal || "ALL",
      codserv: codservParaConsulta,
      agrupador: agr || "ALL",
      dx1: (dx1Val || "").trim(),
    });
    if (servicioFiltro) params.set("servicio", servicioFiltro);

    const urlResumen = `${API_URL}/notas-tecnicas/${idNota}/pgp-resumen-mensual?${params.toString()}`;
    const urlMedOncologicos = `${API_URL}/notas-tecnicas/${idNota}/pgp-medicamentos-oncologicos?${params.toString()}`;
    const urlMedicos = `${API_URL}/notas-tecnicas/${idNota}/pgp-medicos?${params.toString()}`;

    const paramsDetalle = buildParamsDetallePgp(
      {
        fechaInicio: fIni,
        fechaFin: fFin,
        codEmpresa: codEmp || "ALL",
        agrupappal: agrPpal || "ALL",
        codserv: codservParaConsulta,
        servicio: servicioFiltro,
        agrupador: agr || "ALL",
        dx1: (dx1Val || "").trim(),
      },
      ordenTotal
    );
    const urlDetalle = `${API_URL}/notas-tecnicas/${idNota}/pgp-detalle-pacientes?${paramsDetalle.toString()}`;

    const resumenCacheado = !forceRefresh && pgpUrlEnCache(urlResumen);
    const medOncoCacheado = !forceRefresh && pgpUrlEnCache(urlMedOncologicos);
    const medicosCacheado = !forceRefresh && pgpUrlEnCache(urlMedicos);
    const detalleCacheado = !forceRefresh && pgpUrlEnCache(urlDetalle);

    if (!resumenCacheado || !medOncoCacheado || !medicosCacheado) {
      setCargandoPgp(true);
    }
    if (!medOncoCacheado) setLoadingMedOncologicos(true);
    if (!medicosCacheado) setLoadingMedicos(true);
    if (!detalleCacheado) setCargandoDetallePgp(true);

    const fetchOpts = { signal: controller.signal, forceRefresh };

    try {
      const [dataResumen, dataMedOnco, dataMedicos] = await Promise.all([
        fetchJsonConCache(urlResumen, fetchOpts),
        fetchJsonConCache(urlMedOncologicos, fetchOpts),
        fetchJsonConCache(urlMedicos, fetchOpts),
      ]);
      if (currentRequestId !== pgpRequestIdRef.current) return;
      aplicarPayloadResumenPgp(
        dataResumen,
        agrPpal,
        codservParaConsulta,
        servicioFiltro,
        agr,
        dx1Val,
        fIni,
        fFin,
        codEmp
      );
      setPgpMedOncologicos(normalizarItemsPgp(dataMedOnco));
      setPgpMedicos(normalizarItemsPgp(dataMedicos));
    } catch (err) {
      if (err.name !== "AbortError") {
        console.error("Error cargando resumen/KPIs PGP:", err);
      }
    } finally {
      if (currentRequestId === pgpRequestIdRef.current) {
        setCargandoPgp(false);
        setLoadingMedOncologicos(false);
        setLoadingMedicos(false);
      }
    }

    fetchJsonConCache(urlDetalle, fetchOpts)
      .then((data) => {
        if (currentRequestId !== pgpRequestIdRef.current) return;
        setDetallePacientesPgp(data.data || []);
        if (data.configurado === false) {
          setPgpConfigurado(false);
        }
      })
      .catch((err) => {
        if (err.name !== "AbortError") {
          console.error("Error detalle PGP:", err);
        }
      })
      .finally(() => {
        if (currentRequestId === pgpRequestIdRef.current) {
          setCargandoDetallePgp(false);
        }
      });
  };

  const cargarDatosPgpConServicio = (valorServicio) => {
    if (pgpDebounceFiltrosTextoRef.current) {
      window.clearTimeout(pgpDebounceFiltrosTextoRef.current);
      pgpDebounceFiltrosTextoRef.current = null;
    }
    const serv = String(valorServicio ?? "").trim();
    setDropdownServicioOpen(false);
    setBusquedaServicioPgp("");
    setPaginaPacientes(1);
    if (!serv) {
      setVinculoServicioOrigen(null);
      setPgpServicio("");
      setPgpCodservInput("");
      cargarDatosPgp(
        nota?.id_nota,
        pgpFechaInicio,
        pgpFechaFin,
        pgpCodEmpresa,
        pgpAgrupappal,
        "",
        pgpAgrupador,
        pgpDx1Input,
        pgpOrdenTotal,
        ""
      );
      return;
    }
    const cups = cupsRelacionadosServicioPgp(catalogoCupsServicios, serv);
    const codservApi = cups.length === 1 ? cups[0] : "";
    const codservVisual = cups.join(", ");
    setVinculoServicioOrigen("servicio");
    setPgpServicio(serv);
    setPgpCodservInput(codservVisual);
    cargarDatosPgp(
      nota?.id_nota,
      pgpFechaInicio,
      pgpFechaFin,
      pgpCodEmpresa,
      pgpAgrupappal,
      codservApi,
      pgpAgrupador,
      pgpDx1Input,
      pgpOrdenTotal,
      serv
    );
  };

  const manejarCambioCodservPgp = (valor) => {
    if (vinculoServicioOrigen === "servicio") return;
    setPgpCodservInput(valor);
    const codigoLimpio = valor.trim().toUpperCase();
    if (codigoLimpio === "") {
      if (vinculoServicioOrigen === "cups") {
        setPgpServicio("");
        setVinculoServicioOrigen(null);
      }
      return;
    }
    const { servicio, vinculo } = resolverServicioDesdeCodservPgp(catalogoCupsServicios, valor);
    if (vinculo === "cups" && servicio) {
      setPgpServicio(servicio);
      setVinculoServicioOrigen("cups");
    } else {
      setPgpServicio("");
      if (vinculoServicioOrigen === "cups") setVinculoServicioOrigen(null);
    }
  };

  const cargarComparativoPgp = async (
    idNota = nota?.id_nota,
    anio = compAnio,
    codEmp = compCodEmpresa,
    forceRefresh = false
  ) => {
    if (!idNota) return;
    const params = new URLSearchParams({
      anio: String(anio),
      codempresa: codEmp || "ALL",
    });
    const url = `${API_URL}/notas-tecnicas/${idNota}/pgp-comparativo?${params.toString()}`;
    const enCache = !forceRefresh && pgpUrlEnCache(url);
    if (!enCache) setCargandoComparativo(true);
    try {
      const data = await fetchJsonConCache(url, { forceRefresh });
      setComparativoPgp(data);
      const crit = data?.resumen_anual?.total_alertas_criticas;
      setTotalAlertasCriticas(typeof crit === "number" ? crit : 0);
    } catch (err) {
      console.error("Error comparativo PGP:", err);
      setComparativoPgp(null);
      setTotalAlertasCriticas(0);
    } finally {
      setCargandoComparativo(false);
    }
  };

  useEffect(() => {
    if (token && nota?.id_nota) {
      if (vistaActiva === "COMPARATIVO_PGP") {
        cargarComparativoPgp(nota.id_nota, compAnio, compCodEmpresa);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nota?.id_nota, compAnio, compCodEmpresa, vistaActiva]);

  useEffect(() => {
    if (token && nota?.id_nota) {
      prefetchPgpVistasEnSegundoPlano(nota.id_nota);
    }
  }, [token, nota?.id_nota, prefetchPgpVistasEnSegundoPlano]);

  const cargarComparativoServicios = async (
    idNota = nota?.id_nota,
    anio = compSrvAnio,
    codEmp = compSrvCodEmpresa,
    autoMes = !compSrvMesAutoRef.current,
    forceRefresh = false
  ) => {
    if (!idNota) return;
    const params = new URLSearchParams({
      anio: String(anio),
      codempresa: codEmp || "ALL",
    });
    const url = `${API_URL}/notas-tecnicas/${idNota}/pgp-comparativo-servicios?${params.toString()}`;
    const enCache = !forceRefresh && pgpUrlEnCache(url);
    if (!enCache) setCargandoComparativoServicios(true);
    try {
      const data = await fetchJsonConCache(url, { forceRefresh });
      setComparativoServicios(data);
      if (autoMes && data?.totales_mes) {
        let mejorMes = "ALL";
        let mejorEjecutado = 0;
        for (let m = 1; m <= 12; m += 1) {
          const mk = String(m).padStart(2, "0");
          const ej = Number(data.totales_mes[mk]?.ejecutado) || 0;
          if (ej >= mejorEjecutado) {
            mejorEjecutado = ej;
            mejorMes = mk;
          }
        }
        if (mejorEjecutado > 0) {
          setCompSrvMesFiltro(mejorMes);
        }
        compSrvMesAutoRef.current = true;
      }
    } catch (err) {
      console.error("Error comparativo servicios:", err);
      setComparativoServicios(null);
    } finally {
      setCargandoComparativoServicios(false);
    }
  };

  useEffect(() => {
    if (token && vistaActiva === "COMPARATIVO_SERVICIOS" && nota?.id_nota) {
      cargarComparativoServicios(nota.id_nota, compSrvAnio, compSrvCodEmpresa);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vistaActiva, nota?.id_nota, compSrvAnio, compSrvCodEmpresa]);

  const cargarDivisionMensual = async (
    idNota = nota?.id_nota,
    anio = divAnio,
    mes = divMes,
    codEmp = divEmpresa
  ) => {
    if (!idNota) return;
    const empresaParam = codEmp === "ALL" ? "TODAS" : codEmp;
    const params = new URLSearchParams({
      anio: String(anio),
      mes: String(mes),
      empresa: empresaParam,
    });
    setCargandoDivisionMensual(true);
    try {
      const res = await fetch(`${API_URL}/notas-tecnicas/${idNota}/division-mensual?${params}`, {
        headers: authHeaders,
      });
      if (!res.ok) throw new Error("Error cargando división mensual");
      const data = await res.json();
      setDivisionMensual(data);
    } catch (err) {
      console.error("Error división mensual:", err);
      setDivisionMensual(null);
    } finally {
      setCargandoDivisionMensual(false);
    }
  };

  useEffect(() => {
    if (token && vistaActiva === "DIVISION_MENSUAL_DIA" && nota?.id_nota) {
      cargarDivisionMensual(nota.id_nota, divAnio, divMes, divEmpresa);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vistaActiva, nota?.id_nota, divAnio, divEmpresa]);

  useEffect(() => {
    if (divCupsDebounceRef.current) clearTimeout(divCupsDebounceRef.current);
    divCupsDebounceRef.current = setTimeout(() => {
      setDivCupsDebounced(divCupsInput);
    }, 250);
    return () => {
      if (divCupsDebounceRef.current) clearTimeout(divCupsDebounceRef.current);
    };
  }, [divCupsInput]);

  const auditarPacientesDesdeComparativo = (alerta) => {
    if (!nota?.id_nota || !alerta) return;
    setDrawerAlertasOpen(false);
    const anio = alerta.anio || compAnio;
    const mk = alerta.mes || compMesFiltro;
    if (!mk || mk === "ALL") return;
    const ultimoDia = new Date(anio, parseInt(mk, 10), 0).getDate();
    const ini = `${anio}-${mk}-01`;
    const fin = `${anio}-${mk}-${String(ultimoDia).padStart(2, "0")}`;
    setPgpFechaInicio(ini);
    setPgpFechaFin(fin);
    const codEmp = compCodEmpresa || "ALL";
    setPgpCodEmpresa(codEmp);
    const agrPpal =
      alerta.agrupappal_bd && alerta.agrupappal_bd !== "SIN AGRUPADOR PRINCIPAL"
        ? alerta.agrupappal_bd
        : "ALL";
    setPgpAgrupappal(agrPpal);
    setPgpCodservInput("");
    setPgpServicio("");
    setVinculoServicioOrigen(null);
    setPgpAgrupador("ALL");
    setPgpDx1Input("");
    setVistaActiva("PACIENTES_PGP");
    setSubVistaPgp("DETALLE");
    cargarDatosPgp(nota.id_nota, ini, fin, codEmp, agrPpal, "", "ALL", "");
  };

  const auditarCupsDesdeComparativoServicios = (item, mesOverride = null) => {
    if (!nota?.id_nota || !item?.codigo_cups) return;
    const anio = compSrvAnio;
    const mk = mesOverride || (compSrvMesFiltro === "ALL" ? "01" : compSrvMesFiltro);
    const ultimoDia = new Date(anio, parseInt(mk, 10), 0).getDate();
    const ini = `${anio}-${mk}-01`;
    const fin = `${anio}-${mk}-${String(ultimoDia).padStart(2, "0")}`;
    setPgpFechaInicio(ini);
    setPgpFechaFin(fin);
    setPgpCodEmpresa(compSrvCodEmpresa || "ALL");
    setPgpAgrupappal("ALL");
    setPgpCodservInput(String(item.codigo_cups));
    setPgpServicio("");
    setVinculoServicioOrigen("cups");
    setPgpAgrupador("ALL");
    setPgpDx1Input("");
    setVistaActiva("PACIENTES_PGP");
    setSubVistaPgp("DETALLE");
    setPaginaPacientes(1);
    cargarDatosPgp(
      nota.id_nota,
      ini,
      fin,
      compSrvCodEmpresa || "ALL",
      "ALL",
      String(item.codigo_cups),
      "ALL",
      "",
      "default",
      ""
    );
  };

  useEffect(() => {
    if (vistaActiva !== "PACIENTES_PGP" || !catalogoCupsServicios.length) return;
    if (vinculoServicioOrigen === "servicio" && pgpServicio.trim()) {
      const cups = cupsRelacionadosServicioPgp(catalogoCupsServicios, pgpServicio);
      const visual = cups.join(", ");
      if (visual && visual !== pgpCodservInput) setPgpCodservInput(visual);
      return;
    }
    if (vinculoServicioOrigen === "servicio") return;
    const codigo = pgpCodservInput.trim();
    if (!codigo) return;
    const { servicio, vinculo } = resolverServicioDesdeCodservPgp(catalogoCupsServicios, codigo);
    if (vinculo === "cups" && servicio && servicio.trim() !== pgpServicio.trim()) {
      setPgpServicio(servicio);
      setVinculoServicioOrigen("cups");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogoCupsServicios, vistaActiva]);

  const intentarCargaAutoFiltrosPgp = () => {
    if (!token || vistaActiva !== "PACIENTES_PGP" || !nota?.id_nota) return;
    if (!esFechaPgpValida(pgpFechaInicio) || !esFechaPgpValida(pgpFechaFin)) return;
    const codservApi = resolverCodservConsultaApiPgp(
      vinculoServicioOrigen,
      pgpServicio,
      pgpCodservInput,
      catalogoCupsServicios
    );
    const clave = claveFiltrosPgpFromValues({
      notaId: nota.id_nota,
      fechaInicio: pgpFechaInicio,
      fechaFin: pgpFechaFin,
      empresa: pgpCodEmpresa,
      agrupadorPrincipal: pgpAgrupappal,
      codserv: codservApi,
      servicio: pgpServicio,
      agrupador: pgpAgrupador,
      dx1: pgpDx1Input,
    });
    if (clave === ultimaClaveFiltrosPgpRef.current) return;
    setPaginaPacientes(1);
    cargarDatosPgp();
  };

  useEffect(() => {
    if (!token || vistaActiva !== "PACIENTES_PGP" || !nota?.id_nota) return undefined;
    if (!esFechaPgpValida(pgpFechaInicio) || !esFechaPgpValida(pgpFechaFin)) return undefined;
    intentarCargaAutoFiltrosPgp();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    token,
    vistaActiva,
    nota?.id_nota,
    pgpFechaInicio,
    pgpFechaFin,
    pgpCodEmpresa,
    pgpAgrupappal,
    pgpAgrupador,
  ]);

  useEffect(() => {
    if (!token || vistaActiva !== "PACIENTES_PGP" || !nota?.id_nota) return undefined;
    if (!esFechaPgpValida(pgpFechaInicio) || !esFechaPgpValida(pgpFechaFin)) return undefined;

    if (pgpDebounceFiltrosTextoRef.current) {
      window.clearTimeout(pgpDebounceFiltrosTextoRef.current);
    }
    pgpDebounceFiltrosTextoRef.current = window.setTimeout(() => {
      pgpDebounceFiltrosTextoRef.current = null;
      intentarCargaAutoFiltrosPgp();
    }, 300);

    return () => {
      if (pgpDebounceFiltrosTextoRef.current) {
        window.clearTimeout(pgpDebounceFiltrosTextoRef.current);
        pgpDebounceFiltrosTextoRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    token,
    vistaActiva,
    nota?.id_nota,
    pgpFechaInicio,
    pgpFechaFin,
    pgpCodservInput,
    pgpServicio,
    pgpDx1Input,
    vinculoServicioOrigen,
    catalogoCupsServicios,
  ]);

  useEffect(() => {
    return () => {
      if (pgpDebounceFiltrosTextoRef.current) {
        window.clearTimeout(pgpDebounceFiltrosTextoRef.current);
        pgpDebounceFiltrosTextoRef.current = null;
      }
      abortPgpRequests();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vistaActiva, nota?.id_nota]);

  useEffect(() => {
    setPaginaPacientes(1);
  }, [busquedaPaciente, subVistaPgp]);

  useEffect(() => {
    if (!drawerAlertasOpen) return;
    const onKey = (e) => {
      if (e.key === "Escape") setDrawerAlertasOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawerAlertasOpen]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownAgrupadorRef.current && !dropdownAgrupadorRef.current.contains(event.target)) {
        setDropdownAgrupadorOpen(false);
      }
      if (dropdownEmpresaRef.current && !dropdownEmpresaRef.current.contains(event.target)) {
        setDropdownEmpresaOpen(false);
      }
      if (dropdownAgrupappalRef.current && !dropdownAgrupappalRef.current.contains(event.target)) {
        setDropdownAgrupappalOpen(false);
      }
      if (dropdownServicioRef.current && !dropdownServicioRef.current.contains(event.target)) {
        setDropdownServicioOpen(false);
      }
      if (dropdownCompMesRef.current && !dropdownCompMesRef.current.contains(event.target)) {
        setDropdownCompMesOpen(false);
      }
      if (dropdownCompEmpresaRef.current && !dropdownCompEmpresaRef.current.contains(event.target)) {
        setDropdownCompEmpresaOpen(false);
      }
      if (dropdownCompEstadoRef.current && !dropdownCompEstadoRef.current.contains(event.target)) {
        setDropdownCompEstadoOpen(false);
      }
      if (dropdownCompAgrupadorRef.current && !dropdownCompAgrupadorRef.current.contains(event.target)) {
        setDropdownCompAgrupadorOpen(false);
      }
      if (dropdownCompSrvMesRef.current && !dropdownCompSrvMesRef.current.contains(event.target)) {
        setDropdownCompSrvMesOpen(false);
      }
      if (dropdownCompSrvEmpresaRef.current && !dropdownCompSrvEmpresaRef.current.contains(event.target)) {
        setDropdownCompSrvEmpresaOpen(false);
      }
      if (dropdownCompSrvEstadoRef.current && !dropdownCompSrvEstadoRef.current.contains(event.target)) {
        setDropdownCompSrvEstadoOpen(false);
      }
      if (dropdownDivMesRef.current && !dropdownDivMesRef.current.contains(event.target)) {
        setDropdownDivMesOpen(false);
      }
      if (dropdownDivEmpresaRef.current && !dropdownDivEmpresaRef.current.contains(event.target)) {
        setDropdownDivEmpresaOpen(false);
      }
      if (dropdownDivAgrupadorRef.current && !dropdownDivAgrupadorRef.current.contains(event.target)) {
        setDropdownDivAgrupadorOpen(false);
      }
      if (dropdownDivServicioRef.current && !dropdownDivServicioRef.current.contains(event.target)) {
        setDropdownDivServicioOpen(false);
      }
      if (menuGuiaRef.current && !menuGuiaRef.current.contains(event.target)) {
        setMenuGuiaOpen(false);
      }
    };
    const handleEscapeDropdowns = (e) => {
      if (e.key === "Escape") {
        setDropdownCompMesOpen(false);
        setDropdownCompEmpresaOpen(false);
        setDropdownCompEstadoOpen(false);
        setDropdownCompAgrupadorOpen(false);
        setBusquedaCompAgrupador("");
        setDropdownCompSrvMesOpen(false);
        setDropdownCompSrvEmpresaOpen(false);
        setDropdownCompSrvEstadoOpen(false);
        setDropdownServicioOpen(false);
        setBusquedaServicioPgp("");
        setDropdownDivMesOpen(false);
        setDropdownDivEmpresaOpen(false);
        setDropdownDivAgrupadorOpen(false);
        setBusquedaDivAgrupador("");
        setDropdownDivServicioOpen(false);
        setBusquedaDivServicio("");
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscapeDropdowns);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscapeDropdowns);
    };
  }, []);

  const handleImportExcel = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);

    setLoading(true);
    setLoadingMsg("Importando 1.188 registros a Oracle...");
    try {
      const res = await fetch(`${API_URL}/notas-tecnicas/importar`, {
        method: "POST",
        headers: authHeaders,
        body: formData,
      });
      const errData = await res.json().catch(() => ({ detail: "Error interno en el servidor" }));
      if (!res.ok) {
        const detail = errData.detail;
        throw new Error(
          typeof detail === "string" ? detail : JSON.stringify(detail) || "Error importando Excel"
        );
      }
      await cargarListaNotas();
      await cargarDetalleNota(errData.id_nota);
      if (errData.mensaje) alert(errData.mensaje);
    } catch (err) {
      alert(err.message);
    } finally {
      setLoading(false);
      setLoadingMsg("");
      e.target.value = "";
    }
  };

  const handleCellChange = (idAgrupador, idDetalle, field, rawVal) => {
    const isTextField = field === "codigo_cups" || field === "descripcion";
    const cleanVal = isTextField ? rawVal : (isNaN(parseFloat(rawVal)) ? 0 : parseFloat(rawVal));

    setNota((prev) => ({
      ...prev,
      agrupadores: prev.agrupadores.map((agr) => {
        if (agr.id_agrupador !== idAgrupador) return agr;
        return {
          ...agr,
          detalles: agr.detalles.map((det) =>
            det.id_detalle === idDetalle ? { ...det, [field]: cleanVal } : det
          ),
        };
      }),
    }));
  };

  const esEstadoCotizaciones = (estado) => estado === "COTIZACIONES" || estado === "CONTRATACION";

  const handleEliminarCupsNuevo = async (idAgrupador, det) => {
    if (!det.estado_contratacion) return;
    const confirmar = window.confirm(
      `¿Deseas eliminar el CUPS nuevo "${det.codigo_cups} - ${det.descripcion}"?`
    );
    if (!confirmar) return;

    try {
      const res = await fetch(`${API_URL}/detalle-cups/${det.id_detalle}`, {
        method: "DELETE",
        headers: authHeaders,
      });
      const { data, raw } = await parseApiResponse(res);
      if (!res.ok) throw new Error(mensajeErrorHttp(res, raw, data));
      setNota((prev) => ({
        ...prev,
        agrupadores: prev.agrupadores.map((agr) =>
          agr.id_agrupador !== idAgrupador
            ? agr
            : {
                ...agr,
                detalles: agr.detalles.filter((d) => d.id_detalle !== det.id_detalle),
              }
        ),
      }));
    } catch (err) {
      alert(err.message);
    }
  };

  const handleToggleEstado = async (idAgrupador, idDetalle, estadoActual) => {
    const nuevoEstado = esEstadoCotizaciones(estadoActual) ? "OK" : "COTIZACIONES";
    try {
      const res = await fetch(`${API_URL}/detalle-cups/${idDetalle}/estado`, {
        method: "PATCH",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ estado_contratacion: nuevoEstado }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || "No se pudo cambiar el estado");
      }
      setNota((prev) => ({
        ...prev,
        agrupadores: prev.agrupadores.map((agr) => {
          if (agr.id_agrupador !== idAgrupador) return agr;
          return {
            ...agr,
            detalles: agr.detalles.map((det) =>
              det.id_detalle === idDetalle
                ? { ...det, estado_contratacion: nuevoEstado }
                : det
            ),
          };
        }),
      }));
    } catch (err) {
      alert(err.message);
    }
  };

  const handleSaveChanges = async () => {
    if (!nota) return;
    setGuardando(true);
    try {
      const detallesFlat = nota.agrupadores.flatMap((a) =>
        a.detalles.map((d) => ({
          id_detalle: d.id_detalle,
          codigo_cups: d.estado_contratacion ? d.codigo_cups : null,
          descripcion: d.estado_contratacion ? d.descripcion : null,
          frecuencia_anual: d.frecuencia_anual,
          costo_medio_evento: d.costo_medio_evento,
        }))
      );
      const res = await fetch(`${API_URL}/notas-tecnicas/${nota.id_nota}`, {
        method: "PUT",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ poblacion: nota.poblacion, detalles: detallesFlat }),
      });
      if (!res.ok) throw new Error("No se pudieron guardar los cambios");
      alert("Nota Técnica actualizada en Oracle correctamente.");
    } catch (err) {
      alert(err.message);
    } finally {
      setGuardando(false);
    }
  };

  const handleGuardarObservacion = async (e) => {
    e.preventDefault();
    if (!modalObs) return;
    setModalObs((prev) => ({ ...prev, guardando: true }));
    try {
      const res = await fetch(`${API_URL}/detalle-cups/${modalObs.det.id_detalle}/observacion`, {
        method: "PATCH",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ observacion: modalObs.textoObs }),
      });
      const { data, raw } = await parseApiResponse(res);
      if (!res.ok) throw new Error(mensajeErrorHttp(res, raw, data));
      setNota((prev) => ({
        ...prev,
        agrupadores: prev.agrupadores.map((agr) =>
          agr.id_agrupador !== modalObs.idAgrupador
            ? agr
            : {
                ...agr,
                detalles: agr.detalles.map((d) =>
                  d.id_detalle === modalObs.det.id_detalle
                    ? { ...d, observacion: data.observacion }
                    : d
                ),
              }
        ),
      }));
      setModalObs(null);
    } catch (err) {
      alert(err.message);
      setModalObs((prev) => (prev ? { ...prev, guardando: false } : null));
    }
  };

  const handleAgregarCupsSubmit = async (e) => {
    e.preventDefault();
    if (!modalCupsAgrId) return;
    const agrId = modalCupsAgrId;
    const res = await fetch(`${API_URL}/agrupadores/${agrId}/cups`, {
      method: "POST",
      headers: { ...authHeaders, "Content-Type": "application/json" },
      body: JSON.stringify({
        codigo_cups: nuevoCups.codigo_cups,
        descripcion: nuevoCups.descripcion,
        frecuencia_anual: parseFloat(nuevoCups.frecuencia_anual) || 0,
        costo_medio_evento: parseFloat(nuevoCups.costo_medio_evento) || 0,
        observacion: nuevoCups.observacion,
      }),
    });
    if (res.ok) {
      setModalCupsAgrId(null);
      setNuevoCups({
        codigo_cups: "",
        descripcion: "",
        frecuencia_anual: 0,
        costo_medio_evento: 0,
        observacion: "",
      });
      setExpandedGroups((prev) => ({ ...prev, [agrId]: true }));
      await cargarDetalleNota(nota.id_nota);
      setExpandedGroups((prev) => ({ ...prev, [agrId]: true }));
    }
  };

  const calculos = useMemo(() => {
    if (!nota) return null;
    const poblacionNum = Number(nota.poblacion) || 0;
    let valorTotalMesBase = 0;

    const agrupadoresCalc = nota.agrupadores.map((agr) => {
      let freqAgr = 0;
      let evAnioAgr = 0;
      let evMesAgr = 0;
      let costoTotalAgr = 0;
      let cxuAgr = 0;

      const detallesCalc = agr.detalles.map((det) => {
        const freq = Number(det.frecuencia_anual) || 0;
        const cme = Number(det.costo_medio_evento) || 0;
        const eventosAnio = freq * poblacionNum;
        const eventosMes = eventosAnio / 12;
        const costoTotal = eventosMes * cme;
        const cxu = poblacionNum > 0 ? costoTotal / poblacionNum : 0;

        freqAgr += freq;
        evAnioAgr += eventosAnio;
        evMesAgr += eventosMes;
        costoTotalAgr += costoTotal;
        cxuAgr += cxu;

        if (!det.estado_contratacion) {
          valorTotalMesBase += costoTotal;
        }

        return {
          ...det,
          eventosAnio,
          eventosMes,
          eventoMes: eventosMes,
          costoTotal,
          cxu,
        };
      });

      const cmeAgr = evMesAgr > 0 ? costoTotalAgr / evMesAgr : 0;

      return {
        ...agr,
        detalles: detallesCalc,
        totales: {
          frecuencia_anual: freqAgr,
          eventosAnio: evAnioAgr,
          eventosMes: evMesAgr,
          costo_medio_evento: cmeAgr,
          costoTotal: costoTotalAgr,
          cxu: cxuAgr,
        },
      };
    });

    const cxuGlobal = poblacionNum > 0 ? valorTotalMesBase / poblacionNum : 0;
    const pctC = Number(nota.pct_contributivo) || 0.78;
    const contributivo = valorTotalMesBase * pctC;
    const subsidiado = valorTotalMesBase - contributivo;

    return {
      agrupadores: agrupadoresCalc,
      valorTotalMes: valorTotalMesBase,
      valorTotalMesGlobal: valorTotalMesBase,
      cxuGlobal,
      contributivo,
      subsidiado,
      valorContributivo: contributivo,
      valorSubsidiado: subsidiado,
    };
  }, [nota]);

  const toggleAgrupador = (idAgr) => {
    setExpandedGroups((prev) => ({ ...prev, [idAgr]: !prev[idAgr] }));
  };

  const expandirTodos = (expandir) => {
    if (!nota) return;
    if (!expandir) {
      setExpandedGroups({});
    } else {
      const all = {};
      nota.agrupadores.forEach((a) => {
        all[a.id_agrupador] = true;
      });
      setExpandedGroups(all);
    }
  };

  const expandirPrimerAgrupadorTour = () => {
    if (nota?.agrupadores?.length > 0) {
      const primerId = nota.agrupadores[0].id_agrupador;
      setExpandedGroups((prev) => ({ ...prev, [primerId]: true }));
    }
  };

  const tourDetalleGuia = useMemo(() => {
    if (!calculos?.agrupadores?.length) {
      return { primerAgrId: null, badgeDetKey: null, obsDetKey: null };
    }
    const primerAgrId = calculos.agrupadores[0].id_agrupador;
    let badgeDetKey = null;
    let obsDetKey = null;
    for (const agr of calculos.agrupadores) {
      for (const det of agr.detalles) {
        if (det.estado_contratacion) {
          const key = `${agr.id_agrupador}-${det.id_detalle}`;
          if (!badgeDetKey) badgeDetKey = key;
          if (!obsDetKey) obsDetKey = key;
          break;
        }
      }
      if (badgeDetKey) break;
    }
    return { primerAgrId, badgeDetKey, obsDetKey };
  }, [calculos]);

  const handleNuevaPestana = () => {
    setNota(null);
    setExpandedGroups({});
    setFiltroTexto("");
    setFiltroEstado("TODOS");
    setSoloConFrecuencia(false);
    resetContextoPgp();
  };

  const tieneExcelCargado = Boolean(nota);
  const importBloqueado = tieneExcelCargado || loading;

  const kpiPgp = useMemo(() => {
    const totalPacientesAcum = resumenPgp
      .filter((r) => r.metrica === "Pacientes")
      .reduce((s, r) => s + (r.acumulado || 0), 0);
    const pacientesUnicos =
      typeof pacientesUnicosRango === "number"
        ? pacientesUnicosRango
        : new Set(detallePacientesPgp.map((p) => p.identificacion)).size;
    const valorDesdeResumen = resumenPgp
      .filter((r) => r.metrica === "Total")
      .reduce((s, r) => s + (Number(r.acumulado) || 0), 0);
    const valorTotal =
      typeof valorTotalPgpRango === "number" ? valorTotalPgpRango : valorDesdeResumen;
    return { totalPacientesAcum, pacientesUnicos, valorTotal };
  }, [resumenPgp, detallePacientesPgp, pacientesUnicosRango, valorTotalPgpRango]);

  const totalesVerticalesPgp = useMemo(() => {
    const sumaPacientes = {};
    const sumaTotal = {};
    MESES_KEYS.forEach((k) => {
      sumaPacientes[k] = 0;
      sumaTotal[k] = 0;
    });

    resumenPgp.forEach((row) => {
      const destino = row.metrica === "Pacientes" ? sumaPacientes : sumaTotal;
      MESES_KEYS.forEach((k) => {
        destino[k] += Number(row[k]) || 0;
      });
    });

    return { pacientes: sumaPacientes, total: sumaTotal };
  }, [resumenPgp]);

  const datosGraficasMensualesPgp = useMemo(() => {
    return MESES_GRAFICA.map((m) => {
      let pacientesTotal = 0;
      let pacientes10243 = 0;
      let pacientes10244 = 0;
      let valorTotal = 0;
      let valor10243 = 0;
      let valor10244 = 0;

      resumenPgp.forEach((row) => {
        const val = Number(row[m.key]) || 0;
        const cod = String(row.codempresa || "");
        if (row.metrica === "Pacientes") {
          pacientesTotal += val;
          if (cod === "10243") pacientes10243 += val;
          if (cod === "10244") pacientes10244 += val;
        } else {
          valorTotal += val;
          if (cod === "10243") valor10243 += val;
          if (cod === "10244") valor10244 += val;
        }
      });

      return {
        ...m,
        pacientesTotal,
        pacientes10243,
        pacientes10244,
        valorTotal,
        valor10243,
        valor10244,
      };
    });
  }, [resumenPgp]);

  const techoMensualGraficaPgp = useMemo(() => {
    if (!calculos) return 0;
    const emp = pgpFiltrosAplicados.codEmpresa || "ALL";
    if (emp === "10243") return Number(calculos.valorContributivo) || 0;
    if (emp === "10244") return Number(calculos.valorSubsidiado) || 0;
    return Number(calculos.valorTotalMesGlobal) || 0;
  }, [calculos, pgpFiltrosAplicados.codEmpresa]);

  const { rankingAgrupappalChart, totalAnalizadoAgrupappal } = useMemo(() => {
    const base = Array.isArray(rankingAgrupappalPgp) ? rankingAgrupappalPgp : [];
    const totalAnalizado = base.reduce((acc, item) => acc + (Number(item.total) || 0), 0);
    const chart = base.map((item, idx) => {
      const total = Number(item.total) || 0;
      const nombreCompleto = item.agrupappal || item.nombre || "SIN AGRUPADOR PRINCIPAL";
      return {
        ...item,
        agrupappal: nombreCompleto,
        nombreCompleto,
        ranking: idx + 1,
        porcentaje: totalAnalizado > 0 ? (total / totalAnalizado) * 100 : 0,
      };
    });
    return { rankingAgrupappalChart: chart, totalAnalizadoAgrupappal: totalAnalizado };
  }, [rankingAgrupappalPgp]);

  const listaMedOncologicosPgp = useMemo(() => {
    if (Array.isArray(pgpMedOncologicos)) return pgpMedOncologicos;
    if (Array.isArray(pgpMedOncologicos?.items)) return pgpMedOncologicos.items;
    return [];
  }, [pgpMedOncologicos]);

  const medOncologicosFiltrados = useMemo(() => {
    const base = listaMedOncologicosPgp;
    const q = busquedaMedOncologico.trim().toLowerCase();
    const filtrados = !q
      ? [...base]
      : base.filter((item) => {
          const cod = String(item?.codserv ?? "").toLowerCase();
          const srv = String(item?.servicio ?? "").toLowerCase();
          return cod.includes(q) || srv.includes(q);
        });
    filtrados.sort((a, b) => {
      if (metricaMedOncologicos === "valor") {
        return Number(b?.valor_total ?? 0) - Number(a?.valor_total ?? 0);
      }
      return Number(b?.cantidad_consumida ?? 0) - Number(a?.cantidad_consumida ?? 0);
    });
    return filtrados;
  }, [listaMedOncologicosPgp, busquedaMedOncologico, metricaMedOncologicos]);

  const medOncologicosChartData = useMemo(() => {
    const metricKey = metricaMedOncologicos === "valor" ? "valor_total" : "cantidad_consumida";
    return medOncologicosFiltrados.map((item) => {
      const etiquetaFull = `${item.codserv || "SIN_CODIGO"} · ${item.servicio || "SIN DESCRIPCIÓN"}`;
      const etiquetaCorta =
        etiquetaFull.length > 45 ? `${etiquetaFull.slice(0, 44)}…` : etiquetaFull;
      return {
        ...item,
        etiquetaCorta,
        etiquetaFull,
        barValue: Number(item[metricKey]) || 0,
      };
    });
  }, [medOncologicosFiltrados, metricaMedOncologicos]);

  const medOncologicosChartVisible = useMemo(() => {
    const base = Array.isArray(medOncologicosChartData) ? medOncologicosChartData : [];
    if (verTodosMedOncologicos) return base;
    return base.slice(0, 15);
  }, [medOncologicosChartData, verTodosMedOncologicos]);

  const listaMedicosPgp = useMemo(() => {
    if (Array.isArray(pgpMedicos)) return pgpMedicos;
    if (Array.isArray(pgpMedicos?.items)) return pgpMedicos.items;
    return [];
  }, [pgpMedicos]);

  const medicosFiltrados = useMemo(() => {
    const base = listaMedicosPgp;
    const q = busquedaMedico.trim().toLowerCase();
    const filtrados = !q
      ? [...base]
      : base.filter((item) => {
          const med = String(item?.medico ?? "").toLowerCase();
          const esp = String(item?.especialidad ?? "").toLowerCase();
          return med.includes(q) || esp.includes(q);
        });
    filtrados.sort((a, b) => {
      if (metricaMedicos === "valor") {
        return Number(b?.valor_total ?? 0) - Number(a?.valor_total ?? 0);
      }
      return Number(b?.cantidad_atenciones ?? 0) - Number(a?.cantidad_atenciones ?? 0);
    });
    return filtrados;
  }, [listaMedicosPgp, busquedaMedico, metricaMedicos]);

  const medicosChartData = useMemo(() => {
    const metricKey = metricaMedicos === "valor" ? "valor_total" : "cantidad_atenciones";
    return medicosFiltrados.map((item) => {
      const etiquetaFull = `${item.medico || "SIN MÉDICO"} · ${item.especialidad || "SIN ESPECIALIDAD"}`;
      const etiquetaCorta =
        etiquetaFull.length > 45 ? `${etiquetaFull.slice(0, 44)}…` : etiquetaFull;
      return {
        ...item,
        etiquetaCorta,
        etiquetaFull,
        barValue: Number(item[metricKey]) || 0,
      };
    });
  }, [medicosFiltrados, metricaMedicos]);

  const medicosChartVisible = useMemo(() => {
    const base = Array.isArray(medicosChartData) ? medicosChartData : [];
    if (verTodosMedicos) return base;
    return base.slice(0, 15);
  }, [medicosChartData, verTodosMedicos]);

  const detallePacientesFiltrados = useMemo(() => {
    const base = Array.isArray(detallePacientesPgp) ? detallePacientesPgp : [];
    const q = busquedaPaciente.trim().toLowerCase();

    const filtrados = !q
      ? [...base]
      : base.filter((p) =>
          [p.identificacion, p.nombres, p.empresa, p.mes, p.concepto, p.dx1, p.dx1nom]
            .filter(Boolean)
            .some((campo) => String(campo).toLowerCase().includes(q))
        );

    if (pgpOrdenTotal === "desc") {
      filtrados.sort(
        (a, b) => obtenerMontoNumericoDetallePgp(b) - obtenerMontoNumericoDetallePgp(a)
      );
    } else if (pgpOrdenTotal === "asc") {
      filtrados.sort(
        (a, b) => obtenerMontoNumericoDetallePgp(a) - obtenerMontoNumericoDetallePgp(b)
      );
    }

    return filtrados;
  }, [detallePacientesPgp, busquedaPaciente, pgpOrdenTotal]);

  const kpiPgpVisibles = useMemo(() => {
    const subtitulosBase = {
      atendidos: "Acumulado mensual (resumen)",
      activos: "En el rango de fechas",
      valor: "Acumulado consolidado tmpbi1",
    };
    const q = busquedaPaciente.trim();
    if (subVistaPgp !== "DETALLE" || !q) {
      return {
        totalPacientesAcum: kpiPgp.totalPacientesAcum,
        pacientesUnicos: kpiPgp.pacientesUnicos,
        valorTotal: kpiPgp.valorTotal,
        subtitulos: subtitulosBase,
        respondeABusqueda: false,
      };
    }

    const filas = detallePacientesFiltrados;
    const clavePacienteMes = (p) =>
      `${String(p.identificacion ?? "").trim()}|${String(p.mes ?? "").trim()}`;
    const clavesMes = filas
      .map(clavePacienteMes)
      .filter((clave) => clave !== "|" && !clave.startsWith("|") && !clave.endsWith("|"));
    const totalPacientesAcum = new Set(clavesMes).size;
    const pacientesUnicos = new Set(
      filas.map((p) => String(p.identificacion ?? "").trim()).filter(Boolean)
    ).size;
    const valorTotal = filas.reduce((sum, p) => sum + obtenerMontoNumericoDetallePgp(p), 0);

    return {
      totalPacientesAcum,
      pacientesUnicos,
      valorTotal,
      subtitulos: {
        atendidos: "Filtrado en detalle",
        activos: "Pacientes únicos filtrados",
        valor: "Suma según búsqueda",
      },
      respondeABusqueda: true,
    };
  }, [kpiPgp, subVistaPgp, busquedaPaciente, detallePacientesFiltrados]);

  const totalPaginasPacientes = Math.max(1, Math.ceil(detallePacientesFiltrados.length / PAGE_SIZE_PACIENTES));
  const detallePacientesPagina = useMemo(() => {
    const start = (paginaPacientes - 1) * PAGE_SIZE_PACIENTES;
    return detallePacientesFiltrados.slice(start, start + PAGE_SIZE_PACIENTES);
  }, [detallePacientesFiltrados, paginaPacientes]);

  const agrupadoresFiltradosDropdown = useMemo(() => {
    const q = busquedaAgrupador
      .trim()
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    if (!q) return opcionesAgrupador;
    return opcionesAgrupador.filter((agr) =>
      agr
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .includes(q)
    );
  }, [opcionesAgrupador, busquedaAgrupador]);

  const agrupappalesFiltrados = useMemo(() => {
    const q = busquedaAgrupappal.trim().toLowerCase();
    if (!q) return opcionesAgrupappal;
    return opcionesAgrupappal.filter((v) => v.toLowerCase().includes(q));
  }, [opcionesAgrupappal, busquedaAgrupappal]);

  const serviciosFiltradosDropdown = useMemo(() => {
    const q = normalizarTextoBusquedaPgp(busquedaServicioPgp.trim());
    if (!q) return opcionesServicio;
    return opcionesServicio.filter((s) => normalizarTextoBusquedaPgp(s).includes(q));
  }, [opcionesServicio, busquedaServicioPgp]);

  useEffect(() => {
    if (!detalleServicioModal) return;
    const onKey = (e) => {
      if (e.key === "Escape") setDetalleServicioModal(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [detalleServicioModal]);

  const codservConsultaPgpUi = useMemo(
    () =>
      resolverCodservConsultaApiPgp(
        vinculoServicioOrigen,
        pgpServicio,
        pgpCodservInput,
        catalogoCupsServicios
      ),
    [vinculoServicioOrigen, pgpServicio, pgpCodservInput, catalogoCupsServicios]
  );

  const filtrosPgpPendientes = useMemo(
    () =>
      pgpFechaInicio !== pgpFiltrosAplicados.fechaInicio ||
      pgpFechaFin !== pgpFiltrosAplicados.fechaFin ||
      pgpCodEmpresa !== pgpFiltrosAplicados.codEmpresa ||
      pgpAgrupappal !== pgpFiltrosAplicados.agrupappal ||
      codservConsultaPgpUi !== (pgpFiltrosAplicados.codserv || "").trim() ||
      (pgpServicio || "").trim() !== (pgpFiltrosAplicados.servicio || "").trim() ||
      pgpAgrupador !== pgpFiltrosAplicados.agrupador ||
      (pgpDx1Input || "").trim() !== (pgpFiltrosAplicados.dx1 || "").trim(),
    [
      pgpFechaInicio,
      pgpFechaFin,
      pgpCodEmpresa,
      pgpAgrupappal,
      codservConsultaPgpUi,
      pgpServicio,
      pgpAgrupador,
      pgpDx1Input,
      pgpFiltrosAplicados,
    ]
  );

  const aplicarFiltrosPgp = () => {
    if (!nota?.id_nota) return;
    if (pgpDebounceFiltrosTextoRef.current) {
      window.clearTimeout(pgpDebounceFiltrosTextoRef.current);
      pgpDebounceFiltrosTextoRef.current = null;
    }
    setDropdownEmpresaOpen(false);
    setDropdownAgrupadorOpen(false);
    setDropdownAgrupappalOpen(false);
    setDropdownServicioOpen(false);
    setPaginaPacientes(1);
    cargarDatosPgp(
      nota.id_nota,
      pgpFechaInicio,
      pgpFechaFin,
      pgpCodEmpresa,
      pgpAgrupappal,
      null,
      pgpAgrupador,
      pgpDx1Input
    );
  };

  const tieneAgrupadorSeleccionado = pgpAgrupador !== "ALL";
  const tieneDx1Escrito = pgpDx1Input.trim().length > 0;
  const tieneCodservEscrito = pgpCodservInput.trim().length > 0;
  const tieneServicioEscrito = pgpServicio.trim().length > 0;
  const fechasDefectoPgpIni = `${anioActual}-01-01`;
  const fechasDefectoPgpFin = `${anioActual}-12-31`;
  const hayFiltrosActivos =
    pgpFechaInicio !== fechasDefectoPgpIni ||
    pgpFechaFin !== fechasDefectoPgpFin ||
    pgpCodEmpresa !== "ALL" ||
    pgpAgrupappal !== "ALL" ||
    tieneCodservEscrito ||
    tieneServicioEscrito ||
    tieneAgrupadorSeleccionado ||
    tieneDx1Escrito;

  const handleLimpiarFiltrosPgp = () => {
    if (pgpDebounceFiltrosTextoRef.current) {
      window.clearTimeout(pgpDebounceFiltrosTextoRef.current);
      pgpDebounceFiltrosTextoRef.current = null;
    }
    ultimaClaveFiltrosPgpRef.current = "";
    setPgpFechaInicio(fechasDefectoPgpIni);
    setPgpFechaFin(fechasDefectoPgpFin);
    setPgpCodEmpresa("ALL");
    setPgpAgrupappal("ALL");
    setBusquedaAgrupappal("");
    setPgpCodservInput("");
    setPgpServicio("");
    setVinculoServicioOrigen(null);
    setOpcionesServicio([]);
    setBusquedaServicioPgp("");
    setDropdownServicioOpen(false);
    setPgpAgrupador("ALL");
    setPgpDx1Input("");
    setBusquedaAgrupador("");
    setDropdownEmpresaOpen(false);
    setDropdownAgrupadorOpen(false);
    setDropdownAgrupappalOpen(false);
    setPaginaPacientes(1);
    setPgpOrdenTotal("default");
  };

  const calcCompValoresItem = (item) => {
    const pactadoMensual = Number(item.costo_mensual_pactado) || 0;
    if (compMesFiltro === "ALL") {
      return {
        pactado: pactadoMensual * 12,
        ejecutado: Number(item.total_anual_real) || 0,
        celda: null,
      };
    }
    const celda = item.meses?.[compMesFiltro] || {};
    return {
      pactado: pactadoMensual,
      ejecutado: Number(celda.real) || 0,
      celda,
    };
  };

  const nombreAgrupadorItemComparativo = (item) =>
    String(item.agrupador_nt || item.agrupador || item.agrupador_tmpbi1 || "").trim();

  const itemsComparativoSinFiltroAgrupador = useMemo(() => {
    const items = comparativoPgp?.comparativo_items || [];
    return items.filter((item) => {
      const { pactado, ejecutado } = calcCompValoresItem(item);
      const porcentaje = pactado > 0 ? (ejecutado / pactado) * 100 : ejecutado > 0 ? 100 : 0;
      if (compFiltroEstado === "SOBRECOSTO" && porcentaje <= 100) return false;
      if (compFiltroEstado === "PREVENTIVO" && (porcentaje < 85 || porcentaje > 100)) return false;
      if (compFiltroEstado === "DENTRO" && porcentaje >= 85) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comparativoPgp, compFiltroEstado, compMesFiltro]);

  const listaAgrupadoresComparativo = useMemo(() => {
    const setAgrupadores = new Set();
    itemsComparativoSinFiltroAgrupador.forEach((item) => {
      const nombre = nombreAgrupadorItemComparativo(item);
      if (nombre) setAgrupadores.add(nombre);
    });
    return Array.from(setAgrupadores).sort((a, b) => a.localeCompare(b, "es"));
  }, [itemsComparativoSinFiltroAgrupador]);

  const agrupadoresComparativoFiltrados = useMemo(() => {
    const q = normalizarTextoBusquedaPgp(busquedaCompAgrupador.trim());
    if (!q) return listaAgrupadoresComparativo;
    return listaAgrupadoresComparativo.filter((nombre) =>
      normalizarTextoBusquedaPgp(nombre).includes(q)
    );
  }, [listaAgrupadoresComparativo, busquedaCompAgrupador]);

  const itemsComparativoVisibles = useMemo(() => {
    const agrupadorSel = compBusqueda.trim();
    return itemsComparativoSinFiltroAgrupador.filter((item) => {
      if (agrupadorSel && nombreAgrupadorItemComparativo(item) !== agrupadorSel) return false;
      return true;
    });
  }, [itemsComparativoSinFiltroAgrupador, compBusqueda]);

  const datosGraficaComparativo = useMemo(
    () =>
      itemsComparativoVisibles.map((item) => {
        const { pactado, ejecutado } = calcCompValoresItem(item);
        const porcentaje = pactado > 0 ? (ejecutado / pactado) * 100 : ejecutado > 0 ? 100 : 0;
        const nombre = item.agrupador_nt || item.agrupappal_bd;
        return {
          agrupappal: nombre.length > 18 ? `${nombre.slice(0, 17)}…` : nombre,
          nombreCompleto: nombre,
          pactadoChart: pactado,
          ejecutadoChart: ejecutado,
          porcentajeChart: porcentaje,
        };
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [itemsComparativoVisibles, compMesFiltro]
  );

  const kpisComparativo = useMemo(() => {
    let techo = 0;
    let ejecutado = 0;
    itemsComparativoVisibles.forEach((item) => {
      const { pactado, ejecutado: ej } = calcCompValoresItem(item);
      techo += pactado;
      ejecutado += ej;
    });
    return {
      techo,
      ejecutado,
      desviacion: ejecutado - techo,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemsComparativoVisibles, compMesFiltro]);

  const calcCompSrvValoresItem = (item) => {
    const pactadoMensual = Number(item.techo_mensual_nt) || 0;
    const frecPactadaMes = Number(item.frecuencia_pactada_mes) || 0;
    if (compSrvMesFiltro === "ALL") {
      const cantidadAnual = Object.values(item.meses || {}).reduce(
        (acc, m) => acc + (Number(m?.cantidad) || 0),
        0
      );
      return {
        pactado: pactadoMensual * 12,
        ejecutado: Number(item.total_anual_ejecutado) || 0,
        frecPactada: frecPactadaMes * 12,
        cantidadReal: cantidadAnual,
        celda: null,
      };
    }
    const celda = item.meses?.[compSrvMesFiltro] || {};
    return {
      pactado: pactadoMensual,
      ejecutado: Number(celda.ejecutado) || 0,
      frecPactada: frecPactadaMes,
      cantidadReal: Number(celda.cantidad) || 0,
      celda,
    };
  };

  const obtenerEstadoFilaCompServ = (item) => {
    const { pactado, ejecutado, celda } = calcCompSrvValoresItem(item);
    const estadoRaw =
      celda?.estado ||
      (ejecutado <= 0 ? "SIN_CONSUMO" : pactado > 0 && ejecutado / pactado > 1
        ? "CRITICA"
        : pactado > 0 && ejecutado / pactado >= 0.85
          ? "PREVENTIVA"
          : "OK");
    return String(estadoRaw).toUpperCase().replace(/\s+/g, "_");
  };

  const alternarOrdenEjecutadoServicios = () => {
    setOrdenEjecutadoServicios((prev) =>
      prev === "default" ? "desc" : prev === "desc" ? "asc" : "default"
    );
    setPaginaCompServicios(1);
  };

  const opcionesCompSrvMesFiltradas = useMemo(() => {
    const q = busquedaCompSrvMes.trim().toLowerCase();
    if (!q) return COMP_MESES_OPTS;
    return COMP_MESES_OPTS.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [busquedaCompSrvMes]);

  useEffect(() => {
    setPaginaCompServicios(1);
  }, [
    compSrvAnio,
    compSrvMesFiltro,
    compSrvCodEmpresa,
    compSrvFiltroEstado,
    compSrvBusqueda,
    subVistaComparativoServicios,
    ordenEjecutadoServicios,
  ]);

  const serviciosComparativoPreEstado = useMemo(() => {
    const base = Array.isArray(comparativoServicios?.items) ? comparativoServicios.items : [];
    return base.filter((item) => {
      const q = compSrvBusqueda.trim().toLowerCase();
      if (q) {
        const blob = `${item.codigo_cups} ${item.descripcion_nt} ${item.servicio_tmpbi1}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comparativoServicios, compSrvBusqueda, compSrvMesFiltro]);

  const conteosEstadoCompServ = useMemo(() => {
    const counts = { ALL: 0, CRITICA: 0, PREVENTIVA: 0, OK: 0, SIN_CONSUMO: 0 };
    serviciosComparativoPreEstado.forEach((item) => {
      counts.ALL += 1;
      const estadoFila = obtenerEstadoFilaCompServ(item);
      if (counts[estadoFila] !== undefined) counts[estadoFila] += 1;
    });
    return counts;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviciosComparativoPreEstado, compSrvMesFiltro]);

  const serviciosComparativoFiltrados = useMemo(() => {
    let resultado = serviciosComparativoPreEstado.filter((item) => {
      if (compSrvFiltroEstado === "ALL") return true;
      return obtenerEstadoFilaCompServ(item) === compSrvFiltroEstado;
    });

    resultado = resultado.map((item) => ({
      ...item,
      ejecutado: calcCompSrvValoresItem(item).ejecutado,
    }));

    if (ordenEjecutadoServicios === "desc") {
      resultado.sort((a, b) => Number(b.ejecutado || 0) - Number(a.ejecutado || 0));
    } else if (ordenEjecutadoServicios === "asc") {
      resultado.sort((a, b) => Number(a.ejecutado || 0) - Number(b.ejecutado || 0));
    }

    return resultado;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    serviciosComparativoPreEstado,
    compSrvFiltroEstado,
    compSrvMesFiltro,
    ordenEjecutadoServicios,
  ]);

  const compServPaginacion = useMemo(() => {
    const totalServiciosFiltrados = serviciosComparativoFiltrados.length;
    const totalPaginasCompServicios = Math.max(
      1,
      Math.ceil(totalServiciosFiltrados / ITEMS_POR_PAGINA_SERVICIOS)
    );
    const paginaActualCompServicios = Math.min(paginaCompServicios, totalPaginasCompServicios);
    const inicioSliceServicios =
      (paginaActualCompServicios - 1) * ITEMS_POR_PAGINA_SERVICIOS;
    const serviciosPaginados = serviciosComparativoFiltrados.slice(
      inicioSliceServicios,
      inicioSliceServicios + ITEMS_POR_PAGINA_SERVICIOS
    );
    return {
      totalServiciosFiltrados,
      totalPaginasCompServicios,
      paginaActualCompServicios,
      inicioSliceServicios,
      finSliceServicios: Math.min(
        inicioSliceServicios + ITEMS_POR_PAGINA_SERVICIOS,
        totalServiciosFiltrados
      ),
      serviciosPaginados,
    };
  }, [serviciosComparativoFiltrados, paginaCompServicios]);

  const opcionesDivMes = useMemo(
    () =>
      MESES_PGP_LABELS.map((nombre, i) => {
        const num = i + 1;
        const dias = new Date(divAnio, num, 0).getDate();
        return { value: num, nombre, dias, label: `${nombre} · ${dias}d` };
      }),
    [divAnio]
  );

  const opcionesDivMesFiltradas = useMemo(() => {
    const q = normalizarTextoBusquedaPgp(busquedaDivMes.trim());
    if (!q) return opcionesDivMes;
    return opcionesDivMes.filter((o) => normalizarTextoBusquedaPgp(o.label).includes(q));
  }, [opcionesDivMes, busquedaDivMes]);

  const enriquecerFilaDivision = useCallback(
    (row, usarMes = divMes) => {
      const mk = String(usarMes);
      const mc = row.meses?.[mk] || {};
      const dias = mc.dias_mes || new Date(divAnio, usarMes, 0).getDate();
      const techo = Number(row.techo_mensual) || 0;
      const ej = Number(mc.ejecutado_real ?? row.ejecutado_real) || 0;
      return {
        ...row,
        techo_mensual: techo,
        ejecutado_real: ej,
        cupo_quincenal: techo / 2,
        cupo_semanal: techo / 4,
        cupo_diario: dias > 0 ? techo / dias : 0,
        dias_mes: dias,
      };
    },
    [divAnio, divMes]
  );

  const agrupadoresDivisionBase = useMemo(() => {
    const base = Array.isArray(divisionMensual?.agrupadores) ? divisionMensual.agrupadores : [];
    return base.map((r) => enriquecerFilaDivision(r));
  }, [divisionMensual, enriquecerFilaDivision]);

  const serviciosDivisionBase = useMemo(() => {
    const base = Array.isArray(divisionMensual?.servicios) ? divisionMensual.servicios : [];
    return base.map((r) => enriquecerFilaDivision(r));
  }, [divisionMensual, enriquecerFilaDivision]);

  const listaAgrupadoresDivision = useMemo(() => {
    const s = new Set(agrupadoresDivisionBase.map((r) => r.agrupador).filter(Boolean));
    return Array.from(s).sort((a, b) => a.localeCompare(b, "es"));
  }, [agrupadoresDivisionBase]);

  const listaServiciosDivision = useMemo(() => {
    const s = new Set();
    serviciosDivisionBase.forEach((r) => {
      const lbl = r.servicio_nt || r.servicio_tmpbi1;
      if (lbl) s.add(lbl);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b, "es"));
  }, [serviciosDivisionBase]);

  const opcionesDivAgrupadorFiltradas = useMemo(() => {
    const q = normalizarTextoBusquedaPgp(busquedaDivAgrupador.trim());
    if (!q) return listaAgrupadoresDivision;
    return listaAgrupadoresDivision.filter((n) => normalizarTextoBusquedaPgp(n).includes(q));
  }, [listaAgrupadoresDivision, busquedaDivAgrupador]);

  const opcionesDivServicioFiltradas = useMemo(() => {
    const q = normalizarTextoBusquedaPgp(busquedaDivServicio.trim());
    if (!q) return listaServiciosDivision;
    return listaServiciosDivision.filter((n) => normalizarTextoBusquedaPgp(n).includes(q));
  }, [listaServiciosDivision, busquedaDivServicio]);

  const agrupadoresDivisionFiltrados = useMemo(() => {
    return agrupadoresDivisionBase.filter((row) => {
      if (divAgrupador !== "ALL" && row.agrupador !== divAgrupador) return false;
      return true;
    });
  }, [agrupadoresDivisionBase, divAgrupador]);

  const serviciosDivisionFiltrados = useMemo(() => {
    let rows = serviciosDivisionBase.filter((row) => {
      if (divServicio !== "ALL") {
        const lbl = row.servicio_nt || row.servicio_tmpbi1 || "";
        if (lbl !== divServicio) return false;
      }
      const q = divCupsDebounced.trim().toUpperCase();
      if (q && !String(row.codigo_cups || "").toUpperCase().includes(q)) return false;
      return true;
    });
    const { col, dir } = ordenDivisionServicios;
    if (col) {
      rows = [...rows].sort((a, b) => {
        const av = Number(a[col]) || 0;
        const bv = Number(b[col]) || 0;
        return dir === "asc" ? av - bv : bv - av;
      });
    }
    return rows;
  }, [serviciosDivisionBase, divServicio, divCupsDebounced, ordenDivisionServicios]);

  const filasKpiDivisionActivas = useMemo(() => {
    if (subVistaDivision === "SERVICIOS") return serviciosDivisionFiltrados;
    return agrupadoresDivisionFiltrados;
  }, [subVistaDivision, serviciosDivisionFiltrados, agrupadoresDivisionFiltrados]);

  const totalesKpiDivision = useMemo(() => {
    const techo = filasKpiDivisionActivas.reduce((a, r) => a + (Number(r.techo_mensual) || 0), 0);
    const ejecutado = filasKpiDivisionActivas.reduce((a, r) => a + (Number(r.ejecutado_real) || 0), 0);
    const dias =
      filasKpiDivisionActivas[0]?.dias_mes || new Date(divAnio, divMes, 0).getDate();
    return {
      techo,
      quincenal: techo / 2,
      semanal: techo / 4,
      diario: dias > 0 ? techo / dias : 0,
      ejecutado,
      dias,
    };
  }, [filasKpiDivisionActivas, divAnio, divMes]);

  const divisionPaginacionServicios = useMemo(() => {
    const total = serviciosDivisionFiltrados.length;
    const totalPaginas = Math.max(1, Math.ceil(total / ITEMS_POR_PAGINA_SERVICIOS));
    const pagina = Math.min(paginaDivisionServicios, totalPaginas);
    const inicio = (pagina - 1) * ITEMS_POR_PAGINA_SERVICIOS;
    return {
      total,
      totalPaginas,
      pagina,
      inicio,
      fin: Math.min(inicio + ITEMS_POR_PAGINA_SERVICIOS, total),
      filas: serviciosDivisionFiltrados.slice(inicio, inicio + ITEMS_POR_PAGINA_SERVICIOS),
    };
  }, [serviciosDivisionFiltrados, paginaDivisionServicios]);

  useEffect(() => {
    setPaginaDivisionServicios(1);
  }, [
    divAnio,
    divMes,
    divEmpresa,
    divAgrupador,
    divServicio,
    divCupsDebounced,
    subVistaDivision,
    ordenDivisionServicios,
  ]);

  useEffect(() => {
    if (
      vistaActiva !== "DIVISION_MENSUAL_DIA" ||
      subVistaDivision !== "SERVICIOS" ||
      divVinculoOrigen === "servicio" ||
      !divCupsDebounced.trim()
    ) {
      return;
    }
    const q = divCupsDebounced.trim().toUpperCase();
    const match = serviciosDivisionBase.find((s) => String(s.codigo_cups || "").toUpperCase() === q);
    if (match) {
      const lbl = match.servicio_nt || match.servicio_tmpbi1;
      if (lbl && divServicio !== lbl) {
        setDivServicio(lbl);
        setDivVinculoOrigen("cups");
      }
    }
  }, [
    divCupsDebounced,
    serviciosDivisionBase,
    divVinculoOrigen,
    divServicio,
    vistaActiva,
    subVistaDivision,
  ]);

  const cerrarDropdownsDivision = useCallback(() => {
    setDropdownDivMesOpen(false);
    setDropdownDivEmpresaOpen(false);
    setDropdownDivAgrupadorOpen(false);
    setDropdownDivServicioOpen(false);
    setBusquedaDivMes("");
    setBusquedaDivAgrupador("");
    setBusquedaDivServicio("");
  }, []);

  const cambiarSubVistaDivision = useCallback(
    (id) => {
      cerrarDropdownsDivision();
      setSubVistaDivision(id);
    },
    [cerrarDropdownsDivision]
  );

  const hayFiltrosDivisionVisibles = useMemo(() => {
    if (subVistaDivision === "SERVICIOS") {
      return (
        divEmpresa !== "ALL" ||
        divServicio !== "ALL" ||
        Boolean(divCupsDebounced.trim())
      );
    }
    return divEmpresa !== "ALL" || divAgrupador !== "ALL";
  }, [subVistaDivision, divEmpresa, divAgrupador, divServicio, divCupsDebounced]);

  const limpiarFiltrosDivision = () => {
    if (subVistaDivision === "SERVICIOS") {
      setDivEmpresa("ALL");
      setDivServicio("ALL");
      setDivCupsInput("");
      setDivCupsDebounced("");
      setDivVinculoOrigen(null);
      return;
    }
    setDivEmpresa("ALL");
    setDivAgrupador("ALL");
  };

  const datosGraficaCompServ = useMemo(() => {
    return [...serviciosComparativoFiltrados]
      .map((item) => {
        const { pactado, ejecutado } = calcCompSrvValoresItem(item);
        return { item, pactado, ejecutado };
      })
      .filter((row) => row.ejecutado > 0)
      .sort((a, b) => (b.ejecutado || 0) - (a.ejecutado || 0))
      .slice(0, 15)
      .map(({ item, pactado, ejecutado }) => {
        const etiqueta = `${item.codigo_cups} · ${item.descripcion_nt || ""}`;
        return {
          cups: etiqueta.length > 22 ? `${etiqueta.slice(0, 21)}…` : etiqueta,
          nombreCompleto: etiqueta,
          descripcionTmp: item.servicio_tmpbi1,
          pactadoChart: pactado,
          ejecutadoChart: ejecutado,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serviciosComparativoFiltrados, compSrvMesFiltro]);

  const alertasPgpAll = useMemo(
    () => (Array.isArray(comparativoPgp?.alertas) ? comparativoPgp.alertas : []),
    [comparativoPgp]
  );

  const alertasPgpMes = useMemo(() => {
    if (compMesFiltro === "ALL") return alertasPgpAll;
    return alertasPgpAll.filter((a) => a.mes === compMesFiltro);
  }, [alertasPgpAll, compMesFiltro]);

  const alertasVisiblesCount =
    compMesFiltro === "ALL" ? alertasPgpAll.length : alertasPgpMes.length;

  const opcionesCompMesFiltradas = useMemo(() => {
    const q = busquedaCompMes.trim().toLowerCase();
    if (!q) return COMP_MESES_OPTS;
    return COMP_MESES_OPTS.filter((opt) => opt.label.toLowerCase().includes(q));
  }, [busquedaCompMes]);

  const alertasDrawerLista = useMemo(() => {
    const base =
      drawerAlertasAlcance === "MES" && compMesFiltro !== "ALL" ? alertasPgpMes : alertasPgpAll;
    let list = [...base];
    if (drawerAlertasSeveridad === "SOBRECOSTO") {
      list = list.filter((a) => a.severidad === "CRITICA");
    } else if (drawerAlertasSeveridad === "SIN_TECHO") {
      list = list.filter((a) => a.severidad === "SIN_CONTRATO");
    } else if (drawerAlertasSeveridad === "PREVENTIVA") {
      list = list.filter((a) => a.severidad === "PREVENTIVA");
    }
    const q = drawerAlertasBusqueda.trim().toLowerCase();
    if (q) {
      list = list.filter((a) =>
        `${a.agrupador || ""} ${a.agrupappal_bd || ""} ${a.clave || ""}`.toLowerCase().includes(q)
      );
    }
    return list;
  }, [
    alertasPgpAll,
    alertasPgpMes,
    drawerAlertasAlcance,
    drawerAlertasSeveridad,
    drawerAlertasBusqueda,
    compMesFiltro,
  ]);

  const {
    exportConsolidadoMensual,
    exportGraficaPacientesMes,
    exportGraficaValorMes,
    exportRankingAgrupappal,
    exportMedOncologicos,
    exportMedicos,
    exportDetallePacientes,
    exportNotaTecnicaTabla,
    exportComparativoGrafica,
    exportComparativoDetalle,
    exportComparativoMatriz,
    exportAlertasPgp,
    exportCompServGrafica,
    exportCompServDetalle,
    exportCompServMatriz,
    exportDivisionAgrupador,
    exportDivisionServicios,
    exportDivisionMatriz,
  } = useExportacionesApp({
    nota,
    calculos,
    MESES_GRAFICA,
    OPCIONES_EMPRESA_PGP,
    OPCIONES_COMP_ESTADO,
    COMP_SERV_ESTADO_OPTS,
    COMP_MESES_OPTS,
    MESES_PGP_LABELS,
    MESES_PGP,
    resumenPgp,
    totalesVerticalesPgp,
    pgpFiltrosAplicados,
    kpiPgp,
    datosGraficasMensualesPgp,
    techoMensualGraficaPgp,
    rankingAgrupappalChart,
    medOncologicosFiltrados,
    medicosFiltrados,
    metricaMedOncologicos,
    metricaMedicos,
    detallePacientesFiltrados,
    busquedaPaciente,
    obtenerMontoNumericoDetallePgp,
    filtroTexto,
    soloConFrecuencia,
    filtroEstado,
    compAnio,
    compMesFiltro,
    compCodEmpresa,
    compFiltroEstado,
    compBusqueda,
    itemsComparativoVisibles,
    datosGraficaComparativo,
    calcCompValoresItem,
    alertasDrawerLista,
    drawerAlertasAlcance,
    drawerAlertasSeveridad,
    drawerAlertasBusqueda,
    compSrvAnio,
    compSrvMesFiltro,
    compSrvCodEmpresa,
    compSrvFiltroEstado,
    compSrvBusqueda,
    serviciosComparativoFiltrados,
    datosGraficaCompServ,
    calcCompSrvValoresItem,
    obtenerEstadoFilaCompServ,
    divAnio,
    divMes,
    divEmpresa,
    divAgrupador,
    divServicio,
    divCupsDebounced,
    subVistaDivision,
    escalaMatrizDivision,
    agrupadoresDivisionFiltrados,
    serviciosDivisionFiltrados,
    busquedaMedOncologico,
    busquedaMedico,
  });

  const filtrarDetallePacientesParaExport = useCallback(
    (base, busqueda, ordenTotal) => {
      const lista = Array.isArray(base) ? [...base] : [];
      const q = String(busqueda || "").trim().toLowerCase();
      const filtrados = !q
        ? lista
        : lista.filter((p) =>
            [p.identificacion, p.nombres, p.empresa, p.mes, p.concepto, p.dx1, p.dx1nom]
              .filter(Boolean)
              .some((campo) => String(campo).toLowerCase().includes(q))
          );
      if (ordenTotal === "desc") {
        filtrados.sort(
          (a, b) => obtenerMontoNumericoDetallePgp(b) - obtenerMontoNumericoDetallePgp(a)
        );
      } else if (ordenTotal === "asc") {
        filtrados.sort(
          (a, b) => obtenerMontoNumericoDetallePgp(a) - obtenerMontoNumericoDetallePgp(b)
        );
      }
      return filtrados;
    },
    []
  );

  const resolverExportDetallePacientes = useCallback(async () => {
    if (!nota?.id_nota) return [];
    const params = buildParamsDetallePgp(pgpFiltrosAplicados, pgpOrdenTotal);
    const url = `${API_URL}/notas-tecnicas/${nota.id_nota}/pgp-detalle-pacientes?${params.toString()}`;
    const data = await fetchJsonConCache(url, { forceRefresh: true });
    const base = Array.isArray(data?.data) ? data.data : [];
    const filtrados = filtrarDetallePacientesParaExport(
      base,
      busquedaPaciente,
      pgpOrdenTotal
    );
    return filasExportDesdeDetallePacientes(filtrados, obtenerMontoNumericoDetallePgp);
  }, [
    nota?.id_nota,
    pgpFiltrosAplicados,
    pgpOrdenTotal,
    busquedaPaciente,
    fetchJsonConCache,
    filtrarDetallePacientesParaExport,
  ]);

  const exportDetallePacientesConCarga = useMemo(
    () => ({
      ...exportDetallePacientes,
      resolverFilasAsync: resolverExportDetallePacientes,
    }),
    [exportDetallePacientes, resolverExportDetallePacientes]
  );

  const renderVistaGestionUsuarios = () => {
    const idUsuarioActual = Number(user?.id) || 0;

    return (
      <div className="space-y-4">
        {toastUsuarioAdmin && (
          <div
            className={`px-4 py-3 rounded-xl text-sm font-semibold border ${
              toastUsuarioAdmin.tipo === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-[#FFF0F5] border-[#F2C6D4] text-[#D81B60]"
            }`}
          >
            {toastUsuarioAdmin.mensaje}
          </div>
        )}

        <section
          data-tour="usuarios-panel"
          className="bg-white border border-[#F2C6D4] rounded-xl p-5 shadow-sm space-y-3"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-extrabold text-[#1B2A59]">Administración de Usuarios del Portal</h2>
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#EEF2FF] text-[#1B2A59]">
              {listaUsuariosIntranet.length} usuario(s) del portal
            </span>
          </div>
          <p className="text-xs text-slate-600 leading-relaxed max-w-4xl">
            <strong className="text-[#1B2A59]">Administrador (admin):</strong> acceso completo a todos los módulos
            analíticos y a la gestión de usuarios.{" "}
            <strong className="text-[#D81B60]">Lector (lector):</strong> acceso a Nota Técnica, Pacientes y Comparativos
            PGP, sin administración de usuarios.
          </p>
          <p className="text-xs text-slate-500 max-w-4xl">
            Se listan únicamente el administrador principal (<code className="text-[11px]">admin</code>) y los usuarios
            creados para Nota Técnica PGP.
          </p>
          <div className="flex flex-wrap items-end gap-3 pt-1">
            <div className="flex-1 min-w-[200px]">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Buscar usuario</label>
              <input
                type="text"
                value={busquedaUsuariosAdmin}
                onChange={(e) => setBusquedaUsuariosAdmin(e.target.value)}
                placeholder="Buscar por USUARIO o NOMBRES..."
                className="w-full h-[40px] px-3 text-sm border border-slate-300 rounded-lg focus:border-[#D81B60] outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Rol</label>
              <select
                value={filtroRolUsuariosAdmin}
                onChange={(e) => setFiltroRolUsuariosAdmin(e.target.value)}
                className="h-[40px] px-3 text-sm border border-slate-300 rounded-lg min-w-[10rem] cursor-pointer"
              >
                <option value="ALL">Todos</option>
                <option value="admin">Administrador</option>
                <option value="lector">Lector</option>
              </select>
            </div>
            <button
              type="button"
              onClick={abrirModalNuevoUsuario}
              className="h-[40px] px-4 text-sm font-bold text-white bg-[#D81B60] rounded-lg hover:bg-[#B81450] cursor-pointer"
            >
              + Nuevo Usuario
            </button>
          </div>
        </section>

        <div className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white shadow-sm">
          <table className="w-full text-xs border-collapse min-w-[960px]">
            <thead className="bg-[#F8E5EC] text-[#1B2A59]">
              <tr>
                {["ID", "Usuario", "Nombre Completo", "Rol del Portal", "Estado", "Último Acceso", "Acciones"].map(
                  (h) => (
                    <th key={h} className="border border-[#F2C6D4] px-3 py-2.5 text-left font-bold">
                      {h}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {cargandoUsuariosIntranet && listaUsuariosIntranet.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-500">
                    Cargando usuarios…
                  </td>
                </tr>
              ) : usuariosAdminFiltrados.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-slate-400">
                    No hay usuarios para los filtros seleccionados.
                  </td>
                </tr>
              ) : (
                usuariosAdminFiltrados.map((u) => {
                  const esYo = Number(u.id) === idUsuarioActual;
                  const esAdminRaiz =
                    Number(u.id) === 0 || String(u.usuario || "").trim().toLowerCase() === "admin";
                  const activo = String(u.estado).trim() === "1";
                  const esAdminRow = (u.portal_rol || "lector").toLowerCase() === "admin";
                  return (
                    <tr key={u.id} className="hover:bg-[#FDF7F9]">
                      <td className="border border-[#F2C6D4] px-3 py-2 font-mono">{u.id}</td>
                      <td className="border border-[#F2C6D4] px-3 py-2">
                        <p className="font-bold text-[#1B2A59]">{u.usuario}</p>
                      </td>
                      <td className="border border-[#F2C6D4] px-3 py-2">{u.nombres}</td>
                      <td className="border border-[#F2C6D4] px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            esAdminRow
                              ? "bg-[#1B2A59] text-white"
                              : "bg-[#FCE7EF] text-[#D81B60]"
                          }`}
                        >
                          {esAdminRow ? "Administrador" : "Lector"}
                        </span>
                      </td>
                      <td className="border border-[#F2C6D4] px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            activo ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                          }`}
                        >
                          {activo ? "Activo" : "Inactivo"}
                        </span>
                      </td>
                      <td className="border border-[#F2C6D4] px-3 py-2 text-slate-600 whitespace-nowrap">
                        {u.fec_ultimolog || "Sin ingresos"}
                      </td>
                      <td className="border border-[#F2C6D4] px-3 py-2">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => abrirModalEditarUsuario(u)}
                            className="px-2.5 py-1 rounded-lg border border-[#1B2A59] text-[#1B2A59] font-semibold hover:bg-slate-50 cursor-pointer"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            disabled={esYo || esAdminRaiz}
                            title={
                              esAdminRaiz
                                ? "El administrador principal no se puede eliminar"
                                : esYo
                                  ? "No puede eliminar su propio usuario"
                                  : "Eliminar usuario"
                            }
                            onClick={() => setConfirmEliminarUsuario(u)}
                            className="px-2.5 py-1 rounded-lg border border-red-300 text-red-700 font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                          >
                            Eliminar
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {modalUsuarioAdminOpen && (
          <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-4">
            <div
              className="w-full max-w-lg bg-white rounded-2xl border border-[#F2C6D4] shadow-2xl max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <header className="px-5 py-4 border-b border-[#F2C6D4] bg-[#1B2A59] text-white rounded-t-2xl">
                <h3 className="text-base font-extrabold">
                  {usuarioAdminEditando ? "Editar usuario" : "Nuevo usuario"}
                </h3>
              </header>
              <form onSubmit={guardarUsuarioAdmin} className="p-5 space-y-3">
                {errorUsuarioAdmin && (
                  <p className="text-xs font-semibold text-[#D81B60] bg-[#FFF0F5] border border-[#F2C6D4] rounded-lg px-3 py-2">
                    {errorUsuarioAdmin}
                  </p>
                )}
                {!usuarioAdminEditando && (
                  <div className="bg-[#EEF2FF]/70 border border-[#C7D2FE] rounded-xl p-3.5 mb-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#1B2A59]">
                          Vincular usuario existente de Intranet (Opcional)
                        </p>
                        {panelVincularAbierto && !usuarioIntranetVinculado && (
                          <p className="text-[11px] text-slate-600 leading-snug mt-1">
                            Busca una persona registrada en{" "}
                            <code className="text-[10px]">INTRANET_USUARIOS</code> para darle acceso con su mismo
                            usuario y contraseña.
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPanelVincularAbierto((p) => {
                            if (p) setDropdownIntranetOpen(false);
                            return !p;
                          });
                        }}
                        className={
                          panelVincularAbierto
                            ? "shrink-0 text-xs font-semibold text-[#1B2A59] hover:text-[#D81B60] bg-white border border-[#C7D2FE] px-2.5 py-1 rounded-lg cursor-pointer"
                            : "shrink-0 text-xs font-semibold text-white bg-[#1B2A59] hover:bg-[#D81B60] px-2.5 py-1 rounded-lg cursor-pointer transition"
                        }
                      >
                        {panelVincularAbierto ? "Ocultar ▲" : "Mostrar buscador ▼"}
                      </button>
                    </div>

                    {usuarioIntranetVinculado && (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200">
                        <span className="text-xs font-semibold text-[#1B2A59]">
                          Vinculado a Intranet:{" "}
                          <span className="font-mono">{usuarioIntranetVinculado.usuario}</span> (ID #
                          {usuarioIntranetVinculado.id})
                        </span>
                        <button
                          type="button"
                          onClick={desvincularUsuarioIntranet}
                          className="text-xs font-bold text-[#D81B60] hover:underline cursor-pointer"
                        >
                          ✕ Desvincular
                        </button>
                      </div>
                    )}

                    {panelVincularAbierto && !usuarioIntranetVinculado && (
                      <div ref={intranetSearchContainerRef} className="space-y-2">
                        <div className="relative">
                          <input
                            type="text"
                            value={busquedaIntranet}
                            onChange={(e) => {
                              setBusquedaIntranet(e.target.value);
                              setDropdownIntranetOpen(true);
                            }}
                            onFocus={() => {
                              cargarIntranetDisponibles(busquedaIntranet, { abrirLista: true });
                              setDropdownIntranetOpen(true);
                            }}
                            placeholder="Buscar por USUARIO o NOMBRES en intranet..."
                            className="w-full pr-28 px-3 py-2 text-sm border border-[#C7D2FE] rounded-lg focus:border-[#1B2A59] outline-none"
                          />
                          <button
                            type="button"
                            onClick={alternarListaIntranet}
                            className="absolute right-2 top-1/2 -translate-y-1/2 px-2 py-1 text-[11px] font-semibold rounded-md bg-[#EEF2FF] text-[#1B2A59] hover:bg-[#FCE7EF] hover:text-[#D81B60] transition cursor-pointer"
                          >
                            {dropdownIntranetOpen ? "Ocultar lista ▲" : "Ver usuarios ▼"}
                          </button>
                        </div>
                        {cargandoIntranet && (
                          <p className="text-[11px] text-slate-500">Buscando en intranet…</p>
                        )}
                        {dropdownIntranetOpen && (
                          <div className="relative z-50 bg-white border border-[#C7D2FE] rounded-xl shadow-lg overflow-hidden">
                            <div className="sticky top-0 bg-slate-50 border-b border-slate-200 px-3 py-1.5 flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-slate-600">
                                Usuarios disponibles en Intranet ({resultadosIntranet.length})
                              </span>
                              <button
                                type="button"
                                onClick={() => setDropdownIntranetOpen(false)}
                                className="text-[11px] font-bold text-[#D81B60] hover:underline cursor-pointer"
                              >
                                Cerrar ✕
                              </button>
                            </div>
                            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                              {resultadosIntranet.length === 0 ? (
                                <p className="text-[11px] text-slate-500 px-3 py-4 text-center">
                                  {cargandoIntranet
                                    ? "Cargando…"
                                    : busquedaIntranet.trim()
                                      ? "Sin coincidencias disponibles para el portal."
                                      : "No hay usuarios disponibles para vincular."}
                                </p>
                              ) : (
                                resultadosIntranet.map((item) => {
                                  const activo = String(item.estado).trim() === "1";
                                  return (
                                    <button
                                      key={item.id}
                                      type="button"
                                      onClick={() => seleccionarUsuarioIntranet(item)}
                                      className="w-full px-3 py-2.5 text-left hover:bg-[#EEF2FF]/60 cursor-pointer"
                                    >
                                      <div className="flex items-start justify-between gap-2">
                                        <span className="min-w-0">
                                          <p className="text-xs font-semibold text-slate-800 truncate">
                                            {item.nombres}
                                          </p>
                                          <span className="inline-block mt-0.5 font-mono text-[10px] font-bold text-[#1B2A59] bg-[#EEF2FF] px-1.5 py-0.5 rounded">
                                            {item.usuario}
                                          </span>
                                        </span>
                                        <div className="text-right shrink-0">
                                          <span className="text-[10px] text-slate-400 block">ID {item.id}</span>
                                          <span
                                            className={`text-[10px] font-bold ${
                                              activo ? "text-emerald-600" : "text-slate-500"
                                            }`}
                                          >
                                            {activo ? "Activo" : "Inactivo"}
                                          </span>
                                        </div>
                                      </div>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Nombre Completo (NOMBRES) *
                  </label>
                  <input
                    maxLength={50}
                    required
                    value={formUsuarioAdmin.nombres}
                    onChange={(e) => setFormUsuarioAdmin((p) => ({ ...p, nombres: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Usuario de Acceso (USUARIO) *
                  </label>
                  <input
                    maxLength={50}
                    required
                    readOnly={Boolean(!usuarioAdminEditando && usuarioIntranetVinculado)}
                    value={formUsuarioAdmin.usuario}
                    onChange={(e) => setFormUsuarioAdmin((p) => ({ ...p, usuario: e.target.value }))}
                    className={`w-full px-3 py-2 text-sm border border-slate-300 rounded-lg ${
                      !usuarioAdminEditando && usuarioIntranetVinculado ? "bg-slate-100 text-slate-700" : ""
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">
                    Contraseña (CONTRASENA){" "}
                    {usuarioAdminEditando || usuarioIntranetVinculado ? "" : "*"}
                  </label>
                  <input
                    type="password"
                    required={!usuarioAdminEditando && !usuarioIntranetVinculado}
                    value={formUsuarioAdmin.contrasena}
                    onChange={(e) => setFormUsuarioAdmin((p) => ({ ...p, contrasena: e.target.value }))}
                    placeholder={
                      usuarioAdminEditando
                        ? "Dejar vacío para mantener la actual"
                        : usuarioIntranetVinculado
                          ? "Opcional: dejar vacío para usar su misma contraseña de Intranet"
                          : "Contraseña de acceso"
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                  {!usuarioAdminEditando && usuarioIntranetVinculado && (
                    <p className="text-[11px] text-[#1B2A59] mt-1.5 leading-snug">
                      Si dejas este campo vacío, ingresará con la misma clave que ya utiliza en la intranet.
                    </p>
                  )}
                </div>
                <fieldset className="border border-[#F2C6D4] rounded-xl p-3 space-y-2">
                  <legend className="text-xs font-bold text-[#1B2A59] px-1">Rol en el Portal (PORTAL_ROL)</legend>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="portal_rol"
                      checked={formUsuarioAdmin.portal_rol === "admin"}
                      onChange={() => setFormUsuarioAdmin((p) => ({ ...p, portal_rol: "admin" }))}
                    />
                    <span className="text-xs">
                      <strong className="text-[#1B2A59]">Administrador (admin)</strong>
                      <span className="block text-slate-500">Analítica completa + gestión de usuarios.</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="portal_rol"
                      checked={formUsuarioAdmin.portal_rol === "lector"}
                      onChange={() => setFormUsuarioAdmin((p) => ({ ...p, portal_rol: "lector" }))}
                    />
                    <span className="text-xs">
                      <strong className="text-[#D81B60]">Lector (lector)</strong>
                      <span className="block text-slate-500">Módulos analíticos sin administración.</span>
                    </span>
                  </label>
                </fieldset>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Estado</label>
                  <select
                    value={formUsuarioAdmin.estado}
                    onChange={(e) => setFormUsuarioAdmin((p) => ({ ...p, estado: e.target.value }))}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  >
                    <option value="1">Activo (1)</option>
                    <option value="0">Inactivo (0)</option>
                  </select>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setModalUsuarioAdminOpen(false);
                      resetVinculoIntranetModal();
                    }}
                    className="px-4 py-2 text-sm border border-slate-300 rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={cargandoUsuariosIntranet}
                    className="px-4 py-2 text-sm font-bold text-white bg-[#D81B60] rounded-lg disabled:opacity-60 cursor-pointer"
                  >
                    {cargandoUsuariosIntranet
                      ? "Guardando…"
                      : usuarioAdminEditando
                        ? "Guardar"
                        : usuarioIntranetVinculado
                          ? "Habilitar Acceso al Portal"
                          : "Guardar"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {confirmEliminarUsuario && (
          <div className="fixed inset-0 z-[70] bg-slate-900/50 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white rounded-2xl border border-[#F2C6D4] shadow-2xl p-5 space-y-4">
              <h3 className="text-base font-extrabold text-[#1B2A59]">Confirmar eliminación</h3>
              <p className="text-sm text-slate-600">
                ¿Eliminar al usuario <strong>{confirmEliminarUsuario.usuario}</strong> (
                {confirmEliminarUsuario.nombres})? Esta acción no se puede deshacer.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmEliminarUsuario(null)}
                  className="px-4 py-2 text-sm border border-slate-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={ejecutarEliminarUsuario}
                  className="px-4 py-2 text-sm font-bold text-white bg-red-600 rounded-lg cursor-pointer"
                >
                  Eliminar
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderVistaDivisionMensualDia = () => {
    const fmtDiv = (n) => `$ ${Math.round(Number(n) || 0).toLocaleString("es-CO")}`;
    const estadoDivisionFila = (techo, ejecutado) => {
      if (!techo || techo <= 0) return "SIN_TECHO";
      if (ejecutado > techo) return "EXCEDIDO";
      return "EN_RITMO";
    };
    const ritmoDivision = (techo, ejecutado, cupoSemanal) => {
      const pctMes = techo > 0 ? (ejecutado / techo) * 100 : ejecutado > 0 ? 100 : 0;
      const semanas = cupoSemanal > 0 ? ejecutado / cupoSemanal : 0;
      return { pctMes, semanas };
    };
    const badgeEstadoDivision = (estado) => {
      if (estado === "EXCEDIDO") {
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#FCE7EF] text-[#D81B60] border border-[#F2C6D4]">
            EXCEDIDO
          </span>
        );
      }
      if (estado === "EN_RITMO") {
        return (
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
            EN RITMO
          </span>
        );
      }
      return (
        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
          SIN TECHO
        </span>
      );
    };
    const celdaRitmoDivision = (row) => {
      const { pctMes, semanas } = ritmoDivision(row.techo_mensual, row.ejecutado_real, row.cupo_semanal);
      const pctBar = Math.min(pctMes, 100);
      const semTxt = semanas.toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      return (
        <div className="min-w-[120px] space-y-1">
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full ${pctMes > 100 ? "bg-[#D81B60]" : "bg-[#1B2A59]"}`}
              style={{ width: `${pctBar}%` }}
            />
          </div>
          <p className="text-[10px] text-slate-600 font-medium">
            {semTxt} / 4 sem · {pctMes.toLocaleString("es-CO", { maximumFractionDigits: 0 })}%
          </p>
        </div>
      );
    };
    const subtituloEscalaMatriz = {
      MENSUAL: "Techo pactado vs. ejecutado real mensual (100%)",
      QUINCENAL: "Cupo quincenal (÷ 2) vs. promedio ejecutado quincenal (÷ 2)",
      SEMANAL: "Cupo semanal (÷ 4) vs. promedio ejecutado semanal (÷ 4)",
      DIARIO: "Cupo diario vs. promedio ejecutado diario (÷ días exactos de cada mes)",
    };

    const valoresCeldaMatriz = (datosMes, mesNumero, techoFallback = 0) => {
      const diasMesCelda =
        datosMes?.dias_mes || new Date(Number(divAnio) || 2026, mesNumero, 0).getDate();
      const divisorEscala =
        escalaMatrizDivision === "QUINCENAL"
          ? 2
          : escalaMatrizDivision === "SEMANAL"
            ? 4
            : escalaMatrizDivision === "DIARIO"
              ? Math.max(Number(diasMesCelda) || 1, 1)
              : 1;
      const techoCelda = (Number(datosMes?.techo_mensual ?? techoFallback) || 0) / divisorEscala;
      const ejecutadoCelda = (Number(datosMes?.ejecutado_real) || 0) / divisorEscala;
      const excedeTecho = ejecutadoCelda > techoCelda && ejecutadoCelda > 0;
      return { techoCelda, ejecutadoCelda, excedeTecho };
    };

    const totalesMatrizPorMes = MESES_GRAFICA.map((_, idx) => {
      const numMes = idx + 1;
      return agrupadoresDivisionFiltrados.reduce(
        (acc, row) => {
          const mc = row.meses?.[String(numMes)] || {};
          const { techoCelda, ejecutadoCelda } = valoresCeldaMatriz(mc, numMes, row.techo_mensual);
          acc.techo += techoCelda;
          acc.ejecutado += ejecutadoCelda;
          return acc;
        },
        { techo: 0, ejecutado: 0 }
      );
    }).map((t) => ({
      ...t,
      excedeTecho: t.ejecutado > t.techo && t.ejecutado > 0,
    }));
    const alternarOrdenDivisionCol = (col) => {
      setOrdenDivisionServicios((prev) => {
        if (prev.col !== col) return { col, dir: "desc" };
        return { col, dir: prev.dir === "desc" ? "asc" : "desc" };
      });
    };
    const claseDisparadorDiv = (abierto) =>
      `w-full h-[42px] box-border px-3 bg-white border rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition ${
        abierto ? "border-[#D81B60] ring-2 ring-[#D81B60]/15" : "border-slate-200"
      }`;

    if (divisionMensual?.configurado === false) {
      return (
        <div className="bg-white border border-[#F2C6D4] rounded-xl p-8 text-center text-sm text-slate-600">
          División Mensual / Día disponible cuando el contrato tenga consulta tmpbi1 configurada (p. ej. Sanitas).
        </div>
      );
    }

    const mesSel = opcionesDivMes.find((m) => m.value === divMes);
    const nombreMesActivo = mesSel?.nombre || MESES_PGP_LABELS[divMes - 1] || "";
    const diasActivo = mesSel?.dias || new Date(divAnio, divMes, 0).getDate();
    const pillContexto = `${nombreMesActivo} ${divAnio} · ${diasActivo} días calendario · 4 semanas · 2 quincenas`;
    const { techo, quincenal, semanal, diario, ejecutado, dias } = totalesKpiDivision;
    const kpiRitmo = ritmoDivision(techo, ejecutado, semanal);
    const semKpi = kpiRitmo.semanas.toLocaleString("es-CO", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });

    const totalesAgr = agrupadoresDivisionFiltrados.reduce(
      (acc, r) => ({
        techo: acc.techo + r.techo_mensual,
        quinc: acc.quinc + r.cupo_quincenal,
        sem: acc.sem + r.cupo_semanal,
        dia: acc.dia + r.cupo_diario,
        ej: acc.ej + r.ejecutado_real,
      }),
      { techo: 0, quinc: 0, sem: 0, dia: 0, ej: 0 }
    );

    const escalaOpciones = [
      { id: "MENSUAL", label: "Mensual (100%)" },
      { id: "QUINCENAL", label: "Quincenal (÷ 2)" },
      { id: "SEMANAL", label: "Semanal (÷ 4)" },
      { id: "DIARIO", label: "Diario (÷ Días del mes)" },
    ];

    const mostrarFiltroAgrupador =
      subVistaDivision === "AGRUPADOR" || subVistaDivision === "MATRIZ";
    const mostrarFiltrosServicioCups = subVistaDivision === "SERVICIOS";

    return (
      <div className="space-y-4">
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 space-y-3 relative z-10">
          <div className="flex flex-col lg:flex-row lg:items-center gap-3 justify-between">
            <button
              type="button"
              data-tour="div-kpis-toggle"
              onClick={() => setMostrarTarjetasDivision((p) => !p)}
              className={
                mostrarTarjetasDivision
                  ? "text-xs font-bold text-[#1B2A59] border border-slate-200 px-3.5 py-2 rounded-xl bg-slate-50 cursor-pointer shrink-0"
                  : "animate-pulso-graficas bg-[#FFF0F5] hover:bg-[#FCE7EF] text-[#D81B60] border border-[#D81B60]/45 font-bold text-xs px-3.5 py-2 rounded-xl cursor-pointer shrink-0"
              }
            >
              {mostrarTarjetasDivision ? "Ocultar tarjetas" : "Mostrar tarjetas"}
            </button>
            <div
              data-tour="div-contexto-bar"
              className="flex flex-wrap items-center gap-2 justify-end flex-1"
            >
              <span className="text-xs font-semibold text-[#1B2A59] bg-[#FCE7EF]/60 border border-[#F2C6D4] px-3 py-2 rounded-full">
                {pillContexto}
              </span>
              <button
                type="button"
                onClick={() => cargarDivisionMensual()}
                disabled={cargandoDivisionMensual}
                className="bg-white hover:bg-[#1B2A59] text-[#1B2A59] hover:text-white border border-[#1B2A59]/25 font-semibold text-xs px-3.5 py-2 rounded-xl cursor-pointer disabled:opacity-50"
              >
                {cargandoDivisionMensual ? "Actualizando…" : "Actualizar"}
              </button>
            </div>
          </div>
          {mostrarTarjetasDivision && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
              <div className="rounded-xl border border-slate-200/80 p-3 bg-white">
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Techo mensual</p>
                <p className="text-lg font-extrabold text-[#1B2A59] mt-1">{fmtDiv(techo)}</p>
              </div>
              <div className="rounded-xl border border-slate-200/80 p-3 bg-white">
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Cupo quincenal (÷ 2)</p>
                <p className="text-lg font-extrabold text-[#1B2A59] mt-1">{fmtDiv(quincenal)}</p>
                <p className="text-[10px] text-slate-500 mt-0.5">Presupuesto cada 2 semanas</p>
              </div>
              <div className="rounded-xl border border-[#D81B60]/35 p-3 bg-[#FFF8FA]">
                <p className="text-[10px] font-bold text-[#D81B60] uppercase tracking-wide">Cupo semanal (÷ 4)</p>
                <p className="text-lg font-extrabold text-[#1B2A59] mt-1">{fmtDiv(semanal)}</p>
                <p className="text-[10px] text-slate-500 mt-0.5">Presupuesto máximo por semana</p>
              </div>
              <div className="rounded-xl border border-slate-200/80 p-3 bg-white">
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
                  Cupo diario (÷ {dias} días)
                </p>
                <p className="text-lg font-extrabold text-[#1B2A59] mt-1">{fmtDiv(diario)}</p>
                <p className="text-[10px] text-slate-500 mt-0.5">Promedio diario permitido</p>
              </div>
              <div className="rounded-xl border border-slate-200/80 p-3 bg-white">
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Ejecutado real mes</p>
                <p className="text-lg font-extrabold text-[#D81B60] mt-1">{fmtDiv(ejecutado)}</p>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  {semKpi} de 4,0 sem consumidas ·{" "}
                  {kpiRitmo.pctMes.toLocaleString("es-CO", { maximumFractionDigits: 0 })}%
                </p>
              </div>
            </div>
          )}
        </section>

        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 overflow-visible relative z-30">
          <div
            data-tour="div-filtros-bar"
            className="flex flex-col lg:flex-row lg:flex-wrap lg:items-end gap-3 w-full min-w-0 overflow-visible"
          >
            <div className="w-full min-w-0 lg:w-[86px] shrink-0">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Año</label>
              <input
                type="number"
                min={2020}
                max={2035}
                value={divAnio}
                onChange={(e) => setDivAnio(Number(e.target.value) || divAnio)}
                className="w-full h-[42px] box-border px-3 text-sm border border-slate-200 rounded-xl focus:border-[#D81B60] outline-none"
              />
            </div>
            <div ref={dropdownDivMesRef} className={claseZIndexDropdown(dropdownDivMesOpen, "w-full lg:w-[170px] shrink-0")}>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mes de análisis</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownDivMesOpen((p) => !p);
                  setDropdownDivEmpresaOpen(false);
                  setDropdownDivAgrupadorOpen(false);
                  setDropdownDivServicioOpen(false);
                }}
                className={claseDisparadorDiv(dropdownDivMesOpen)}
              >
                <span className="truncate whitespace-nowrap text-xs font-medium text-slate-800 min-w-0">
                  {mesSel?.label || "Mes"}
                </span>
                <IconChevronDownCompSrv open={dropdownDivMesOpen} />
              </button>
              <CompSrvAnimatedDropdownPanel open={dropdownDivMesOpen} className="w-64 !max-h-none !py-0">
                <div className="p-2 border-b border-slate-100">
                  <input
                    type="text"
                    value={busquedaDivMes}
                    onChange={(e) => setBusquedaDivMes(e.target.value)}
                    placeholder="Buscar mes..."
                    className="w-full px-2.5 py-1.5 text-xs border border-[#D81B60] rounded-lg focus:outline-none"
                  />
                </div>
                <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 py-1">
                  {opcionesDivMesFiltradas.map((opcion) => (
                    <button
                      key={opcion.value}
                      type="button"
                      onClick={() => {
                        setDivMes(opcion.value);
                        setDropdownDivMesOpen(false);
                        setBusquedaDivMes("");
                      }}
                      className={`w-full px-3 py-2 text-left text-xs flex justify-between ${
                        divMes === opcion.value ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : "hover:bg-slate-50"
                      }`}
                    >
                      {opcion.label}
                      {divMes === opcion.value && <span>✓</span>}
                    </button>
                  ))}
                </div>
              </CompSrvAnimatedDropdownPanel>
            </div>
            <div
              ref={dropdownDivEmpresaRef}
              className={claseZIndexDropdown(dropdownDivEmpresaOpen, "w-full min-w-0 lg:w-[275px] shrink-0")}
            >
              <label className="block text-xs font-semibold text-slate-600 mb-1">Empresa / Régimen</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownDivEmpresaOpen((p) => !p);
                  setDropdownDivMesOpen(false);
                  setDropdownDivAgrupadorOpen(false);
                  setDropdownDivServicioOpen(false);
                }}
                className={claseDisparadorDiv(dropdownDivEmpresaOpen)}
              >
                <span className="truncate whitespace-nowrap text-xs font-medium text-slate-800 min-w-0 flex-1 text-left">
                  {OPCIONES_EMPRESA_PGP.find((o) => o.value === divEmpresa)?.label ||
                    "Todas (10243 Contributivo + 10244 Subsidiado)"}
                </span>
                <IconChevronDownCompSrv open={dropdownDivEmpresaOpen} />
              </button>
              <CompSrvAnimatedDropdownPanel open={dropdownDivEmpresaOpen} className="w-80 max-h-72 overflow-y-auto">
                {OPCIONES_EMPRESA_PGP.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setDivEmpresa(opt.value);
                      setDropdownDivEmpresaOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left text-xs ${
                      divEmpresa === opt.value ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : "hover:bg-slate-50"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </CompSrvAnimatedDropdownPanel>
            </div>
            {mostrarFiltroAgrupador && (
              <div
                ref={dropdownDivAgrupadorRef}
                className={claseZIndexDropdown(dropdownDivAgrupadorOpen, "w-full lg:flex-1 min-w-[180px]")}
              >
                <label className="block text-xs font-semibold text-slate-600 mb-1">Agrupador</label>
                <button
                  type="button"
                  onClick={() => {
                    setDropdownDivAgrupadorOpen((p) => !p);
                    setDropdownDivMesOpen(false);
                    setDropdownDivEmpresaOpen(false);
                    setDropdownDivServicioOpen(false);
                  }}
                  className={claseDisparadorDiv(dropdownDivAgrupadorOpen)}
                >
                  <span className="truncate text-xs font-medium text-slate-800">
                    {divAgrupador === "ALL"
                      ? `Todos (${listaAgrupadoresDivision.length})`
                      : divAgrupador}
                  </span>
                  <IconChevronDownCompSrv open={dropdownDivAgrupadorOpen} />
                </button>
                <CompSrvAnimatedDropdownPanel
                  open={dropdownDivAgrupadorOpen}
                  className="w-full min-w-[240px] !max-h-none !py-0"
                >
                  <div className="p-2 border-b border-slate-100">
                    <input
                      type="text"
                      value={busquedaDivAgrupador}
                      onChange={(e) => setBusquedaDivAgrupador(e.target.value)}
                      placeholder="Buscar agrupador..."
                      className="w-full px-2.5 py-1.5 text-xs border border-[#D81B60] rounded-lg focus:outline-none"
                    />
                  </div>
                  <div className="max-h-56 overflow-y-auto py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setDivAgrupador("ALL");
                        setDropdownDivAgrupadorOpen(false);
                        setBusquedaDivAgrupador("");
                      }}
                      className={`w-full px-3 py-2 text-left text-xs ${
                        divAgrupador === "ALL" ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : "hover:bg-slate-50"
                      }`}
                    >
                      Todos ({listaAgrupadoresDivision.length})
                    </button>
                    {opcionesDivAgrupadorFiltradas.map((nombre) => (
                      <button
                        key={nombre}
                        type="button"
                        onClick={() => {
                          setDivAgrupador(nombre);
                          setDropdownDivAgrupadorOpen(false);
                          setBusquedaDivAgrupador("");
                        }}
                        className={`w-full px-3 py-2 text-left text-xs truncate ${
                          divAgrupador === nombre ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : "hover:bg-slate-50"
                        }`}
                      >
                        {nombre}
                      </button>
                    ))}
                  </div>
                </CompSrvAnimatedDropdownPanel>
              </div>
            )}
            {mostrarFiltrosServicioCups && (
              <>
                <div
                  ref={dropdownDivServicioRef}
                  className={claseZIndexDropdown(dropdownDivServicioOpen, "w-full lg:flex-1 min-w-[180px]")}
                >
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Servicio</label>
                  <button
                    type="button"
                    onClick={() => {
                      setDropdownDivServicioOpen((p) => !p);
                      setDropdownDivMesOpen(false);
                      setDropdownDivEmpresaOpen(false);
                      setDropdownDivAgrupadorOpen(false);
                    }}
                    className={claseDisparadorDiv(dropdownDivServicioOpen)}
                  >
                    <span className="truncate text-xs font-medium text-slate-800">
                      {divServicio === "ALL"
                        ? `Todos (${listaServiciosDivision.length})`
                        : divServicio}
                    </span>
                    <IconChevronDownCompSrv open={dropdownDivServicioOpen} />
                  </button>
                  <CompSrvAnimatedDropdownPanel
                    open={dropdownDivServicioOpen}
                    className="w-full min-w-[240px] !max-h-none !py-0"
                  >
                    <div className="p-2 border-b border-slate-100">
                      <input
                        type="text"
                        value={busquedaDivServicio}
                        onChange={(e) => setBusquedaDivServicio(e.target.value)}
                        placeholder="Buscar servicio..."
                        className="w-full px-2.5 py-1.5 text-xs border border-[#D81B60] rounded-lg focus:outline-none"
                      />
                    </div>
                    <div className="max-h-56 overflow-y-auto py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDivServicio("ALL");
                          setDivVinculoOrigen(null);
                          setDropdownDivServicioOpen(false);
                          setBusquedaDivServicio("");
                        }}
                        className={`w-full px-3 py-2 text-left text-xs ${
                          divServicio === "ALL" ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : "hover:bg-slate-50"
                        }`}
                      >
                        Todos ({listaServiciosDivision.length})
                      </button>
                      {opcionesDivServicioFiltradas.map((nombre) => (
                        <button
                          key={nombre}
                          type="button"
                          onClick={() => {
                            setDivServicio(nombre);
                            setDivVinculoOrigen("servicio");
                            const cups = serviciosDivisionBase
                              .filter((s) => (s.servicio_nt || s.servicio_tmpbi1) === nombre)
                              .map((s) => s.codigo_cups)
                              .filter(Boolean);
                            const unico = cups.length === 1 ? cups[0] : "";
                            setDivCupsInput(unico);
                            setDropdownDivServicioOpen(false);
                            setBusquedaDivServicio("");
                          }}
                          className={`w-full px-3 py-2 text-left text-xs truncate ${
                            divServicio === nombre ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : "hover:bg-slate-50"
                          }`}
                        >
                          {nombre}
                        </button>
                      ))}
                    </div>
                  </CompSrvAnimatedDropdownPanel>
                </div>
                <div className="w-full lg:flex-1 min-w-[140px]">
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Código CUPS</label>
                  <input
                    type="text"
                    value={divCupsInput}
                    onChange={(e) => {
                      setDivCupsInput(e.target.value);
                      if (divVinculoOrigen === "servicio") setDivVinculoOrigen(null);
                    }}
                    placeholder="Buscar CUPS…"
                    className="w-full h-[38px] box-border px-3 text-xs font-mono border border-slate-200 rounded-lg focus:border-[#D81B60] outline-none"
                  />
                </div>
              </>
            )}
            {hayFiltrosDivisionVisibles && (
              <button
                type="button"
                onClick={limpiarFiltrosDivision}
                className="h-[38px] self-end text-xs font-semibold text-slate-500 hover:text-[#D81B60] px-2 cursor-pointer shrink-0"
              >
                Limpiar
              </button>
            )}
          </div>

          <div data-tour="div-subvistas" className="flex flex-wrap gap-2 mt-4">
            {[
              { id: "AGRUPADOR", label: "1. División por Agrupador" },
              { id: "SERVICIOS", label: "2. División por Servicio (CUPS)" },
              { id: "MATRIZ", label: "3. Matriz Mes a Mes (Ene - Dic)" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => cambiarSubVistaDivision(tab.id)}
                className={`text-xs font-bold px-3.5 py-2 rounded-full transition cursor-pointer ${
                  subVistaDivision === tab.id
                    ? "bg-[#D81B60] text-white shadow-sm"
                    : "bg-[#FCE7EF] text-[#1B2A59] hover:bg-[#FAD1E1]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </section>

        {cargandoDivisionMensual && !divisionMensual ? (
          <div className="text-center text-sm text-slate-500 py-8">Cargando división mensual…</div>
        ) : null}

        {subVistaDivision === "AGRUPADOR" && (
          <ContenedorExportable
            exportar={exportDivisionAgrupador}
            className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden relative z-10"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left min-w-[900px]">
                <thead>
                  <tr className="bg-[#FDF7F9] border-b border-[#F2C6D4] text-slate-600">
                    <th className="px-3 py-3 font-bold">Agrupador</th>
                    <th className="px-3 py-3 font-bold text-[#1B2A59]">Techo Mensual ($)</th>
                    <th className="px-3 py-3 font-semibold bg-slate-50/70">Quincenal (÷ 2)</th>
                    <th className="px-3 py-3 font-semibold bg-[#FFF8FA] text-[#D81B60]">Semanal (÷ 4)</th>
                    <th className="px-3 py-3 font-semibold bg-slate-50/70">Diario (÷ {diasActivo}d)</th>
                    <th className="px-3 py-3 font-bold">Ejecutado Real ($)</th>
                    <th className="px-3 py-3 font-semibold">Ritmo de Consumo</th>
                    <th className="px-3 py-3 font-semibold">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {agrupadoresDivisionFiltrados.map((row) => {
                    const est = estadoDivisionFila(row.techo_mensual, row.ejecutado_real);
                    return (
                      <tr key={row.agrupador} className="hover:bg-slate-50/50">
                        <td className="px-3 py-2.5 font-medium text-slate-800 max-w-[220px]">{row.agrupador}</td>
                        <td className="px-3 py-2.5 font-bold text-[#1B2A59]">{fmtDiv(row.techo_mensual)}</td>
                        <td className="px-3 py-2.5 bg-slate-50/40">{fmtDiv(row.cupo_quincenal)}</td>
                        <td className="px-3 py-2.5 bg-[#FFF8FA]/80 font-semibold text-[#1B2A59]">
                          {fmtDiv(row.cupo_semanal)}
                        </td>
                        <td className="px-3 py-2.5 bg-slate-50/40">{fmtDiv(row.cupo_diario)}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-800">{fmtDiv(row.ejecutado_real)}</td>
                        <td className="px-3 py-2.5">{celdaRitmoDivision(row)}</td>
                        <td className="px-3 py-2.5">{badgeEstadoDivision(est)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-[#1B2A59] text-white font-bold sticky bottom-0">
                    <td className="px-3 py-3">Totales visibles</td>
                    <td className="px-3 py-3">{fmtDiv(totalesAgr.techo)}</td>
                    <td className="px-3 py-3">{fmtDiv(totalesAgr.quinc)}</td>
                    <td className="px-3 py-3">{fmtDiv(totalesAgr.sem)}</td>
                    <td className="px-3 py-3">{fmtDiv(totalesAgr.dia)}</td>
                    <td className="px-3 py-3">{fmtDiv(totalesAgr.ej)}</td>
                    <td colSpan={2} className="px-3 py-3" />
                  </tr>
                </tfoot>
              </table>
            </div>
          </ContenedorExportable>
        )}

        {subVistaDivision === "SERVICIOS" && (
          <ContenedorExportable
            exportar={exportDivisionServicios}
            className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden relative z-10"
          >
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left min-w-[1040px]">
                <thead>
                  <tr className="bg-[#FDF7F9] border-b border-[#F2C6D4] text-slate-600">
                    <th className="px-3 py-3 font-bold">CUPS (NT)</th>
                    <th className="px-3 py-3 font-semibold">Servicio / Agrupador</th>
                    <th
                      className="px-3 py-3 font-bold text-[#1B2A59] cursor-pointer"
                      onClick={() => alternarOrdenDivisionCol("techo_mensual")}
                    >
                      Techo Mensual ($) {ordenDivisionServicios.col === "techo_mensual" ? (ordenDivisionServicios.dir === "desc" ? "↓" : "↑") : ""}
                    </th>
                    <th
                      className="px-3 py-3 font-semibold bg-slate-50/70 cursor-pointer"
                      onClick={() => alternarOrdenDivisionCol("cupo_quincenal")}
                    >
                      Quincenal (÷ 2)
                    </th>
                    <th
                      className="px-3 py-3 font-semibold bg-[#FFF8FA] text-[#D81B60] cursor-pointer"
                      onClick={() => alternarOrdenDivisionCol("cupo_semanal")}
                    >
                      Semanal (÷ 4)
                    </th>
                    <th
                      className="px-3 py-3 font-semibold bg-slate-50/70 cursor-pointer"
                      onClick={() => alternarOrdenDivisionCol("cupo_diario")}
                    >
                      Diario (÷ {diasActivo}d)
                    </th>
                    <th
                      className="px-3 py-3 font-bold cursor-pointer"
                      onClick={() => alternarOrdenDivisionCol("ejecutado_real")}
                    >
                      Ejecutado Real ($)
                    </th>
                    <th className="px-3 py-3 font-semibold">Ritmo / Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {divisionPaginacionServicios.filas.map((row) => {
                    const est = estadoDivisionFila(row.techo_mensual, row.ejecutado_real);
                    return (
                      <tr key={row.codigo_cups} className="hover:bg-slate-50/50">
                        <td className="px-3 py-2.5">
                          <span className="font-mono text-[10px] font-bold bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            {row.codigo_cups}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 max-w-[260px]">
                          <p className="font-medium text-slate-800 truncate">{row.servicio_nt || row.servicio_tmpbi1}</p>
                          <p className="text-[10px] text-slate-500 truncate">{row.agrupador}</p>
                        </td>
                        <td className="px-3 py-2.5 font-bold text-[#1B2A59]">{fmtDiv(row.techo_mensual)}</td>
                        <td className="px-3 py-2.5 bg-slate-50/40">{fmtDiv(row.cupo_quincenal)}</td>
                        <td className="px-3 py-2.5 bg-[#FFF8FA]/80">{fmtDiv(row.cupo_semanal)}</td>
                        <td className="px-3 py-2.5 bg-slate-50/40">{fmtDiv(row.cupo_diario)}</td>
                        <td className="px-3 py-2.5 font-semibold">{fmtDiv(row.ejecutado_real)}</td>
                        <td className="px-3 py-2.5 space-y-1">
                          {celdaRitmoDivision(row)}
                          {badgeEstadoDivision(est)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 border-t border-[#F2C6D4] bg-[#FDF7F9] text-xs text-slate-600">
              <p>
                Mostrando{" "}
                {divisionPaginacionServicios.total === 0 ? 0 : divisionPaginacionServicios.inicio + 1} –{" "}
                {divisionPaginacionServicios.fin} de {divisionPaginacionServicios.total} servicios
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={divisionPaginacionServicios.pagina <= 1}
                  onClick={() => setPaginaDivisionServicios((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-[#1B2A59] text-[#1B2A59] font-semibold disabled:opacity-40 cursor-pointer"
                >
                  ← Anterior
                </button>
                <span className="font-semibold text-[#1B2A59]">
                  Página {divisionPaginacionServicios.pagina} de {divisionPaginacionServicios.totalPaginas}
                </span>
                <button
                  type="button"
                  disabled={divisionPaginacionServicios.pagina >= divisionPaginacionServicios.totalPaginas}
                  onClick={() =>
                    setPaginaDivisionServicios((p) =>
                      Math.min(divisionPaginacionServicios.totalPaginas, p + 1)
                    )
                  }
                  className="px-3 py-1.5 rounded-lg border border-[#D81B60] bg-[#D81B60] text-white font-semibold disabled:opacity-40 cursor-pointer"
                >
                  Siguiente →
                </button>
              </div>
            </div>
          </ContenedorExportable>
        )}

        {subVistaDivision === "MATRIZ" && (
          <ContenedorExportable
            exportar={exportDivisionMatriz}
            className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden relative z-10"
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 border-b border-slate-100">
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#1B2A59]">Proyección vs ejecutado — 12 meses</p>
                <p className="text-xs text-slate-500 mt-0.5">
                  {subtituloEscalaMatriz[escalaMatrizDivision] || subtituloEscalaMatriz.MENSUAL}
                </p>
              </div>
              <div
                data-tour="div-matriz-escala"
                className="flex flex-wrap gap-1 p-1 bg-slate-100 rounded-xl shrink-0 overflow-visible relative z-20"
              >
                {escalaOpciones.map((op) => (
                  <button
                    key={op.id}
                    type="button"
                    onClick={() => setEscalaMatrizDivision(op.id)}
                    className={`text-[10px] font-bold px-2.5 py-1.5 rounded-lg cursor-pointer transition ${
                      escalaMatrizDivision === op.id
                        ? "bg-white text-[#D81B60] shadow-sm"
                        : "text-slate-600 hover:text-[#1B2A59]"
                    }`}
                  >
                    {op.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto max-h-[70vh]">
              <table className="w-full text-[10px] text-left min-w-[1100px]">
                <thead className="sticky top-0 z-10 bg-[#FDF7F9]">
                  <tr className="border-b border-[#F2C6D4]">
                    <th className="px-3 py-2 font-bold sticky left-0 z-20 bg-[#FDF7F9] min-w-[200px]">Agrupador</th>
                    {MESES_GRAFICA.map((m, idx) => (
                      <th key={m.key} className="px-2 py-2 font-semibold text-center min-w-[88px]">
                        {m.corto}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {agrupadoresDivisionFiltrados.map((row) => (
                    <tr key={`mat-${row.agrupador}`} className="hover:bg-slate-50/40">
                      <td className="px-3 py-2 font-medium text-slate-800 sticky left-0 bg-white z-[5] border-r border-slate-100 max-w-[200px] truncate">
                        {row.agrupador}
                      </td>
                      {MESES_GRAFICA.map((_, idx) => {
                        const numMes = idx + 1;
                        const mc = row.meses?.[String(numMes)] || {};
                        const { techoCelda, ejecutadoCelda, excedeTecho } = valoresCeldaMatriz(
                          mc,
                          numMes,
                          row.techo_mensual
                        );
                        return (
                          <td key={numMes} className="px-2 py-2 align-top text-center">
                            <p className="font-bold text-xs text-[#1B2A59]">
                              {fmtDiv(Math.round(techoCelda))}
                            </p>
                            <p
                              className={`text-[9px] mt-0.5 ${
                                excedeTecho
                                  ? "text-[#D81B60] font-semibold"
                                  : "text-slate-500"
                              }`}
                            >
                              Ej: {fmtDiv(Math.round(ejecutadoCelda))}
                            </p>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-[#1B2A59] text-white font-bold border-t border-[#F2C6D4]">
                    <td className="px-3 py-2.5 sticky left-0 z-20 bg-[#1B2A59] min-w-[200px]">
                      TOTAL GENERAL
                    </td>
                    {totalesMatrizPorMes.map((tot, idx) => (
                      <td key={MESES_GRAFICA[idx].key} className="px-2 py-2.5 text-center align-top">
                        <p className="font-bold text-xs text-white">
                          {fmtDiv(Math.round(tot.techo))}
                        </p>
                        <p
                          className={`text-[9px] mt-0.5 ${
                            tot.excedeTecho ? "text-[#FCE7EF] font-semibold" : "text-white/75"
                          }`}
                        >
                          Ej: {fmtDiv(Math.round(tot.ejecutado))}
                        </p>
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          </ContenedorExportable>
        )}
      </div>
    );
  };

  const renderVistaComparativoServicios = () => {
    if (comparativoServicios?.configurado === false) {
      return (
        <div className="bg-white border border-[#F2C6D4] rounded-xl p-8 text-center text-sm text-slate-600">
          Comparativo por servicios disponible cuando el contrato tenga consulta tmpbi1 configurada (p. ej. Sanitas).
        </div>
      );
    }

    const mesLabelSrv =
      compSrvMesFiltro === "ALL"
        ? "Año completo"
        : COMP_MESES_OPTS.find((m) => m.value === compSrvMesFiltro)?.label || compSrvMesFiltro;
    const estadoCompSrvSeleccionado = COMP_SERV_ESTADO_OPTS.find((o) => o.value === compSrvFiltroEstado);
    const claseDisparadorCompSrv = (abierto) =>
      `w-full h-[42px] box-border px-3 bg-white border rounded-xl text-left flex items-center justify-between gap-2 cursor-pointer transition ${
        abierto ? "border-[#D81B60] ring-2 ring-[#D81B60]/15" : "border-slate-200"
      }`;
    const {
      totalServiciosFiltrados,
      totalPaginasCompServicios,
      paginaActualCompServicios,
      inicioSliceServicios,
      finSliceServicios,
      serviciosPaginados,
    } = compServPaginacion;

    const barraPaginacionCompServ = (
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3 border-t border-[#F2C6D4] bg-[#FDF7F9] text-xs text-slate-600">
        <p>
          Mostrando {totalServiciosFiltrados === 0 ? 0 : inicioSliceServicios + 1} –{" "}
          {finSliceServicios} de {totalServiciosFiltrados} servicios contratados (NT)
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={paginaActualCompServicios <= 1}
            onClick={() => setPaginaCompServicios((p) => Math.max(1, p - 1))}
            className="px-3 py-1.5 rounded-lg border border-[#1B2A59] text-[#1B2A59] font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            ← Anterior
          </button>
          <span className="font-semibold text-[#1B2A59] px-1">
            Página {paginaActualCompServicios} de {totalPaginasCompServicios}
          </span>
          <button
            type="button"
            disabled={paginaActualCompServicios >= totalPaginasCompServicios}
            onClick={() =>
              setPaginaCompServicios((p) => Math.min(totalPaginasCompServicios, p + 1))
            }
            className="px-3 py-1.5 rounded-lg border border-[#D81B60] bg-[#D81B60] text-white font-semibold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            Siguiente →
          </button>
        </div>
      </div>
    );

    return (
      <>
        <div className="space-y-4">
          <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 overflow-visible relative z-30">
            <div
              data-tour="comp-srv-filtros-bar"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[96px_148px_minmax(200px,1.25fr)_170px_minmax(220px,1.4fr)] gap-3.5 items-end w-full overflow-visible"
            >
              <div className="min-w-0 w-full">
                <label className="block truncate text-xs font-semibold text-slate-600 mb-1">Año</label>
                <input
                  type="number"
                  min={2020}
                  max={2035}
                  value={compSrvAnio}
                  onChange={(e) => {
                    compSrvMesAutoRef.current = false;
                    setCompSrvAnio(Number(e.target.value) || compSrvAnio);
                  }}
                  className="w-full h-[42px] box-border px-3 text-sm border border-slate-200 rounded-xl focus:border-[#D81B60] outline-none"
                />
              </div>
              <div ref={dropdownCompSrvMesRef} className={claseZIndexDropdown(dropdownCompSrvMesOpen, "min-w-0 w-full")}>
                <label className="block truncate text-xs font-semibold text-slate-600 mb-1">Mes de análisis</label>
                <button
                  type="button"
                  onClick={() => {
                    setDropdownCompSrvMesOpen((p) => !p);
                    setDropdownCompSrvEmpresaOpen(false);
                    setDropdownCompSrvEstadoOpen(false);
                  }}
                  className={claseDisparadorCompSrv(dropdownCompSrvMesOpen)}
                >
                  <span className="truncate whitespace-nowrap text-xs font-medium text-slate-800 min-w-0">
                    {COMP_MESES_OPTS.find((m) => m.value === compSrvMesFiltro)?.label || "Mes"}
                  </span>
                  <IconChevronDownCompSrv open={dropdownCompSrvMesOpen} />
                </button>
                <CompSrvAnimatedDropdownPanel open={dropdownCompSrvMesOpen} className="w-64 !max-h-none !py-0">
                  <div className="p-2 border-b border-slate-100">
                    <input
                      type="text"
                      value={busquedaCompSrvMes}
                      onChange={(e) => setBusquedaCompSrvMes(e.target.value)}
                      placeholder="Buscar mes..."
                      className="w-full px-2.5 py-1.5 text-xs border border-[#D81B60] rounded-lg focus:outline-none"
                    />
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 py-1">
                    {opcionesCompSrvMesFiltradas.map((opcion) => (
                      <button
                        key={opcion.value}
                        type="button"
                        onClick={() => {
                          setCompSrvMesFiltro(opcion.value);
                          setDropdownCompSrvMesOpen(false);
                          setBusquedaCompSrvMes("");
                        }}
                        className={`w-full px-3 py-2 text-left text-xs flex justify-between ${
                          compSrvMesFiltro === opcion.value
                            ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        {opcion.label}
                        {compSrvMesFiltro === opcion.value && <span>✓</span>}
                      </button>
                    ))}
                  </div>
                </CompSrvAnimatedDropdownPanel>
              </div>
              <div
                ref={dropdownCompSrvEmpresaRef}
                className={claseZIndexDropdown(dropdownCompSrvEmpresaOpen, "min-w-0 w-full")}
              >
                <label className="block truncate text-xs font-semibold text-slate-600 mb-1">Empresa / Régimen</label>
                <button
                  type="button"
                  onClick={() => {
                    setDropdownCompSrvEmpresaOpen((p) => !p);
                    setDropdownCompSrvMesOpen(false);
                    setDropdownCompSrvEstadoOpen(false);
                  }}
                  className={claseDisparadorCompSrv(dropdownCompSrvEmpresaOpen)}
                >
                  <span className="truncate whitespace-nowrap text-xs font-medium text-slate-800 min-w-0 flex-1 text-left">
                    {OPCIONES_EMPRESA_PGP.find((o) => o.value === compSrvCodEmpresa)?.label ||
                      "Todas (10243 Contributivo + 10244 Subsidiado)"}
                  </span>
                  <IconChevronDownCompSrv open={dropdownCompSrvEmpresaOpen} />
                </button>
                <CompSrvAnimatedDropdownPanel open={dropdownCompSrvEmpresaOpen} className="w-80 max-h-72 overflow-y-auto">
                  {OPCIONES_EMPRESA_PGP.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        compSrvMesAutoRef.current = false;
                        setCompSrvCodEmpresa(opt.value);
                        setDropdownCompSrvEmpresaOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left text-xs ${
                        compSrvCodEmpresa === opt.value ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : "hover:bg-slate-50"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </CompSrvAnimatedDropdownPanel>
              </div>
              <div
                ref={dropdownCompSrvEstadoRef}
                className={claseZIndexDropdown(dropdownCompSrvEstadoOpen, "min-w-0 w-full")}
              >
                <label className="block truncate text-xs font-semibold text-slate-600 mb-1">Estado</label>
                <div className="flex items-center gap-0.5 h-[42px] min-w-0 w-full">
                  <button
                    type="button"
                    onClick={() => {
                      setDropdownCompSrvEstadoOpen((p) => !p);
                      setDropdownCompSrvMesOpen(false);
                      setDropdownCompSrvEmpresaOpen(false);
                    }}
                    className={`flex-1 min-w-0 ${claseDisparadorCompSrv(dropdownCompSrvEstadoOpen)}`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0 flex-1">
                      {compSrvFiltroEstado !== "ALL" && estadoCompSrvSeleccionado && (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${estadoCompSrvSeleccionado.dotClass}`}
                        />
                      )}
                      <span className="truncate text-xs font-medium text-slate-800">
                        {estadoCompSrvSeleccionado?.label || "Estado"}
                      </span>
                    </span>
                    <IconChevronDownCompSrv open={dropdownCompSrvEstadoOpen} />
                  </button>
                  {compSrvFiltroEstado !== "ALL" && (
                    <button
                      type="button"
                      onClick={() => setCompSrvFiltroEstado("ALL")}
                      title="Quitar filtro de estado"
                      className="text-slate-400 hover:text-[#D81B60] text-xs font-bold px-1 cursor-pointer shrink-0"
                    >
                      ✕
                    </button>
                  )}
                </div>
                <CompSrvAnimatedDropdownPanel open={dropdownCompSrvEstadoOpen} className="w-80 !max-h-none !py-0">
                  <div className="py-1">
                    {COMP_SERV_ESTADO_OPTS.map((opt) => {
                      const count = conteosEstadoCompServ[opt.value] ?? 0;
                      const activo = compSrvFiltroEstado === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            setCompSrvFiltroEstado(opt.value);
                            setDropdownCompSrvEstadoOpen(false);
                          }}
                          className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                            activo ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : "hover:bg-slate-50"
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dotClass}`} />
                            <span className="leading-snug">{opt.label}</span>
                          </span>
                          <span className="shrink-0 text-[11px] font-semibold bg-slate-100 px-2 py-0.5 rounded-full">
                            {count.toLocaleString("es-CO")}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </CompSrvAnimatedDropdownPanel>
              </div>
              <div className="min-w-0 w-full">
                <label className="block truncate text-xs font-semibold text-slate-600 mb-1">
                  Buscar CUPS / Servicio
                </label>
                <input
                  type="text"
                  value={compSrvBusqueda}
                  onChange={(e) => setCompSrvBusqueda(e.target.value)}
                  placeholder="Código CUPS, descripción NT o servicio tmpbi1..."
                  className="w-full h-[42px] box-border px-3 text-sm border border-slate-200 rounded-xl focus:border-[#D81B60] outline-none"
                />
              </div>
            </div>
          </section>

          <ContenedorExportable
            exportar={exportCompServGrafica}
            className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 relative z-10"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#1B2A59]">
                  Top 15 Servicios Específicos: Pactado NT vs. Ejecutado Real ({mesLabelSrv})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Comparación por código CUPS entre techo contractual y ejecución real
                </p>
              </div>
              <div data-tour="comp-srv-grafica-toggle">
                {mostrarGraficaCompServ ? (
                  <button
                    type="button"
                    onClick={() => setMostrarGraficaCompServ(false)}
                    className="bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer shrink-0"
                  >
                    <span>Ocultar gráfica</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setMostrarGraficaCompServ(true)}
                    className="animate-pulso-graficas bg-[#FFF0F5] hover:bg-[#FCE7EF] text-[#D81B60] border border-[#D81B60]/45 font-bold text-xs px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer shrink-0"
                  >
                    {indicadorPulseGraficaPgp}
                    <span>Mostrar gráfica</span>
                  </button>
                )}
              </div>
            </div>
            {mostrarGraficaCompServ &&
              (datosGraficaCompServ.length === 0 ? (
                <p className="text-sm text-slate-400 text-center py-10 mt-4">Sin datos para graficar.</p>
              ) : (
                <div className="w-full overflow-x-auto pb-2 mt-4">
                  <div style={{ width: Math.max(960, datosGraficaCompServ.length * 110), height: 360 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={datosGraficaCompServ} margin={{ top: 16, right: 12, left: 8, bottom: 72 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#FCE7EF" />
                        <XAxis dataKey="cups" angle={-28} textAnchor="end" height={72} interval={0} tick={{ fontSize: 9 }} />
                        <YAxis tickFormatter={(v) => `$ ${Math.round(v).toLocaleString("es-CO")}`} width={115} />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload?.length) return null;
                            const d = payload[0].payload;
                            return (
                              <div className="bg-white border border-[#F2C6D4] rounded-xl p-3 text-xs shadow-xl min-w-[240px]">
                                <p className="font-bold text-[#1B2A59] mb-1">{d.nombreCompleto}</p>
                                <p className="text-slate-500 mb-2">{d.descripcionTmp}</p>
                                <p>
                                  Pactado NT:{" "}
                                  <strong className="text-[#1B2A59]">
                                    $ {Math.round(d.pactadoChart || 0).toLocaleString("es-CO")}
                                  </strong>
                                </p>
                                <p>
                                  Ejecutado:{" "}
                                  <strong className="text-[#D81B60]">
                                    $ {Math.round(d.ejecutadoChart || 0).toLocaleString("es-CO")}
                                  </strong>
                                </p>
                              </div>
                            );
                          }}
                        />
                        <Bar dataKey="pactadoChart" name="Pactado NT" fill="#1B2A59" radius={[4, 4, 0, 0]} maxBarSize={32} />
                        <Bar dataKey="ejecutadoChart" name="Ejecutado Real" fill="#D81B60" radius={[4, 4, 0, 0]} maxBarSize={32} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              ))}
          </ContenedorExportable>

          <div data-tour="comp-srv-subvistas" className="flex flex-wrap gap-2 relative z-10">
            <button
              type="button"
              onClick={() => setSubVistaComparativoServicios("DETALLE")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                subVistaComparativoServicios === "DETALLE" ? "bg-[#D81B60] text-white" : "bg-[#FCE7EF] text-[#1B2A59]"
              }`}
            >
              1. Comparativo Detallado por Servicio (CUPS)
            </button>
            <button
              type="button"
              onClick={() => setSubVistaComparativoServicios("MATRIZ")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                subVistaComparativoServicios === "MATRIZ" ? "bg-[#D81B60] text-white" : "bg-[#FCE7EF] text-[#1B2A59]"
              }`}
            >
              2. Matriz Anual por Servicio (Ene - Dic)
            </button>
          </div>

          {subVistaComparativoServicios === "DETALLE" ? (
            <div>
              {ordenEjecutadoServicios !== "default" && (
                <div className="mb-2 inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold bg-[#FFF0F5] border border-[#F2C6D4] text-[#D81B60]">
                  <span>
                    Ordenado por Ejecutado ($):{" "}
                    {ordenEjecutadoServicios === "desc" ? "Mayor a menor" : "Menor a mayor"}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setOrdenEjecutadoServicios("default");
                      setPaginaCompServicios(1);
                    }}
                    className="text-[#D81B60] hover:text-[#B81450] font-bold cursor-pointer"
                    title="Restablecer orden original"
                  >
                    ✕
                  </button>
                </div>
              )}
            <ContenedorExportable
              exportar={exportCompServDetalle}
              className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white relative z-10"
            >
              <table className="w-full text-xs border-collapse min-w-[1300px]">
                <thead className="bg-[#F8E5EC] text-[#1B2A59]">
                  <tr>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">CUPS (NT)</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">
                      Servicio Nota Técnica / tmpbi1
                    </th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">Agrupador</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">Techo Mensual ($)</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-right">
                      <button
                        type="button"
                        onClick={alternarOrdenEjecutadoServicios}
                        className={`w-full text-right font-semibold cursor-pointer hover:text-[#D81B60] ${
                          ordenEjecutadoServicios !== "default" ? "text-[#D81B60]" : ""
                        }`}
                      >
                        Ejecutado ($){" "}
                        {ordenEjecutadoServicios === "desc"
                          ? "↓"
                          : ordenEjecutadoServicios === "asc"
                            ? "↑"
                            : "⇅"}
                      </button>
                    </th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">Diferencia ($)</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">% Ejecución</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">Estado</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {cargandoComparativoServicios ? (
                    <tr>
                      <td colSpan={9} className="text-center py-8 text-slate-500">
                        Cargando comparativo por servicios…
                      </td>
                    </tr>
                  ) : serviciosComparativoFiltrados.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="text-center py-8 text-slate-400">
                        Sin CUPS para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    serviciosPaginados.map((item) => {
                      const { pactado, ejecutado, celda } = calcCompSrvValoresItem(item);
                      const diff = ejecutado - pactado;
                      const pct = pactado > 0 ? (ejecutado / pactado) * 100 : ejecutado > 0 ? 100 : 0;
                      const estado =
                        celda?.estado ||
                        (ejecutado <= 0 ? "SIN_CONSUMO" : pct > 100 ? "CRITICA" : pct >= 85 ? "PREVENTIVA" : "OK");
                      return (
                        <tr key={item.codigo_cups} className="hover:bg-[#FDF7F9]">
                          <td className="border border-[#F2C6D4] px-2 py-1.5">
                            <span className="font-mono text-[11px] font-bold text-[#1B2A59] bg-[#EEF2FF] px-1.5 py-0.5 rounded">
                              {item.codigo_cups}
                            </span>
                          </td>
                          <td className="border border-[#F2C6D4] px-2 py-1.5">
                            <p className="font-semibold text-slate-800">{item.descripcion_nt}</p>
                            <p className="text-[10px] text-slate-500 mt-0.5">{item.servicio_tmpbi1}</p>
                          </td>
                          <td className="border border-[#F2C6D4] px-2 py-1.5">{item.agrupador_nt}</td>
                          <td className="border border-[#F2C6D4] px-2 py-1.5 text-right font-mono whitespace-nowrap">
                            {formatCOP(pactado)}
                          </td>
                          <td className="border border-[#F2C6D4] px-2 py-1.5 text-right font-mono text-[#D81B60] whitespace-nowrap">
                            {formatCOP(ejecutado)}
                          </td>
                          <td
                            className={`border border-[#F2C6D4] px-2 py-1.5 text-right font-mono font-semibold whitespace-nowrap ${
                              diff > 0 ? "text-[#D81B60]" : diff < 0 ? "text-emerald-600" : "text-slate-600"
                            }`}
                          >
                            $ {Math.round(Math.abs(diff)).toLocaleString("es-CO")}
                          </td>
                          <td className="border border-[#F2C6D4] px-2 py-1.5">
                            <div className="flex items-center gap-2">
                              <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                                <div
                                  className={`h-full ${pct > 100 ? "bg-rose-500" : pct >= 85 ? "bg-amber-400" : "bg-emerald-500"}`}
                                  style={{ width: `${Math.min(pct, 100)}%` }}
                                />
                              </div>
                              <span className="font-mono w-12 text-right">{pct.toFixed(0)}%</span>
                            </div>
                          </td>
                          <td className="border border-[#F2C6D4] px-2 py-1.5">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                estado === "CRITICA"
                                  ? "bg-rose-100 text-rose-800"
                                  : estado === "PREVENTIVA"
                                    ? "bg-amber-100 text-amber-800"
                                    : estado === "SIN_CONSUMO"
                                      ? "bg-slate-100 text-slate-600"
                                      : "bg-emerald-50 text-emerald-800"
                              }`}
                            >
                              {estado === "SIN_CONSUMO" ? "SIN CONSUMO" : estado}
                            </span>
                          </td>
                          <td className="border border-[#F2C6D4] px-2 py-1.5">
                            <button
                              type="button"
                              onClick={() => auditarCupsDesdeComparativoServicios(item)}
                              className="text-[#D81B60] font-bold hover:underline"
                            >
                              Auditar ↗
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              {barraPaginacionCompServ}
            </ContenedorExportable>
            </div>
          ) : (
            <ContenedorExportable
              exportar={exportCompServMatriz}
              className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white relative z-10"
            >
              <table className="w-full text-[10px] border-collapse min-w-[1500px]">
                <thead className="bg-[#F8E5EC] text-[#1B2A59] sticky top-0">
                  <tr>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left sticky left-0 bg-[#F8E5EC] z-10">
                      CUPS
                    </th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left sticky left-24 bg-[#F8E5EC] z-10">
                      Servicio
                    </th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-right">Techo mensual NT</th>
                    {MESES_GRAFICA.map((m) => (
                      <th key={m.key} className="border border-[#F2C6D4] px-1 py-2 text-center">
                        {m.corto}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {serviciosPaginados.map((item) => (
                    <tr key={`mat-${item.codigo_cups}`}>
                      <td className="border border-[#F2C6D4] px-2 py-1 font-mono font-bold sticky left-0 bg-white z-[1]">
                        {item.codigo_cups}
                      </td>
                      <td className="border border-[#F2C6D4] px-2 py-1 sticky left-24 bg-white z-[1] max-w-[220px] truncate">
                        {item.descripcion_nt}
                      </td>
                      <td className="border border-[#F2C6D4] px-2 py-1 text-right font-mono whitespace-nowrap">
                        {formatCOP(item.techo_mensual_nt)}
                      </td>
                      {Array.from({ length: 12 }, (_, i) => {
                        const mk = String(i + 1).padStart(2, "0");
                        const cell = item.meses?.[mk];
                        const real = cell?.ejecutado || 0;
                        const pct = cell?.porcentaje ?? 0;
                        const estado = cell?.estado;
                        if (real <= 0) {
                          return (
                            <td key={mk} className="border border-slate-200 px-1 py-1 text-center text-slate-300">
                              —
                            </td>
                          );
                        }
                        let cls = "bg-emerald-50/60 text-slate-700";
                        if (estado === "CRITICA") cls = "bg-rose-100 text-rose-800 font-bold";
                        else if (estado === "PREVENTIVA") cls = "bg-amber-50 text-amber-800";
                        return (
                          <td
                            key={mk}
                            className={`border border-slate-200 px-1 py-1 text-right font-mono ${cls}`}
                            title={`${pct.toFixed(1)}% del techo`}
                          >
                            {Math.round(real).toLocaleString("es-CO")}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {barraPaginacionCompServ}
            </ContenedorExportable>
          )}
        </div>
      </>
    );
  };

  const renderVistaComparativoPgp = () => {
    if (comparativoPgp?.configurado === false) {
      return (
        <div className="bg-white border border-[#F2C6D4] rounded-xl p-8 text-center text-sm text-slate-600">
          Comparativo PGP disponible cuando el contrato tenga consulta tmpbi1 configurada (p. ej. Sanitas).
        </div>
      );
    }

    const mesLabelAlcance =
      compMesFiltro === "ALL"
        ? "Año completo"
        : COMP_MESES_OPTS.find((m) => m.value === compMesFiltro)?.label || compMesFiltro;
    const nombreMesComparativo =
      compMesFiltro === "ALL" ? "Anual" : COMP_MESES_OPTS.find((m) => m.value === compMesFiltro)?.label;
    const excedenteKpi = kpisComparativo.ejecutado > kpisComparativo.techo;
    const montoDesviacionAbs = Math.round(Math.abs(kpisComparativo.desviacion));

    return (
      <>
      <div className="space-y-4">
        <section className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 space-y-4 overflow-visible relative z-30">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
            <div data-tour="comp-kpis-toggle">
              {mostrarKpisComparativo ? (
                <button
                  type="button"
                  onClick={() => setMostrarKpisComparativo(false)}
                  className="bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer"
                  title="Ocultar tarjetas resumen"
                >
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="w-4 h-4 text-slate-500"
                  >
                    <path
                      fillRule="evenodd"
                      d="M14.77 12.79a.75.75 0 01-1.06-.02L10 8.832 6.29 12.77a.75.75 0 11-1.08-1.04l4.25-4.5a.75.75 0 011.08 0l4.25 4.5a.75.75 0 01-.02 1.06z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <span>Ocultar tarjetas</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setMostrarKpisComparativo(true)}
                  className="animate-pulso-graficas bg-[#FFF0F5] hover:bg-[#FCE7EF] text-[#D81B60] border border-[#D81B60]/45 font-bold text-xs px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer"
                >
                  {indicadorPulseGraficaPgp}
                  <span>Mostrar tarjetas</span>
                </button>
              )}
            </div>
            <div className="flex items-center gap-2.5 flex-wrap justify-end">
              <button
                type="button"
                data-tour="comp-alertas-btn"
                onClick={() => setDrawerAlertasOpen(true)}
                className="bg-[#FFF5F8] hover:bg-[#FCE7EF] text-[#D81B60] border border-[#F2C6D4] font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-4 h-4 shrink-0"
                >
                  <path
                    fillRule="evenodd"
                    d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z"
                    clipRule="evenodd"
                  />
                </svg>
                <span>Ver Alertas PGP</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[11px] font-bold ${
                    alertasVisiblesCount > 0 ? "bg-[#D81B60] text-white" : "bg-slate-300 text-slate-700"
                  }`}
                >
                  {alertasVisiblesCount}
                </span>
              </button>
              <button
                type="button"
                data-tour="comp-actualizar-btn"
                onClick={() => {
                  limpiarCachePgpCliente();
                  cargarComparativoPgp(undefined, undefined, undefined, true);
                }}
                disabled={cargandoComparativo}
                className="bg-white hover:bg-[#1B2A59] text-[#1B2A59] hover:text-white border border-[#1B2A59]/25 font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer disabled:opacity-60"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  className="w-4 h-4 shrink-0"
                  aria-hidden="true"
                >
                  <path d="M21 12a9 9 0 11-2.64-6.36M21 3v6h-6" />
                </svg>
                <span>{cargandoComparativo ? "Actualizando..." : "Actualizar"}</span>
              </button>
            </div>
          </div>

          <div
            data-tour="comp-filtros-bar"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5 items-end w-full min-w-0 overflow-visible"
          >
            <div className="lg:col-span-2 min-w-0 w-full">
              <label className="block truncate text-xs font-semibold text-slate-600 mb-1">Año</label>
              <input
                type="number"
                min={2020}
                max={2035}
                value={compAnio}
                onChange={(e) => setCompAnio(Number(e.target.value) || compAnio)}
                className="w-full h-[42px] box-border px-3 text-sm border border-slate-200 rounded-xl focus:border-[#D81B60] outline-none"
              />
            </div>
            <div ref={dropdownCompMesRef} className={claseZIndexDropdown(dropdownCompMesOpen, "lg:col-span-2 min-w-0")}>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mes de análisis</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownCompMesOpen((prev) => !prev);
                  setDropdownCompEmpresaOpen(false);
                  setDropdownCompEstadoOpen(false);
                  setDropdownCompAgrupadorOpen(false);
                  setBusquedaCompMes("");
                }}
                className={`w-full h-[42px] box-border px-3 text-sm bg-white border rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownCompMesOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : compMesFiltro !== "ALL"
                      ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                      : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <span className="truncate whitespace-nowrap font-medium text-slate-800 min-w-0">
                  {COMP_MESES_OPTS.find((m) => m.value === compMesFiltro)?.label || "Mes"}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={`w-4 h-4 shrink-0 text-slate-500 transition-transform ${
                    dropdownCompMesOpen ? "rotate-180 text-[#D81B60]" : ""
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {dropdownCompMesOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-64 bg-white border border-slate-200 rounded-xl shadow-xl z-[999] max-h-64 overflow-y-auto">
                  <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                    <input
                      type="text"
                      value={busquedaCompMes}
                      onChange={(e) => setBusquedaCompMes(e.target.value)}
                      placeholder="Buscar mes..."
                      autoFocus
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#D81B60] rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none"
                    />
                  </div>
                  <div className="max-h-64 overflow-y-auto custom-scrollbar py-1 divide-y divide-slate-100">
                    {opcionesCompMesFiltradas.length === 0 ? (
                      <div className="px-3.5 py-3 text-xs text-slate-400 text-center">No se encontraron meses</div>
                    ) : (
                      opcionesCompMesFiltradas.map((opcion) => {
                        const activo = String(compMesFiltro) === String(opcion.value);
                        return (
                          <button
                            key={opcion.value}
                            type="button"
                            onClick={() => {
                              setCompMesFiltro(opcion.value);
                              setDropdownCompMesOpen(false);
                              setBusquedaCompMes("");
                            }}
                            className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                              activo
                                ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                                : "text-slate-700 hover:bg-slate-50 font-medium"
                            }`}
                          >
                            <span className="leading-snug">{opcion.label}</span>
                            {activo && <span className="shrink-0">✓</span>}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div
              ref={dropdownCompEmpresaRef}
              className={claseZIndexDropdown(dropdownCompEmpresaOpen, "lg:col-span-3 min-w-0")}
            >
              <label className="block text-xs font-semibold text-slate-600 mb-1">Empresa / Régimen</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownCompEmpresaOpen((prev) => !prev);
                  setDropdownCompMesOpen(false);
                  setDropdownCompEstadoOpen(false);
                  setDropdownCompAgrupadorOpen(false);
                }}
                className={`w-full h-[42px] box-border px-3 text-sm bg-white border rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownCompEmpresaOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : compCodEmpresa !== "ALL"
                      ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                      : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <span className="font-medium text-slate-800 truncate whitespace-nowrap min-w-0 flex-1 text-left">
                  {OPCIONES_EMPRESA_PGP.find((opt) => opt.value === compCodEmpresa)?.label ||
                    "Todas (10243 Contributivo + 10244 Subsidiado)"}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={`w-4 h-4 shrink-0 text-slate-500 transition-transform ${
                    dropdownCompEmpresaOpen ? "rotate-180 text-[#D81B60]" : ""
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {dropdownCompEmpresaOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-80 bg-white border border-slate-200 rounded-xl shadow-xl z-[999] max-h-64 overflow-y-auto">
                  <div className="max-h-64 overflow-y-auto custom-scrollbar py-1 divide-y divide-slate-100">
                    {OPCIONES_EMPRESA_PGP.map((opt) => {
                      const activo = compCodEmpresa === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            setCompCodEmpresa(opt.value);
                            setDropdownCompEmpresaOpen(false);
                          }}
                          className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                            activo
                              ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                              : "text-slate-700 hover:bg-slate-50 font-medium"
                          }`}
                        >
                          <span className="leading-snug">{opt.label}</span>
                          {activo && <span className="shrink-0">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div
              ref={dropdownCompEstadoRef}
              className={claseZIndexDropdown(dropdownCompEstadoOpen, "lg:col-span-2 min-w-0")}
            >
              <label className="block text-xs font-semibold text-slate-600 mb-1">Estado</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownCompEstadoOpen((prev) => !prev);
                  setDropdownCompMesOpen(false);
                  setDropdownCompEmpresaOpen(false);
                  setDropdownCompAgrupadorOpen(false);
                }}
                className={`w-full h-[42px] box-border px-3 text-sm bg-white border rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownCompEstadoOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : compFiltroEstado !== "TODOS"
                      ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                      : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <span className="truncate whitespace-nowrap font-medium text-slate-800 min-w-0">
                  {OPCIONES_COMP_ESTADO.find((opt) => opt.value === compFiltroEstado)?.label || "Estado"}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={`w-4 h-4 shrink-0 text-slate-500 transition-transform ${
                    dropdownCompEstadoOpen ? "rotate-180 text-[#D81B60]" : ""
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {dropdownCompEstadoOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-64 bg-white border border-slate-200 rounded-xl shadow-xl z-[999] max-h-64 overflow-y-auto">
                  <div className="max-h-64 overflow-y-auto custom-scrollbar py-1 divide-y divide-slate-100">
                    {OPCIONES_COMP_ESTADO.map((opt) => {
                      const activo = compFiltroEstado === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            setCompFiltroEstado(opt.value);
                            setDropdownCompEstadoOpen(false);
                          }}
                          className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                            activo
                              ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                              : "text-slate-700 hover:bg-slate-50 font-medium"
                          }`}
                        >
                          <span className="leading-snug">{opt.label}</span>
                          {activo && <span className="shrink-0">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            <div
              ref={dropdownCompAgrupadorRef}
              data-tour="comp-filtro-agrupador"
              className={claseZIndexDropdown(dropdownCompAgrupadorOpen, "lg:col-span-3 min-w-0")}
            >
              <label className="block text-xs font-semibold text-slate-600 mb-1">Agrupador</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownCompAgrupadorOpen((prev) => !prev);
                  setDropdownCompMesOpen(false);
                  setDropdownCompEmpresaOpen(false);
                  setDropdownCompEstadoOpen(false);
                  if (!dropdownCompAgrupadorOpen) setBusquedaCompAgrupador("");
                }}
                className={`w-full h-[42px] box-border px-3 text-sm bg-white border rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownCompAgrupadorOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : compBusqueda.trim()
                      ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                      : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <span className="truncate whitespace-nowrap text-xs font-medium text-slate-800 min-w-0">
                  {!compBusqueda.trim()
                    ? `Todos (${listaAgrupadoresComparativo.length})`
                    : compBusqueda.trim()}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                  className={`w-4 h-4 shrink-0 transition-transform duration-200 ease-out ${
                    dropdownCompAgrupadorOpen ? "rotate-180 text-[#D81B60]" : "text-slate-400"
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {dropdownCompAgrupadorOpen && (
                <div className="absolute right-0 top-full min-w-[320px] sm:w-[390px] max-w-[90vw] z-[999] mt-1.5 bg-white rounded-2xl border border-slate-200 shadow-xl max-h-64 overflow-y-auto">
                  <div className="p-2.5 border-b border-slate-100 bg-white">
                    <input
                      type="text"
                      autoFocus
                      value={busquedaCompAgrupador}
                      onChange={(e) => setBusquedaCompAgrupador(e.target.value)}
                      placeholder="Buscar agrupador..."
                      className="w-full border border-[#D81B60]/60 focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 rounded-xl px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 outline-none"
                    />
                  </div>
                  <div className="max-h-64 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setCompBusqueda("");
                        setDropdownCompAgrupadorOpen(false);
                        setBusquedaCompAgrupador("");
                      }}
                      className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                        !compBusqueda.trim()
                          ? "bg-[#FCE7EF]/60 text-[#D81B60] font-semibold"
                          : "text-slate-700 hover:bg-slate-50 font-medium"
                      }`}
                    >
                      <span>Todos ({listaAgrupadoresComparativo.length})</span>
                      {!compBusqueda.trim() && <span className="shrink-0 text-[#D81B60]">✓</span>}
                    </button>
                    {agrupadoresComparativoFiltrados.length === 0 ? (
                      <div className="px-3.5 py-3 text-xs text-slate-400 text-center">
                        No se encontraron agrupadores
                      </div>
                    ) : (
                      agrupadoresComparativoFiltrados.map((nombre) => {
                        const activo = compBusqueda.trim() === nombre;
                        return (
                          <button
                            key={nombre}
                            type="button"
                            onClick={() => {
                              setCompBusqueda(nombre);
                              setDropdownCompAgrupadorOpen(false);
                              setBusquedaCompAgrupador("");
                            }}
                            className={`w-full px-3.5 py-2.5 text-left text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition ${
                              activo
                                ? "bg-[#FCE7EF]/60 text-[#D81B60] font-semibold"
                                : "text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span className="leading-snug min-w-0">{nombre}</span>
                            {activo && <span className="shrink-0 text-[#D81B60]">✓</span>}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {mostrarKpisComparativo && (
            <div className="pt-2 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-3.5">
              <div className="rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/80 p-4">
                <p className="text-[11px] font-bold uppercase text-[#1B2A59]">Techo Nota Técnica</p>
                <p className="text-lg font-extrabold text-[#1B2A59] mt-1">{formatCOP(kpisComparativo.techo)}</p>
              </div>
              <div className="rounded-xl border border-[#F2C6D4] bg-[#FFF7FA] p-4">
                <p className="text-[11px] font-bold uppercase text-[#D81B60]">Ejecutado Real</p>
                <p className="text-lg font-extrabold text-[#D81B60] mt-1">{formatCOP(kpisComparativo.ejecutado)}</p>
              </div>
              <div
                className={`rounded-xl border p-4 ${
                  excedenteKpi
                    ? "text-[#D81B60] bg-[#FFF5F8] border-[#F2C6D4]"
                    : "text-emerald-700 bg-emerald-50/70 border-emerald-200"
                }`}
              >
                <p className="text-[11px] font-bold uppercase opacity-90">Desviación Neta ($)</p>
                <p className={`text-lg font-extrabold mt-1 ${excedenteKpi ? "text-[#D81B60]" : "text-emerald-700"}`}>
                  $ {montoDesviacionAbs.toLocaleString("es-CO")}
                </p>
                <p className="text-[11px] font-semibold mt-1 opacity-90">
                  {excedenteKpi ? "Excedente sobre el techo pactado" : "Saldo disponible bajo el techo"}
                </p>
              </div>
            </div>
          )}
        </section>

        <ContenedorExportable
          exportar={exportComparativoGrafica}
          className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 relative z-10"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 mb-1">
            <div>
              <h3 className="text-sm font-bold text-[#1B2A59]">
                Pactado Nota Técnica vs. Ejecutado Real ({nombreMesComparativo})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Comparación directa por agrupador entre presupuesto contractual y facturación registrada
              </p>
            </div>

            <div data-tour="comp-grafica-toggle">
              {mostrarGraficaComparativo ? (
                <button
                  type="button"
                  onClick={() => setMostrarGraficaComparativo(false)}
                  title="Ocultar gráfica comparativa"
                  className="bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200 font-semibold text-xs px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer shrink-0"
                >
                  <span>Ocultar gráfica</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setMostrarGraficaComparativo(true)}
                  title="Mostrar gráfica comparativa"
                  className="animate-pulso-graficas bg-[#FFF0F5] hover:bg-[#FCE7EF] text-[#D81B60] border border-[#D81B60]/45 font-bold text-xs px-3.5 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer shrink-0"
                >
                  {indicadorPulseGraficaPgp}
                  <span>Mostrar gráfica</span>
                </button>
              )}
            </div>
          </div>
          {mostrarGraficaComparativo &&
            (datosGraficaComparativo.length === 0 ? (
              <p className="text-sm text-slate-400 text-center py-12">Sin datos para graficar.</p>
            ) : (
              <div className="w-full overflow-x-auto custom-scrollbar pb-2">
                <div style={{ width: Math.max(960, datosGraficaComparativo.length * 95), height: 360 }}>
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={datosGraficaComparativo} margin={{ top: 16, right: 12, left: 8, bottom: 72 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#FCE7EF" />
                      <XAxis
                        dataKey="agrupappal"
                        angle={-30}
                        textAnchor="end"
                        height={72}
                        interval={0}
                        tick={{ fontSize: 10, fill: "#334155" }}
                      />
                      <YAxis
                        tickFormatter={(v) =>
                          v >= 1_000_000 ? `$${(v / 1_000_000).toFixed(1)}M` : `$${Math.round(v / 1000)}K`
                        }
                      />
                      <Tooltip content={<CustomTooltipComparativoBarras />} />
                      <Bar dataKey="pactadoChart" name="Pactado NT" fill="#1B2A59" radius={[4, 4, 0, 0]} maxBarSize={36} />
                      <Bar
                        dataKey="ejecutadoChart"
                        name="Ejecutado Real"
                        fill="#D81B60"
                        radius={[4, 4, 0, 0]}
                        maxBarSize={36}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ))}
        </ContenedorExportable>

        <div data-tour="comp-subvistas" className="flex flex-wrap gap-2 relative z-10">
          <button
            type="button"
            onClick={() => setSubVistaComparativo("DETALLE")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              subVistaComparativo === "DETALLE"
                ? "bg-[#D81B60] text-white"
                : "bg-[#FCE7EF] text-[#1B2A59]"
            }`}
          >
            1. Comparativo Detallado del Mes
          </button>
          <button
            type="button"
            onClick={() => setSubVistaComparativo("MATRIZ")}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
              subVistaComparativo === "MATRIZ"
                ? "bg-[#D81B60] text-white"
                : "bg-[#FCE7EF] text-[#1B2A59]"
            }`}
          >
            2. Matriz Anual (Ene - Dic)
          </button>
        </div>

        {subVistaComparativo === "DETALLE" ? (
          <ContenedorExportable
            exportar={exportComparativoDetalle}
            className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white relative z-10"
          >
            <table className="w-full text-xs border-collapse min-w-[1100px]">
              <thead className="bg-[#F8E5EC] text-[#1B2A59]">
                <tr>
                  {[
                    "Agrupador (NT)",
                    "Agrupador Principal (tmpbi1)",
                    "Techo mensual ($)",
                    "Ejecutado ($)",
                    "Diferencia ($)",
                    "% Ejecución",
                    "Estado",
                    "Acción",
                  ].map((h) => (
                    <th key={h} className="border border-[#F2C6D4] px-2 py-2 text-left">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {itemsComparativoVisibles.map((item) => {
                  const { pactado, ejecutado, celda } = calcCompValoresItem(item);
                  const diff = ejecutado - pactado;
                  const pct = pactado > 0 ? (ejecutado / pactado) * 100 : ejecutado > 0 ? 100 : 0;
                  const estado = celda?.estado || (pct > 100 ? "CRITICA" : pct >= 85 ? "PREVENTIVA" : "OK");
                  return (
                    <tr key={item.clave} className="hover:bg-[#FDF7F9]">
                      <td className="border border-[#F2C6D4] px-2 py-1.5 font-semibold">{item.agrupador_nt}</td>
                      <td className="border border-[#F2C6D4] px-2 py-1.5">{item.agrupappal_bd}</td>
                      <td className="border border-[#F2C6D4] px-2 py-1.5 text-right font-mono">{formatCOP(pactado)}</td>
                      <td className="border border-[#F2C6D4] px-2 py-1.5 text-right font-mono text-[#D81B60]">
                        {formatCOP(ejecutado)}
                      </td>
                      <td
                        className={`border border-[#F2C6D4] px-2 py-1.5 text-right font-mono ${
                          diff > 0
                            ? "text-[#D81B60] font-semibold"
                            : diff < 0
                              ? "text-emerald-600 font-semibold"
                              : "text-slate-600 font-medium"
                        }`}
                      >
                        $ {Math.round(Math.abs(diff)).toLocaleString("es-CO")}
                      </td>
                      <td className="border border-[#F2C6D4] px-2 py-1.5">
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full ${pct > 100 ? "bg-rose-500" : pct >= 85 ? "bg-amber-400" : "bg-emerald-500"}`}
                              style={{ width: `${Math.min(pct, 100)}%` }}
                            />
                          </div>
                          <span className="font-mono w-12 text-right">{pct.toFixed(0)}%</span>
                        </div>
                      </td>
                      <td className="border border-[#F2C6D4] px-2 py-1.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            estado === "CRITICA" || estado === "SIN_TECHO"
                              ? "bg-rose-100 text-rose-800"
                              : estado === "PREVENTIVA"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-50 text-emerald-800"
                          }`}
                        >
                          {estado === "SIN_TECHO" ? "SIN TECHO" : estado}
                        </span>
                      </td>
                      <td className="border border-[#F2C6D4] px-2 py-1.5">
                        {compMesFiltro !== "ALL" && ejecutado > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              auditarPacientesDesdeComparativo({
                                anio: compAnio,
                                mes: compMesFiltro,
                                agrupappal_bd: item.agrupappal_bd,
                              })
                            }
                            className="text-[#D81B60] font-bold hover:underline"
                          >
                            Auditar ↗
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ContenedorExportable>
        ) : (
          <ContenedorExportable
            exportar={exportComparativoMatriz}
            className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white relative z-10"
          >
            <table className="w-full text-[10px] border-collapse min-w-[1400px]">
              <thead className="bg-[#F8E5EC] text-[#1B2A59] sticky top-0">
                <tr>
                  <th className="border border-[#F2C6D4] px-2 py-2 text-left sticky left-0 bg-[#F8E5EC] z-10">
                    Agrupador
                  </th>
                  <th className="border border-[#F2C6D4] px-2 py-2 text-right">Techo mensual NT</th>
                  {MESES_GRAFICA.map((m) => (
                    <th key={m.key} className="border border-[#F2C6D4] px-1 py-2 text-center">
                      {m.corto}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {itemsComparativoVisibles.map((item) => (
                  <tr key={item.clave}>
                    <td className="border border-[#F2C6D4] px-2 py-1 font-semibold sticky left-0 bg-white z-[1]">
                      {item.agrupador_nt}
                    </td>
                    <td className="border border-[#F2C6D4] px-2 py-1 text-right font-mono">
                      {formatCOP(item.costo_mensual_pactado)}
                    </td>
                    {Array.from({ length: 12 }, (_, i) => {
                      const mk = String(i + 1).padStart(2, "0");
                      const cell = item.meses?.[mk];
                      const real = cell?.real || 0;
                      const pct = cell?.porcentaje ?? 0;
                      const estado = cell?.estado;
                      if (real <= 0) {
                        return (
                          <td key={mk} className="border border-slate-200 px-1 py-1 text-center text-slate-300">
                            —
                          </td>
                        );
                      }
                      let cls = "bg-emerald-50/60 text-slate-700";
                      if (estado === "CRITICA" || estado === "SIN_TECHO") cls = "bg-rose-100 text-rose-800 font-bold";
                      else if (estado === "PREVENTIVA") cls = "bg-amber-50 text-amber-800";
                      return (
                        <td
                          key={mk}
                          className={`border border-slate-200 px-1 py-1 text-right font-mono ${cls}`}
                          title={`${pct.toFixed(1)}% del techo`}
                        >
                          {Math.round(real).toLocaleString("es-CO")}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </ContenedorExportable>
        )}
      </div>

      {drawerAlertasOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex justify-end"
          role="presentation"
          onClick={() => setDrawerAlertasOpen(false)}
        >
          <ContenedorExportable
            exportar={exportAlertasPgp}
            className="w-full max-w-2xl h-full relative"
          >
          <aside
            className="w-full max-w-2xl bg-white h-full shadow-2xl border-l border-[#F2C6D4] flex flex-col"
            role="dialog"
            aria-modal="true"
            aria-labelledby="drawer-alertas-pgp-titulo"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="bg-[#1B2A59] text-white px-6 py-4 flex items-start justify-between gap-4 shrink-0">
              <div>
                <h2 id="drawer-alertas-pgp-titulo" className="text-base font-extrabold">
                  Centro de Alertas Presupuestales PGP
                </h2>
                <p className="text-xs text-white/80 mt-1">
                  {nota?.contratante || "Contrato activo"} · {compAnio}
                  {compMesFiltro === "ALL" ? " · Año completo" : ` · ${mesLabelAlcance}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDrawerAlertasOpen(false)}
                className="w-9 h-9 rounded-lg hover:bg-white/10 text-white font-bold text-lg leading-none cursor-pointer"
                aria-label="Cerrar panel de alertas"
              >
                ✕
              </button>
            </header>

            <div className="px-5 py-4 border-b border-[#F2C6D4] bg-white space-y-3 shrink-0">
              {compMesFiltro !== "ALL" && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setDrawerAlertasAlcance("MES")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      drawerAlertasAlcance === "MES"
                        ? "bg-[#D81B60] text-white"
                        : "bg-[#FCE7EF] text-[#1B2A59]"
                    }`}
                  >
                    Mes seleccionado ({alertasPgpMes.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerAlertasAlcance("ANUAL")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      drawerAlertasAlcance === "ANUAL"
                        ? "bg-[#D81B60] text-white"
                        : "bg-[#FCE7EF] text-[#1B2A59]"
                    }`}
                  >
                    Todo el año ({alertasPgpAll.length})
                  </button>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {[
                  { id: "TODAS", label: "Todas" },
                  { id: "SOBRECOSTO", label: "Sobrecosto (>100%)" },
                  { id: "SIN_TECHO", label: "Sin techo NT" },
                  { id: "PREVENTIVA", label: "Preventivas (85%–100%)" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDrawerAlertasSeveridad(opt.id)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold border cursor-pointer ${
                      drawerAlertasSeveridad === opt.id
                        ? "bg-[#1B2A59] text-white border-[#1B2A59]"
                        : "bg-white text-[#1B2A59] border-slate-300 hover:border-[#D81B60]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={drawerAlertasBusqueda}
                onChange={(e) => setDrawerAlertasBusqueda(e.target.value)}
                placeholder="Buscar agrupador con alerta..."
                className="w-full text-xs px-3 py-2 border border-[#F2C6D4] rounded-lg focus:ring-2 focus:ring-[#D81B60]/20 focus:border-[#D81B60] outline-none"
              />
            </div>

            <div className="flex-1 overflow-y-auto custom-scrollbar p-5 space-y-3 bg-slate-50/70 min-h-0">
              {alertasDrawerLista.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-12">Sin alertas para los filtros seleccionados.</p>
              ) : (
                alertasDrawerLista.map((a) => {
                  const pct = Number(a.porcentaje) || 0;
                  const badge =
                    a.severidad === "CRITICA"
                      ? "SOBRECOSTO"
                      : a.severidad === "SIN_CONTRATO"
                        ? "SIN TECHO NT"
                        : "PREVENTIVA";
                  const badgeCls =
                    a.severidad === "CRITICA"
                      ? "bg-rose-600 text-white"
                      : a.severidad === "SIN_CONTRATO"
                        ? "bg-slate-700 text-white"
                        : "bg-amber-500 text-white";
                  const barCls =
                    pct > 100 ? "bg-rose-500" : pct >= 85 ? "bg-amber-400" : "bg-emerald-500";
                  return (
                    <article
                      key={a.id}
                      className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm space-y-3"
                    >
                      <div className="flex flex-wrap items-center gap-2 justify-between">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded ${badgeCls}`}>
                            {badge}
                          </span>
                          <span className="text-[11px] font-semibold text-slate-600">{a.nombre_mes || a.mes}</span>
                        </div>
                        <span className="text-xs font-extrabold text-[#1B2A59] font-mono">
                          {pct.toLocaleString("es-CO", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                        </span>
                      </div>
                      <h3 className="text-sm font-extrabold text-[#1B2A59] leading-snug">
                        {a.agrupador || "Sin agrupador"}
                      </h3>
                      <div className="grid grid-cols-3 gap-2 text-[11px]">
                        <div className="rounded-lg bg-slate-50 border border-slate-200 px-2 py-2">
                          <p className="text-slate-500 font-semibold mb-0.5">Techo Pactado</p>
                          <p className="font-mono font-bold text-[#1B2A59]">
                            $ {Math.round(a.pactado || 0).toLocaleString("es-CO")}
                          </p>
                        </div>
                        <div className="rounded-lg bg-[#FFF7FA] border border-[#F2C6D4] px-2 py-2">
                          <p className="text-slate-500 font-semibold mb-0.5">Ejecutado Real</p>
                          <p className="font-mono font-bold text-[#D81B60]">
                            $ {Math.round(a.real || 0).toLocaleString("es-CO")}
                          </p>
                        </div>
                        <div className="rounded-lg bg-[#FFF5F8] border border-[#F2C6D4] px-2 py-2">
                          <p className="text-slate-500 font-semibold mb-0.5">Excedente</p>
                          <p className="font-mono font-extrabold text-[#D81B60]">
                            $ {Math.round(Math.abs(a.diferencia || 0)).toLocaleString("es-CO")}
                          </p>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden relative">
                          <div
                            className={`h-full ${barCls}`}
                            style={{ width: `${Math.min(pct, 100)}%` }}
                          />
                          <div
                            className="absolute top-0 bottom-0 w-px bg-[#1B2A59]/40"
                            style={{ left: "100%" }}
                            title="Umbral 100%"
                          />
                        </div>
                        <p className="text-[10px] text-slate-500">Umbral de referencia: 100% del techo mensual</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => auditarPacientesDesdeComparativo(a)}
                        className="text-xs font-bold text-[#D81B60] hover:underline cursor-pointer"
                      >
                        Auditar pacientes de este mes ↗
                      </button>
                    </article>
                  );
                })
              )}
            </div>

            <footer className="shrink-0 border-t border-[#F2C6D4] px-5 py-4 bg-white flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-600">
                Mostrando{" "}
                <span className="font-bold text-[#1B2A59]">{alertasDrawerLista.length}</span> alerta
                {alertasDrawerLista.length === 1 ? "" : "s"}
              </p>
              <button
                type="button"
                onClick={() => setDrawerAlertasOpen(false)}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-[#1B2A59] text-white hover:bg-[#243465] cursor-pointer"
              >
                Cerrar
              </button>
            </footer>
          </aside>
          </ContenedorExportable>
        </div>
      )}
    </>
    );
  };

  const indicadorPulseGraficaPgp = (
    <span className="relative flex h-2.5 w-2.5">
      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#D81B60] opacity-75" />
      <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-[#D81B60]" />
    </span>
  );

  const claseBotonToggleGraficaPgp = (abierto) =>
    abierto
      ? "inline-flex items-center gap-2 bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 font-semibold px-3 py-1.5 rounded-xl transition cursor-pointer shrink-0 text-xs"
      : "animate-pulso-graficas inline-flex items-center gap-2 bg-[#FFF0F5] hover:bg-[#FCE7EF] text-[#D81B60] border border-[#D81B60]/50 font-bold px-3.5 py-1.5 rounded-xl transition cursor-pointer shrink-0 text-xs";

  const renderVistaPacientesPgp = () => {
    if (!nota) {
      return (
        <div className="bg-white border border-[#F2C6D4] rounded-xl p-8 text-center text-sm text-slate-500">
          Seleccione una Nota Técnica para consultar datos PGP.
        </div>
      );
    }
    if (!pgpConfigurado) {
      return (
        <div className="bg-white border border-[#F2C6D4] rounded-xl p-8 text-center shadow-sm space-y-3">
          <h2 className="text-base font-bold text-[#1B2A59]">
            Consulta de Pacientes PGP pendiente de configuración para {nota.contratante}
          </h2>
          <p className="text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
            Esta Nota Técnica pertenece a {nota.contratante} ({nota.consecutivo || "Sin consecutivo"}). Aún no se
            ha vinculado su consulta SQL de tmpbi1 para esta EPS.
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-4">
        <section className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm space-y-4 overflow-visible relative z-30">
          <div
            data-tour="filtros-fechas-pgp"
            className="flex flex-wrap items-end gap-3 pb-3 border-b border-slate-100 overflow-visible"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Fecha inicio</label>
              <input
                type="date"
                value={pgpFechaInicio}
                onChange={(e) => setPgpFechaInicio(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-[#F2C6D4] rounded-lg text-slate-800 focus:outline-none focus:border-[#D81B60]"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Fecha fin</label>
              <input
                type="date"
                value={pgpFechaFin}
                onChange={(e) => setPgpFechaFin(e.target.value)}
                className="px-3 py-2 text-sm bg-white border border-[#F2C6D4] rounded-lg text-slate-800 focus:outline-none focus:border-[#D81B60]"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                const anio = new Date().getFullYear();
                setPgpFechaInicio(`${anio}-01-01`);
                setPgpFechaFin(`${anio}-12-31`);
                setPaginaPacientes(1);
              }}
              className="px-3.5 py-2 text-sm font-semibold text-[#1B2A59] bg-white hover:bg-[#FDF7F9] border border-[#F2C6D4] rounded-lg transition cursor-pointer"
            >
              Año Actual (Ene - Dic)
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3 pt-1 overflow-visible">
            <div
              ref={dropdownEmpresaRef}
              data-tour="filtro-empresa-pgp"
              className={claseZIndexDropdown(dropdownEmpresaOpen, "w-full min-w-0 max-w-[22rem]")}
            >
              <label className="block text-xs font-semibold text-slate-600 mb-1">Empresa / Régimen</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownEmpresaOpen((prev) => !prev);
                  setDropdownAgrupadorOpen(false);
                  setDropdownAgrupappalOpen(false);
                  setDropdownServicioOpen(false);
                }}
                className={`w-full h-[42px] box-border px-3 text-sm bg-white border rounded-xl text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownEmpresaOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <span className="truncate whitespace-nowrap font-medium text-slate-800 min-w-0 flex-1 text-left">
                  {OPCIONES_EMPRESA_PGP.find((opt) => opt.value === pgpCodEmpresa)?.label ||
                    "Todas (10243 Contributivo + 10244 Subsidiado)"}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={`w-4 h-4 shrink-0 text-slate-500 transition-transform ${
                    dropdownEmpresaOpen ? "rotate-180 text-[#D81B60]" : ""
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {dropdownEmpresaOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-xl z-[999] max-h-64 overflow-y-auto">
                  <div className="max-h-64 overflow-y-auto custom-scrollbar py-1 divide-y divide-slate-100">
                    {OPCIONES_EMPRESA_PGP.map((opt) => {
                      const activo = pgpCodEmpresa === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            setPgpCodEmpresa(opt.value);
                            setDropdownEmpresaOpen(false);
                          }}
                          className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                            activo
                              ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                              : "text-slate-700 hover:bg-slate-50 font-medium"
                          }`}
                        >
                          <span className="leading-snug">{opt.label}</span>
                          {activo && <span className="shrink-0">✓</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div ref={dropdownAgrupappalRef} className={claseZIndexDropdown(dropdownAgrupappalOpen)}>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Agrupador Principal</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownAgrupappalOpen((prev) => !prev);
                  setDropdownEmpresaOpen(false);
                  setDropdownAgrupadorOpen(false);
                  setDropdownServicioOpen(false);
                  setBusquedaAgrupappal("");
                }}
                className={`w-64 px-3 py-2 text-sm bg-white border rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownAgrupappalOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : pgpAgrupappal !== "ALL"
                    ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                    : "border-slate-300 hover:border-slate-400"
                }`}
              >
                <span className="truncate font-medium text-slate-800">
                  {opcionesAgrupappal.length === 0
                    ? "Sin datos disponibles"
                    : pgpAgrupappal === "ALL"
                    ? `Todos (${opcionesAgrupappal.length})`
                    : pgpAgrupappal}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={`w-4 h-4 shrink-0 text-slate-500 transition-transform ${
                    dropdownAgrupappalOpen ? "rotate-180 text-[#D81B60]" : ""
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>
              {dropdownAgrupappalOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-72 sm:w-80 bg-white border border-slate-200 rounded-xl shadow-xl z-[999] max-h-64 overflow-y-auto">
                  {opcionesAgrupappal.length > 6 && (
                    <div className="p-2 border-b border-slate-100 bg-slate-50/70">
                      <input
                        type="text"
                        value={busquedaAgrupappal}
                        onChange={(e) => setBusquedaAgrupappal(e.target.value)}
                        placeholder="Buscar agrupador principal..."
                        autoFocus
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#D81B60]"
                      />
                    </div>
                  )}
                  <div className="max-h-64 overflow-y-auto custom-scrollbar py-1 divide-y divide-slate-100">
                    {opcionesAgrupappal.length === 0 ? (
                      <div className="px-3.5 py-3 text-xs text-slate-400 text-center">Sin datos disponibles</div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setPgpAgrupappal("ALL");
                            setDropdownAgrupappalOpen(false);
                            setBusquedaAgrupappal("");
                          }}
                          className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                            pgpAgrupappal === "ALL"
                              ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                              : "text-slate-700 hover:bg-slate-50 font-medium"
                          }`}
                        >
                          <span>Todos ({opcionesAgrupappal.length})</span>
                          {pgpAgrupappal === "ALL" && <span className="shrink-0">✓</span>}
                        </button>
                        {agrupappalesFiltrados.length === 0 ? (
                          <div className="px-3.5 py-3 text-xs text-slate-400 text-center">No se encontraron valores</div>
                        ) : (
                          agrupappalesFiltrados.map((val) => {
                            const activo = pgpAgrupappal === val;
                            return (
                              <button
                                key={val}
                                type="button"
                                onClick={() => {
                                  setPgpAgrupappal(val);
                                  setDropdownAgrupappalOpen(false);
                                  setBusquedaAgrupappal("");
                                }}
                                className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                                  activo
                                    ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                                    : "text-slate-700 hover:bg-slate-50 font-medium"
                                }`}
                              >
                                <span className="leading-snug">{val}</span>
                                {activo && <span className="shrink-0">✓</span>}
                              </button>
                            );
                          })
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div data-tour="filtro-codserv-pgp">
              <div className="flex items-center justify-between gap-2 mb-1 min-h-[1rem]">
                <label className="text-xs font-semibold text-slate-600">Código CUPS</label>
                {vinculoServicioOrigen === "servicio" && (
                  <span
                    className="text-[10px] text-slate-500 flex items-center gap-1 shrink-0"
                    title="El código está asociado al servicio seleccionado. Elija «Todos» en Servicio para editarlo."
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="w-3 h-3 text-slate-400"
                      aria-hidden="true"
                    >
                      <path
                        fillRule="evenodd"
                        d="M10 1a4.5 4.5 0 00-4.5 4.5V9H5a2 2 0 00-2 2v6a2 2 0 002 2h10a2 2 0 002-2v-6a2 2 0 00-2-2h-.5V5.5A4.5 4.5 0 0010 1zm3 8V5.5a3 3 0 10-6 0V9h6z"
                        clipRule="evenodd"
                      />
                    </svg>
                    Vinculado al servicio
                  </span>
                )}
              </div>
              <input
                type="text"
                disabled={vinculoServicioOrigen === "servicio"}
                value={pgpCodservInput}
                onChange={(e) => manejarCambioCodservPgp(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && vinculoServicioOrigen !== "servicio") {
                    e.preventDefault();
                    aplicarFiltrosPgp();
                  }
                }}
                placeholder="Ej: 890201 o 9925..."
                className={`w-56 px-3 py-2 text-sm border rounded-lg placeholder:text-slate-400 focus:outline-none transition ${
                  vinculoServicioOrigen === "servicio"
                    ? "bg-slate-100/90 text-slate-500 border-slate-200 cursor-not-allowed select-none font-mono"
                    : tieneCodservEscrito
                    ? "bg-white text-slate-800 border-[#D81B60]/60 bg-[#FFF9FB] focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15"
                    : "bg-white text-slate-800 border-slate-300 focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15"
                }`}
              />
            </div>

            <div
              ref={dropdownServicioRef}
              data-tour="filtro-servicio-pgp"
              className={claseZIndexDropdown(dropdownServicioOpen, "min-w-[230px] flex-1 max-w-md")}
            >
              <label className="block text-xs font-semibold text-slate-600 mb-1">Servicio (tmpbi1)</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownServicioOpen((prev) => !prev);
                  setDropdownEmpresaOpen(false);
                  setDropdownAgrupadorOpen(false);
                  setDropdownAgrupappalOpen(false);
                  if (!dropdownServicioOpen) setBusquedaServicioPgp("");
                }}
                className={`w-full h-[38px] box-border px-3 text-sm bg-white border rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownServicioOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : tieneServicioEscrito
                    ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                    : "border-slate-200 hover:border-slate-300"
                }`}
              >
                <span className="truncate text-xs font-medium text-slate-800 min-w-0">
                  {!tieneServicioEscrito
                    ? opcionesServicio.length === 0
                      ? "Sin servicios disponibles"
                      : `Todos (${opcionesServicio.length})`
                    : (() => {
                        const q = pgpServicio.trim().toUpperCase();
                        const match = opcionesServicio.find((s) => String(s).trim().toUpperCase() === q);
                        return match || pgpServicio;
                      })()}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  aria-hidden="true"
                  className={`w-4 h-4 shrink-0 transition-transform duration-200 ease-out ${
                    dropdownServicioOpen ? "rotate-180 text-[#D81B60]" : "text-slate-400"
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {dropdownServicioOpen && (
                <div className="absolute right-0 top-full min-w-[340px] sm:w-[400px] max-w-[90vw] z-[999] mt-1.5 bg-white rounded-2xl border border-slate-200 shadow-xl max-h-64 overflow-y-auto">
                  <div className="p-2.5 border-b border-slate-100 bg-white">
                    <input
                      type="text"
                      autoFocus
                      value={busquedaServicioPgp}
                      onChange={(e) => setBusquedaServicioPgp(e.target.value)}
                      placeholder="Buscar servicio..."
                      className="w-full border border-[#D81B60]/60 focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 rounded-xl px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 outline-none"
                    />
                  </div>
                  <div className="max-h-64 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
                    <button
                      type="button"
                      onClick={() => cargarDatosPgpConServicio("")}
                      className={`w-full px-3.5 py-2.5 text-left text-xs flex items-center justify-between gap-2 cursor-pointer transition ${
                        !tieneServicioEscrito
                          ? "bg-[#FCE7EF]/60 text-[#D81B60] font-semibold"
                          : "text-slate-700 hover:bg-slate-50 font-medium"
                      }`}
                    >
                      <span>Todos ({opcionesServicio.length})</span>
                      {!tieneServicioEscrito && <span className="shrink-0 text-[#D81B60]">✓</span>}
                    </button>
                    {serviciosFiltradosDropdown.length === 0 ? (
                      <div className="px-3.5 py-3 text-xs text-slate-400 text-center">No se encontraron servicios</div>
                    ) : (
                      serviciosFiltradosDropdown.map((serv) => {
                        const activo =
                          tieneServicioEscrito &&
                          serv.trim().toUpperCase() === pgpServicio.trim().toUpperCase();
                        return (
                          <button
                            key={serv}
                            type="button"
                            onClick={() => cargarDatosPgpConServicio(serv)}
                            className={`w-full px-3.5 py-2.5 text-left text-xs font-medium flex items-center justify-between gap-2 cursor-pointer transition ${
                              activo
                                ? "bg-[#FCE7EF]/60 text-[#D81B60] font-semibold"
                                : "text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span className="leading-snug min-w-0">{serv}</span>
                            {activo && <span className="shrink-0 text-[#D81B60]">✓</span>}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div data-tour="filtros-excluyentes-pgp" className="flex flex-wrap items-end gap-3">
            <div ref={dropdownAgrupadorRef} className={claseZIndexDropdown(dropdownAgrupadorOpen)}>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Agrupador</label>
              <button
                type="button"
                disabled={tieneDx1Escrito}
                title={
                  tieneDx1Escrito
                    ? "Deshabilitado mientras haya un Código CIE-10 escrito. Limpia los filtros para habilitar."
                    : "Seleccionar agrupador diagnóstico"
                }
                onClick={() => {
                  if (tieneDx1Escrito) return;
                  setDropdownAgrupadorOpen((prev) => !prev);
                  setDropdownEmpresaOpen(false);
                  setDropdownAgrupappalOpen(false);
                  setDropdownServicioOpen(false);
                  setBusquedaAgrupador("");
                }}
                className={`w-72 px-3 py-2 text-sm border rounded-lg text-left flex items-center justify-between gap-2 transition ${
                  tieneDx1Escrito
                    ? "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed select-none"
                    : dropdownAgrupadorOpen
                    ? "bg-white border-[#D81B60] ring-2 ring-[#D81B60]/15 cursor-pointer"
                    : "bg-white border-slate-300 hover:border-slate-400 cursor-pointer"
                }`}
              >
                <span
                  className={`truncate font-medium ${tieneDx1Escrito ? "text-slate-400" : "text-slate-800"}`}
                >
                  {tieneDx1Escrito
                    ? "Deshabilitado (CIE-10 activo)"
                    : pgpAgrupador === "ALL"
                    ? `Todos los Agrupadores (${opcionesAgrupador.length})`
                    : pgpAgrupador}
                </span>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={`w-4 h-4 shrink-0 transition-transform ${
                    tieneDx1Escrito
                      ? "text-slate-300"
                      : dropdownAgrupadorOpen
                      ? "rotate-180 text-[#D81B60]"
                      : "text-slate-500"
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
                    clipRule="evenodd"
                  />
                </svg>
              </button>

              {dropdownAgrupadorOpen && !tieneDx1Escrito && (
                <div className="absolute left-0 top-full mt-1.5 w-80 sm:w-96 bg-white border border-slate-200 rounded-xl shadow-xl z-[999] max-h-64 overflow-y-auto">
                  <div className="p-2.5 bg-[#FDF7F9] border-b border-[#F2C6D4]">
                    <div className="relative">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                      >
                        <path
                          fillRule="evenodd"
                          d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                          clipRule="evenodd"
                        />
                      </svg>
                      <input
                        type="text"
                        autoFocus
                        value={busquedaAgrupador}
                        onChange={(e) => setBusquedaAgrupador(e.target.value)}
                        placeholder="Buscar agrupador..."
                        className="w-full pl-8 pr-7 py-1.5 text-sm bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-[#D81B60]"
                      />
                      {busquedaAgrupador && (
                        <button
                          type="button"
                          onClick={() => setBusquedaAgrupador("")}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#D81B60] text-xs font-bold cursor-pointer"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-64 overflow-y-auto custom-scrollbar py-1 divide-y divide-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setPgpAgrupador("ALL");
                        setDropdownAgrupadorOpen(false);
                        setBusquedaAgrupador("");
                      }}
                      className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between transition cursor-pointer ${
                        pgpAgrupador === "ALL"
                          ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                          : "text-slate-700 hover:bg-slate-50 font-medium"
                      }`}
                    >
                      <span>Todos los Agrupadores ({opcionesAgrupador.length})</span>
                      {pgpAgrupador === "ALL" && <span>✓</span>}
                    </button>

                    {agrupadoresFiltradosDropdown.length === 0 ? (
                      <div className="px-4 py-6 text-center text-xs text-slate-400">
                        No se encontraron agrupadores para &quot;{busquedaAgrupador}&quot;
                      </div>
                    ) : (
                      agrupadoresFiltradosDropdown.map((agr) => {
                        const activo = pgpAgrupador === agr;
                        return (
                          <button
                            key={agr}
                            type="button"
                            onClick={() => {
                              setPgpAgrupador(agr);
                              setPgpDx1Input("");
                              setDropdownAgrupadorOpen(false);
                              setBusquedaAgrupador("");
                            }}
                            className={`w-full px-3.5 py-2 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                              activo
                                ? "bg-[#FCE7EF] text-[#D81B60] font-bold"
                                : "text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            <span className="leading-snug">{agr}</span>
                            {activo && <span className="shrink-0">✓</span>}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Código CIE-10 (dx1)</label>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <input
                    type="text"
                    disabled={tieneAgrupadorSeleccionado}
                    value={pgpDx1Input}
                    title={
                      tieneAgrupadorSeleccionado
                        ? "Deshabilitado mientras haya un Agrupador seleccionado. Limpia los filtros para habilitar."
                        : "Buscar por código CIE-10 (ej: C509)"
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      setPgpDx1Input(val);
                      if (val.trim().length > 0) {
                        setPgpAgrupador("ALL");
                        setDropdownAgrupadorOpen(false);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !tieneAgrupadorSeleccionado) {
                        e.preventDefault();
                        aplicarFiltrosPgp();
                      }
                    }}
                    placeholder={
                      tieneAgrupadorSeleccionado
                        ? "Deshabilitado (Agrupador activo)"
                        : "Ej: C509 o MAMA..."
                    }
                    className={`px-3 py-2 pr-7 text-sm border rounded-lg w-52 transition ${
                      tieneAgrupadorSeleccionado
                        ? "bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed select-none placeholder:text-slate-400"
                        : "bg-white border-slate-300 text-slate-800 uppercase placeholder:normal-case focus:outline-none focus:border-[#D81B60]"
                    }`}
                  />
                  {pgpDx1Input && !tieneAgrupadorSeleccionado && (
                    <button
                      type="button"
                      onClick={() => setPgpDx1Input("")}
                      title="Borrar código CIE-10"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#D81B60] text-xs font-bold cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  data-tour="btn-filtrar-pgp"
                  disabled={cargandoPgp}
                  onClick={() => {
                    setDropdownEmpresaOpen(false);
                    setDropdownAgrupadorOpen(false);
                    setDropdownAgrupappalOpen(false);
                    aplicarFiltrosPgp();
                  }}
                  className={`px-5 py-2 text-sm font-semibold text-white rounded-lg shadow-xs transition whitespace-nowrap inline-flex items-center gap-2 ${
                    filtrosPgpPendientes ? "ring-2 ring-amber-300 ring-offset-1" : ""
                  } ${
                    cargandoPgp
                      ? "bg-[#D81B60]/70 cursor-wait"
                      : "bg-[#D81B60] hover:bg-[#B81450] cursor-pointer"
                  }`}
                >
                  {cargandoPgp && (
                    <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  )}
                  <span>{cargandoPgp ? "Filtrando..." : "Filtrar"}</span>
                </button>
                {hayFiltrosActivos && (
                  <button
                    type="button"
                    onClick={handleLimpiarFiltrosPgp}
                    disabled={cargandoPgp}
                    className="bg-white hover:bg-slate-50 text-slate-600 border border-slate-200 font-semibold text-xs px-3 py-2 rounded-xl transition cursor-pointer whitespace-nowrap disabled:opacity-60"
                  >
                    Limpiar
                  </button>
                )}
              </div>
            </div>
            </div>
            {filtrosPgpPendientes && !cargandoPgp && (
              <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded-md self-center">
                Aplicando filtros…
              </span>
            )}
          </div>
          <div data-tour="subvistas-pgp" className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSubVistaPgp("MENSUAL")}
              className={
                subVistaPgp === "MENSUAL"
                  ? "text-xs font-semibold px-4 py-2 rounded-full bg-[#D81B60] text-white cursor-pointer"
                  : "text-xs font-semibold px-4 py-2 rounded-full bg-[#FCE7EF] text-[#1B2A59] border border-[#F2C6D4] cursor-pointer"
              }
            >
              1. Consolidado Mensual (Ene - Dic)
            </button>
            <button
              type="button"
              onClick={() => setSubVistaPgp("DETALLE")}
              className={
                subVistaPgp === "DETALLE"
                  ? "text-xs font-semibold px-4 py-2 rounded-full bg-[#D81B60] text-white cursor-pointer"
                  : "text-xs font-semibold px-4 py-2 rounded-full bg-[#FCE7EF] text-[#1B2A59] border border-[#F2C6D4] cursor-pointer"
              }
            >
              2. Detalle Paciente por Paciente
            </button>
          </div>
        </section>

        <section data-tour="kpis-pacientes-pgp" className="grid grid-cols-1 sm:grid-cols-3 gap-3 relative z-10">
          <div className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm">
            <p className="text-[10px] font-bold uppercase text-[#D81B60] tracking-wide">Pacientes atendidos</p>
            <p className="text-2xl font-bold text-[#1B2A59] mt-1">
              {Math.round(kpiPgpVisibles.totalPacientesAcum).toLocaleString("es-CO")}
            </p>
            <p
              className={`text-xs mt-1 ${
                kpiPgpVisibles.respondeABusqueda ? "text-[#D81B60] font-semibold" : "text-slate-500"
              }`}
            >
              {kpiPgpVisibles.subtitulos.atendidos}
            </p>
          </div>
          <div className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm">
            <p className="text-[10px] font-bold uppercase text-[#D81B60] tracking-wide">Pacientes activos</p>
            <p className="text-2xl font-bold text-[#1B2A59] mt-1">
              {kpiPgpVisibles.pacientesUnicos.toLocaleString("es-CO")}
            </p>
            <p
              className={`text-xs mt-1 ${
                kpiPgpVisibles.respondeABusqueda ? "text-[#D81B60] font-semibold" : "text-slate-500"
              }`}
            >
              {kpiPgpVisibles.subtitulos.activos}
            </p>
          </div>
          <div className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm">
            <p className="text-[10px] font-bold uppercase text-[#D81B60] tracking-wide">Valor total PGP</p>
            <p className="text-2xl font-bold text-[#1B2A59] mt-1">{formatCOP(kpiPgpVisibles.valorTotal)}</p>
            <p
              className={`text-xs mt-1 ${
                kpiPgpVisibles.respondeABusqueda ? "text-[#D81B60] font-semibold" : "text-slate-500"
              }`}
            >
              {kpiPgpVisibles.subtitulos.valor}
            </p>
          </div>
        </section>

        {subVistaPgp === "MENSUAL" && resumenPgp.length > 0 && (
          <section
            data-tour="graficas-mensuales-pgp"
            className="bg-white border border-[#F2C6D4] rounded-xl shadow-sm p-4"
          >
            <div className="group flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="text-sm font-bold text-[#1B2A59]">Gráficas del consolidado mensual</h3>
              <div className="flex flex-wrap items-center gap-2">
                <BotonExportarExcel {...exportGraficaPacientesMes} />
                <BotonExportarExcel {...exportGraficaValorMes} />
                <button
                  type="button"
                  data-tour="btn-toggle-graficas-pgp"
                  onClick={() => setMostrarGraficasPgp((v) => !v)}
                  className={claseBotonToggleGraficaPgp(mostrarGraficasPgp)}
                >
                  {!mostrarGraficasPgp && indicadorPulseGraficaPgp}
                  <span>{mostrarGraficasPgp ? "Ocultar gráficas" : "Mostrar gráficas"}</span>
                </button>
              </div>
            </div>

            {mostrarGraficasPgp && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 mb-5">
                <ContenedorExportable
                  exportar={exportGraficaPacientesMes}
                  className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <div>
                      <h4 className="text-sm font-bold text-[#1B2A59]">Pacientes Atendidos · Mes a Mes</h4>
                      <p className="text-xs text-slate-500">
                        Distribución mensual de atenciones según filtros aplicados
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#EEF2FF] text-[#1B2A59] border border-[#C7D2FE]">
                      {pgpFiltrosAplicados.fechaInicio} a {pgpFiltrosAplicados.fechaFin}
                    </span>
                  </div>
                  {datosGraficasMensualesPgp.every((d) => d.pacientesTotal === 0) ? (
                    <p className="text-xs text-slate-500 text-center py-16">
                      Sin movimientos registrados en el rango de fechas seleccionado.
                    </p>
                  ) : (
                    <div className="h-[300px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={datosGraficasMensualesPgp} margin={{ top: 12, right: 4, left: -10, bottom: 4 }}>
                          <defs>
                            <linearGradient id="gradPacientesPgp" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#1B2A59" stopOpacity={1} />
                              <stop offset="100%" stopColor="#3B5998" stopOpacity={0.82} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                          <XAxis
                            dataKey="corto"
                            axisLine={{ stroke: "#CBD5E1" }}
                            tickLine={false}
                            tick={{ fill: "#475569", fontSize: 12, fontWeight: 600 }}
                          />
                          <YAxis
                            axisLine={false}
                            tickLine={false}
                            tick={{ fill: "#64748B", fontSize: 11 }}
                          />
                          <Tooltip content={<CustomTooltipPacientes />} cursor={{ fill: "#F1F5F9", radius: 6 }} />
                          <Bar
                            dataKey="pacientesTotal"
                            fill="url(#gradPacientesPgp)"
                            radius={[6, 6, 0, 0]}
                            maxBarSize={36}
                            animationDuration={500}
                          >
                            <LabelList
                              dataKey="pacientesTotal"
                              position="top"
                              formatter={(val) => (val > 0 ? Math.round(val).toLocaleString("es-CO") : "")}
                              style={{ fill: "#1B2A59", fontSize: 11, fontWeight: 700 }}
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </ContenedorExportable>

                <ContenedorExportable
                  exportar={exportGraficaValorMes}
                  className="bg-white border border-[#F2C6D4] rounded-2xl p-5 shadow-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                    <div>
                      <h4 className="text-sm font-bold text-[#1B2A59]">Valor Total PGP ($) · Mes a Mes</h4>
                      <p className="text-xs text-slate-500">
                        Comportamiento mensual facturado (cifras exactas sin aproximación)
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FCE7EF] text-[#D81B60] border border-[#F2C6D4]">
                        {pgpFiltrosAplicados.fechaInicio} a {pgpFiltrosAplicados.fechaFin}
                      </span>
                      {techoMensualGraficaPgp > 0 && (
                        <div className="flex flex-wrap items-center gap-2.5 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-white border border-slate-200 text-slate-600">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-[#D81B60]" />
                            Ejecutado Real
                          </span>
                          <span className="text-slate-300">|</span>
                          <span className="inline-flex items-center gap-1.5 text-[#1B2A59]">
                            <span className="w-4 h-0 border-t-2 border-dashed border-[#1B2A59]" />
                            Techo Nota Técnica:{" "}
                            <strong>
                              $ {Math.round(techoMensualGraficaPgp).toLocaleString("es-CO")}
                            </strong>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  {datosGraficasMensualesPgp.every((d) => d.valorTotal === 0) ? (
                    <p className="text-xs text-slate-500 text-center py-16">
                      Sin movimientos registrados en el rango de fechas seleccionado.
                    </p>
                  ) : (
                    <div className="h-[300px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={datosGraficasMensualesPgp} margin={{ top: 16, right: 4, left: -4, bottom: 4 }}>
                          <defs>
                            <linearGradient id="gradValorPgp" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#D81B60" stopOpacity={0.32} />
                              <stop offset="100%" stopColor="#D81B60" stopOpacity={0.02} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid stroke="#FCE7EF" strokeDasharray="3 3" vertical={false} />
                          <XAxis
                            dataKey="corto"
                            axisLine={{ stroke: "#F2C6D4" }}
                            tickLine={false}
                            tick={{ fill: "#475569", fontSize: 12, fontWeight: 600 }}
                          />
                          <YAxis
                            width={66}
                            axisLine={false}
                            tickLine={false}
                            tick={{ fill: "#64748B", fontSize: 11 }}
                            tickFormatter={(val) =>
                              val === 0 ? "$0" : `$${Math.round(val / 1_000_000).toLocaleString("es-CO")}M`
                            }
                          />
                          <Tooltip
                            content={(tooltipProps) => (
                              <CustomTooltipValorPgp
                                {...tooltipProps}
                                techoMensual={techoMensualGraficaPgp}
                              />
                            )}
                          />
                          {techoMensualGraficaPgp > 0 && (
                            <ReferenceLine
                              y={techoMensualGraficaPgp}
                              stroke="#1B2A59"
                              strokeDasharray="6 4"
                              strokeWidth={2}
                              ifOverflow="extendDomain"
                              label={{
                                value: `NT: Techo $ ${Math.round(techoMensualGraficaPgp).toLocaleString("es-CO")}`,
                                position: "insideBottomLeft",
                                fill: "#1B2A59",
                                fontSize: 11,
                                fontWeight: 700,
                              }}
                            />
                          )}
                          <Area
                            type="monotone"
                            dataKey="valorTotal"
                            stroke="#D81B60"
                            strokeWidth={2.5}
                            fill="url(#gradValorPgp)"
                            animationDuration={500}
                            dot={{ fill: "#D81B60", stroke: "#FFFFFF", strokeWidth: 3, r: 4.5 }}
                            activeDot={{ r: 6.5, fill: "#D81B60", stroke: "#1B2A59", strokeWidth: 2 }}
                          >
                            <LabelList
                              dataKey="valorTotal"
                              position="top"
                              offset={10}
                              formatter={(val) => (val > 0 ? formatearMillonesExactos(val) : "")}
                              style={{ fill: "#B81450", fontSize: 10, fontWeight: 700 }}
                            />
                          </Area>
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </ContenedorExportable>
              </div>
            )}
          </section>
        )}

        {subVistaPgp === "MENSUAL" && resumenPgp.length > 0 && (
          <ContenedorExportable
            exportar={exportRankingAgrupappal}
            className="w-full bg-[#FFFDFD] border border-[#F2C6D4] rounded-2xl p-5 shadow-xs mb-5"
          >
            <div data-tour="grafica-agrupadores-pgp" className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold text-[#1B2A59]">
                      Consumo PGP ($) por Agrupador Principal · Mayor a Menor
                    </h3>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FCE7EF] text-[#D81B60] border border-[#F2C6D4]">
                      {pgpFiltrosAplicados.fechaInicio} a {pgpFiltrosAplicados.fechaFin}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#EEF2FF] text-[#1B2A59] border border-[#C7D2FE]">
                      {rankingAgrupappalChart.length} agrupadores principales
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ranking ordenado descendentemente por dinero facturado según los filtros aplicados
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setMostrarGraficaAgrupadores((prev) => !prev)}
                className={claseBotonToggleGraficaPgp(mostrarGraficaAgrupadores)}
              >
                {!mostrarGraficaAgrupadores && indicadorPulseGraficaPgp}
                <span>{mostrarGraficaAgrupadores ? "Ocultar gráfica" : "Mostrar gráfica"}</span>
              </button>
            </div>

            {mostrarGraficaAgrupadores && (
              <div className="mt-4 bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs">
                {rankingAgrupappalChart.length === 0 ? (
                  <div className="h-[260px] flex items-center justify-center text-sm text-slate-400">
                    Sin consumos por agrupador principal en el rango y filtros seleccionados
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 mb-2 px-1">
                      <span>
                        Mayor consumo a la izquierda · Total analizado:{" "}
                        <strong className="text-[#1B2A59]">
                          $ {Math.round(totalAnalizadoAgrupappal).toLocaleString("es-CO")}
                        </strong>
                      </span>
                      <span className="font-medium text-[#D81B60]">
                        Desliza horizontalmente para ver los {rankingAgrupappalChart.length} agrupadores
                        principales →
                      </span>
                    </div>

                    <div className="w-full overflow-x-auto custom-scrollbar pb-2">
                      <div
                        style={{
                          width: `${Math.max(960, rankingAgrupappalChart.length * 95)}px`,
                          height: "400px",
                        }}
                      >
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={rankingAgrupappalChart}
                            margin={{ top: 28, right: 28, left: 16, bottom: 88 }}
                          >
                            <defs>
                              <linearGradient id="gradAgrupadorValorPgp" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="0%" stopColor="#D81B60" stopOpacity={1} />
                                <stop offset="65%" stopColor="#AD1457" stopOpacity={0.92} />
                                <stop offset="100%" stopColor="#1B2A59" stopOpacity={0.88} />
                              </linearGradient>
                            </defs>
                            <CartesianGrid stroke="#FCE7EF" strokeDasharray="3 3" vertical={false} />
                            <XAxis
                              dataKey="agrupappal"
                              angle={-30}
                              textAnchor="end"
                              height={85}
                              interval={0}
                              axisLine={{ stroke: "#F2C6D4" }}
                              tickLine={false}
                              tick={{ fill: "#334155", fontSize: 11, fontWeight: 600 }}
                              tickFormatter={(val) =>
                                val && val.length > 26 ? `${val.slice(0, 25)}…` : val
                              }
                            />
                            <YAxis
                              width={74}
                              axisLine={false}
                              tickLine={false}
                              tick={{ fill: "#64748B", fontSize: 11 }}
                              tickFormatter={(val) => {
                                if (val === 0) return "$0";
                                if (val >= 1_000_000) {
                                  return `$${(val / 1_000_000).toFixed(1)}M`;
                                }
                                return `$${Math.round(val / 1000).toLocaleString("es-CO")}K`;
                              }}
                            />
                            <Tooltip
                              content={<CustomTooltipAgrupappalPgp />}
                              cursor={{ fill: "#FCE7EF", opacity: 0.45, radius: 6 }}
                            />
                            <Bar
                              dataKey="total"
                              fill="url(#gradAgrupadorValorPgp)"
                              radius={[8, 8, 0, 0]}
                              maxBarSize={48}
                              animationDuration={500}
                            >
                              <LabelList
                                dataKey="total"
                                position="top"
                                formatter={(val) => {
                                  if (!val || val <= 0) return "";
                                  if (val >= 1_000_000) {
                                    return `$${(val / 1_000_000).toFixed(1)}M`;
                                  }
                                  return `$${Math.round(val / 1000).toLocaleString("es-CO")}K`;
                                }}
                                style={{ fill: "#9D174D", fontSize: 10, fontWeight: 700 }}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </ContenedorExportable>
        )}

        {subVistaPgp === "MENSUAL" && resumenPgp.length > 0 && (
          <ContenedorExportable
            exportar={exportMedOncologicos}
            className="w-full bg-[#FFFDFD] border border-[#F2C6D4] rounded-2xl p-5 shadow-xs mb-5"
          >
            <div data-tour="grafica-medicamentos-oncologicos-pgp" className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-[#1B2A59]">
                      Medicamentos Oncológicos Más Consumidos · Mayor a Menor
                    </h3>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FFF0F5] text-[#D81B60] border border-[#F2C6D4]">
                      {pgpFiltrosAplicados.fechaInicio} a {pgpFiltrosAplicados.fechaFin}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#EEF2FF] text-[#1B2A59] border border-[#C7D2FE]">
                      {busquedaMedOncologico.trim()
                        ? `${medOncologicosFiltrados.length} de ${listaMedOncologicosPgp.length} medicamentos`
                        : `${listaMedOncologicosPgp.length} medicamentos`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ranking de Concepto = MEDICAMENTO ONCOLOGICO (codserv y servicio) ordenado
                    descendentemente
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {mostrarGraficaMedOncologicos && (
                  <div className="relative w-full sm:w-72 order-first sm:order-none basis-full sm:basis-auto">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    >
                      <path
                        fillRule="evenodd"
                        d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <input
                      type="text"
                      value={busquedaMedOncologico}
                      onChange={(e) => setBusquedaMedOncologico(e.target.value)}
                      placeholder="Buscar por codserv o medicamento..."
                      className="w-full pl-9 pr-8 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 transition"
                    />
                    {busquedaMedOncologico && (
                      <button
                        type="button"
                        onClick={() => setBusquedaMedOncologico("")}
                        title="Limpiar búsqueda"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#D81B60] text-xs font-bold px-1 cursor-pointer"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                )}
                {mostrarGraficaMedOncologicos && (
                  <>
                    <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-white">
                      <button
                        type="button"
                        onClick={() => setMetricaMedOncologicos("cantidad")}
                        className={`px-3 py-1.5 text-[11px] font-bold cursor-pointer ${
                          metricaMedOncologicos === "cantidad"
                            ? "bg-[#D81B60] text-white"
                            : "text-[#1B2A59] hover:bg-slate-50"
                        }`}
                      >
                        Por Cantidad
                      </button>
                      <button
                        type="button"
                        onClick={() => setMetricaMedOncologicos("valor")}
                        className={`px-3 py-1.5 text-[11px] font-bold border-l border-slate-300 cursor-pointer ${
                          metricaMedOncologicos === "valor"
                            ? "bg-[#1B2A59] text-white"
                            : "text-[#1B2A59] hover:bg-slate-50"
                        }`}
                      >
                        Por Valor ($)
                      </button>
                    </div>
                    {medOncologicosFiltrados.length > 15 && (
                      <button
                        type="button"
                        onClick={() => setVerTodosMedOncologicos((v) => !v)}
                        className="px-3 py-1.5 text-[11px] font-semibold text-[#D81B60] bg-[#FFF0F5] hover:bg-[#FCE7EF] border border-[#F2C6D4] rounded-lg cursor-pointer"
                      >
                        {verTodosMedOncologicos
                          ? "Ver Top 15"
                          : `Ver todos (${medOncologicosFiltrados.length})`}
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setMostrarGraficaMedOncologicos((prev) => !prev)}
                  className={claseBotonToggleGraficaPgp(mostrarGraficaMedOncologicos)}
                >
                  {!mostrarGraficaMedOncologicos && indicadorPulseGraficaPgp}
                  <span>{mostrarGraficaMedOncologicos ? "Ocultar gráfica" : "Mostrar gráfica"}</span>
                </button>
              </div>
            </div>

            {mostrarGraficaMedOncologicos && (
              <div className="mt-4 bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs">
                {loadingMedOncologicos ? (
                  <div className="h-[280px] flex items-center justify-center text-sm text-slate-500">
                    Cargando medicamentos oncológicos…
                  </div>
                ) : busquedaMedOncologico.trim() && medOncologicosFiltrados.length === 0 ? (
                  <div className="h-[260px] flex flex-col items-center justify-center text-sm text-center px-4 gap-3">
                    <p className="text-slate-600">
                      No se encontraron medicamentos oncológicos para &quot;{busquedaMedOncologico.trim()}&quot;
                    </p>
                    <button
                      type="button"
                      onClick={() => setBusquedaMedOncologico("")}
                      className="px-4 py-2 text-xs font-bold text-white bg-[#D81B60] hover:bg-[#B81450] rounded-lg cursor-pointer"
                    >
                      Limpiar búsqueda
                    </button>
                  </div>
                ) : listaMedOncologicosPgp.length === 0 || medOncologicosChartVisible.length === 0 ? (
                  <div className="h-[260px] flex items-center justify-center text-sm text-slate-400 text-center px-4">
                    Sin registros de Concepto = MEDICAMENTO ONCOLOGICO para los filtros aplicados
                  </div>
                ) : (
                  <>
                    <p className="text-[11px] text-slate-500 mb-3 px-1">
                      {verTodosMedOncologicos || medOncologicosFiltrados.length <= 15
                        ? `Mostrando ${medOncologicosChartVisible.length} medicamentos`
                        : `Mostrando Top 15 de ${medOncologicosFiltrados.length} medicamentos`}
                      {" · "}
                      Orden: mayor a menor por{" "}
                      {metricaMedOncologicos === "valor" ? "valor facturado ($)" : "cantidad consumida"}
                    </p>
                    <div
                      className="w-full"
                      style={{
                        height: `${Math.max(320, medOncologicosChartVisible.length * 44)}px`,
                      }}
                    >
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          layout="vertical"
                          data={medOncologicosChartVisible}
                          margin={{ top: 8, right: 56, left: 8, bottom: 8 }}
                        >
                          <CartesianGrid stroke="#FCE7EF" strokeDasharray="3 3" horizontal={false} />
                          <XAxis
                            type="number"
                            tick={{ fill: "#64748B", fontSize: 11 }}
                            tickFormatter={(val) => {
                              if (metricaMedOncologicos === "valor") {
                                if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
                                return `$${Math.round(val / 1000).toLocaleString("es-CO")}K`;
                              }
                              return Math.round(val).toLocaleString("es-CO");
                            }}
                          />
                          <YAxis
                            type="category"
                            dataKey="etiquetaCorta"
                            width={220}
                            tick={{ fill: "#334155", fontSize: 10, fontWeight: 600 }}
                            tickLine={false}
                            axisLine={{ stroke: "#F2C6D4" }}
                          />
                          <Tooltip
                            content={(tooltipProps) => (
                              <CustomTooltipMedOncologicosPgp
                                {...tooltipProps}
                                metrica={metricaMedOncologicos}
                              />
                            )}
                            cursor={{ fill: "#FCE7EF", opacity: 0.4 }}
                          />
                          <Bar
                            dataKey="barValue"
                            fill={metricaMedOncologicos === "valor" ? "#1B2A59" : "#D81B60"}
                            radius={[0, 6, 6, 0]}
                            maxBarSize={28}
                            animationDuration={450}
                          >
                            <LabelList
                              dataKey="barValue"
                              position="right"
                              formatter={(val) => {
                                if (!val || val <= 0) return "";
                                if (metricaMedOncologicos === "valor") {
                                  if (val >= 1_000_000) {
                                    return `$${(val / 1_000_000).toFixed(1)}M`;
                                  }
                                  return `$${Math.round(val / 1000).toLocaleString("es-CO")}K`;
                                }
                                return Math.round(val).toLocaleString("es-CO");
                              }}
                              style={{
                                fill: metricaMedOncologicos === "valor" ? "#1B2A59" : "#D81B60",
                                fontSize: 10,
                                fontWeight: 700,
                              }}
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </>
                )}
              </div>
            )}
          </ContenedorExportable>
        )}

        {subVistaPgp === "MENSUAL" && resumenPgp.length > 0 && (
          <ContenedorExportable
            exportar={exportMedicos}
            className="w-full bg-[#FFFDFD] border border-[#F2C6D4] rounded-2xl p-5 shadow-xs mb-5"
          >
            <div data-tour="grafica-medicos-pgp" className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-bold text-[#1B2A59]">
                      Consumo PGP por Médico y Especialidad · Mayor a Menor
                    </h3>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#FFF0F5] text-[#D81B60] border border-[#F2C6D4]">
                      {pgpFiltrosAplicados.fechaInicio} a {pgpFiltrosAplicados.fechaFin}
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#EEF2FF] text-[#1B2A59] border border-[#C7D2FE]">
                      {busquedaMedico.trim()
                        ? `${medicosFiltrados.length} de ${listaMedicosPgp.length} médicos`
                        : `${listaMedicosPgp.length} médicos`}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Ranking por médico y especialidad (10243 / 10244 · Tarifa DN) ordenado
                    descendentemente
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {mostrarGraficaMedicos && (
                  <div className="relative w-full sm:w-72 order-first sm:order-none basis-full sm:basis-auto">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 20 20"
                      fill="currentColor"
                      className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    >
                      <path
                        fillRule="evenodd"
                        d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                        clipRule="evenodd"
                      />
                    </svg>
                    <input
                      type="text"
                      value={busquedaMedico}
                      onChange={(e) => setBusquedaMedico(e.target.value)}
                      placeholder="Buscar por médico o especialidad..."
                      className="w-full pl-9 pr-8 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 transition"
                    />
                    {busquedaMedico && (
                      <button
                        type="button"
                        onClick={() => setBusquedaMedico("")}
                        title="Limpiar búsqueda"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#D81B60] text-xs font-bold px-1 cursor-pointer"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                )}
                {mostrarGraficaMedicos && (
                  <>
                    <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-white">
                      <button
                        type="button"
                        onClick={() => setMetricaMedicos("cantidad")}
                        className={`px-3 py-1.5 text-[11px] font-bold cursor-pointer ${
                          metricaMedicos === "cantidad"
                            ? "bg-[#D81B60] text-white"
                            : "text-[#1B2A59] hover:bg-slate-50"
                        }`}
                      >
                        Por Atenciones
                      </button>
                      <button
                        type="button"
                        onClick={() => setMetricaMedicos("valor")}
                        className={`px-3 py-1.5 text-[11px] font-bold border-l border-slate-300 cursor-pointer ${
                          metricaMedicos === "valor"
                            ? "bg-[#1B2A59] text-white"
                            : "text-[#1B2A59] hover:bg-slate-50"
                        }`}
                      >
                        Por Valor ($)
                      </button>
                    </div>
                    {medicosFiltrados.length > 15 && (
                      <button
                        type="button"
                        onClick={() => setVerTodosMedicos((v) => !v)}
                        className="px-3 py-1.5 text-[11px] font-semibold text-[#D81B60] bg-[#FFF0F5] hover:bg-[#FCE7EF] border border-[#F2C6D4] rounded-lg cursor-pointer"
                      >
                        {verTodosMedicos
                          ? "Ver Top 15"
                          : `Ver todos (${medicosFiltrados.length})`}
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setMostrarGraficaMedicos((prev) => !prev)}
                  className={claseBotonToggleGraficaPgp(mostrarGraficaMedicos)}
                >
                  {!mostrarGraficaMedicos && indicadorPulseGraficaPgp}
                  <span>{mostrarGraficaMedicos ? "Ocultar gráfica" : "Mostrar gráfica"}</span>
                </button>
              </div>
            </div>

            {mostrarGraficaMedicos && (
              <div className="mt-4 bg-white border border-slate-200/90 rounded-2xl p-4 shadow-xs">
                {loadingMedicos ? (
                  <div className="h-[280px] flex items-center justify-center text-sm text-slate-500">
                    Cargando médicos y especialidades…
                  </div>
                ) : busquedaMedico.trim() && medicosFiltrados.length === 0 ? (
                  <div className="h-[260px] flex flex-col items-center justify-center text-sm text-center px-4 gap-3">
                    <p className="text-slate-600">
                      No se encontraron médicos para &quot;{busquedaMedico.trim()}&quot;
                    </p>
                    <button
                      type="button"
                      onClick={() => setBusquedaMedico("")}
                      className="px-4 py-2 text-xs font-bold text-white bg-[#D81B60] hover:bg-[#B81450] rounded-lg cursor-pointer"
                    >
                      Limpiar búsqueda
                    </button>
                  </div>
                ) : listaMedicosPgp.length === 0 || medicosChartVisible.length === 0 ? (
                  <div className="h-[260px] flex items-center justify-center text-sm text-slate-400 text-center px-4">
                    Sin registros de médico y especialidad para los filtros aplicados
                  </div>
                ) : (
                  <>
                    <p className="text-[11px] text-slate-500 mb-3 px-1">
                      {verTodosMedicos || medicosFiltrados.length <= 15
                        ? `Mostrando ${medicosChartVisible.length} médicos`
                        : `Mostrando Top 15 de ${medicosFiltrados.length} médicos`}
                      {" · "}
                      Orden: mayor a menor por{" "}
                      {metricaMedicos === "valor" ? "valor facturado ($)" : "cantidad de atenciones"}
                    </p>
                    <div
                      className="w-full"
                      style={{
                        height: `${Math.max(320, medicosChartVisible.length * 44)}px`,
                      }}
                    >
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          layout="vertical"
                          data={medicosChartVisible}
                          margin={{ top: 8, right: 56, left: 8, bottom: 8 }}
                        >
                          <CartesianGrid stroke="#FCE7EF" strokeDasharray="3 3" horizontal={false} />
                          <XAxis
                            type="number"
                            tick={{ fill: "#64748B", fontSize: 11 }}
                            tickFormatter={(val) => {
                              if (metricaMedicos === "valor") {
                                if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
                                return `$${Math.round(val / 1000).toLocaleString("es-CO")}K`;
                              }
                              return Math.round(val).toLocaleString("es-CO");
                            }}
                          />
                          <YAxis
                            type="category"
                            dataKey="etiquetaCorta"
                            width={220}
                            tick={{ fill: "#334155", fontSize: 10, fontWeight: 600 }}
                            tickLine={false}
                            axisLine={{ stroke: "#F2C6D4" }}
                          />
                          <Tooltip
                            content={(tooltipProps) => (
                              <CustomTooltipMedicosPgp {...tooltipProps} metrica={metricaMedicos} />
                            )}
                            cursor={{ fill: "#FCE7EF", opacity: 0.4 }}
                          />
                          <Bar
                            dataKey="barValue"
                            fill={metricaMedicos === "valor" ? "#1B2A59" : "#D81B60"}
                            radius={[0, 6, 6, 0]}
                            maxBarSize={28}
                            animationDuration={450}
                          >
                            <LabelList
                              dataKey="barValue"
                              position="right"
                              formatter={(val) => {
                                if (!val || val <= 0) return "";
                                if (metricaMedicos === "valor") {
                                  if (val >= 1_000_000) {
                                    return `$${(val / 1_000_000).toFixed(1)}M`;
                                  }
                                  return `$${Math.round(val / 1000).toLocaleString("es-CO")}K`;
                                }
                                return Math.round(val).toLocaleString("es-CO");
                              }}
                              style={{
                                fill: metricaMedicos === "valor" ? "#1B2A59" : "#D81B60",
                                fontSize: 10,
                                fontWeight: 700,
                              }}
                            />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </>
                )}
              </div>
            )}
          </ContenedorExportable>
        )}

        {subVistaPgp === "MENSUAL" && (
          <ContenedorExportable
            exportar={exportConsolidadoMensual}
            className="bg-white rounded-lg border border-[#F2C6D4] shadow-sm overflow-hidden"
          >
            <div data-tour="tabla-consolidado-mensual-pgp" className="overflow-x-auto max-h-[65vh] overflow-y-auto">
              <table className="w-full border-collapse text-xs min-w-[1200px]">
                <thead className="bg-[#F8E5EC] text-[#1B2A59] sticky top-0 z-10">
                  <tr>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">Agrupa Empresa</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-center">Tarifa</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-center">Cod. Empresa</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-left">Empresa</th>
                    <th className="border border-[#F2C6D4] px-2 py-2 text-center">Métrica</th>
                    {MESES_PGP_LABELS.map((m) => (
                      <th key={m} className="border border-[#F2C6D4] px-2 py-2 text-right whitespace-nowrap">
                        {m}
                      </th>
                    ))}
                    <th className="border border-[#F2C6D4] px-2 py-2 text-right font-bold">Total Rango</th>
                  </tr>
                </thead>
                <tbody>
                  {resumenPgp.map((row, idx) => {
                    const esPacientes = row.metrica === "Pacientes";
                    const esTotal = row.metrica === "Total";
                    const fmtVal = (val) =>
                      esPacientes
                        ? Math.round(val).toLocaleString("es-CO")
                        : `$ ${Math.round(val).toLocaleString("es-CO")}`;
                    return (
                      <tr
                        key={`${row.codempresa}-${row.metrica}-${idx}`}
                        className={esTotal ? "bg-[#FDF7F9] font-semibold" : "bg-white hover:bg-[#FCE7EF]/30"}
                      >
                        <td className="border border-[#F2C6D4] px-2 py-1.5">{row.agrupaempresa}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1.5 text-center">{row.tarifa}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1.5 text-center font-mono">{row.codempresa}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1.5">{row.empresa}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1.5 text-center">
                          {esPacientes ? (
                            <span className="inline-block px-2 py-0.5 rounded text-[10px] font-bold bg-[#1B2A59]/10 text-[#1B2A59] border border-[#1B2A59]/20">
                              Pacientes
                            </span>
                          ) : (
                            <span className="text-[#D81B60] font-semibold">Total</span>
                          )}
                        </td>
                        {MESES_PGP.map((mk) => (
                          <td key={mk} className="border border-[#F2C6D4] px-2 py-1.5 text-right font-mono">
                            {fmtVal(row[mk] || 0)}
                          </td>
                        ))}
                        <td className="border border-[#F2C6D4] px-2 py-1.5 text-right font-mono font-bold">
                          {fmtVal(row.acumulado || 0)}
                        </td>
                      </tr>
                    );
                  })}
                  {resumenPgp.length === 0 && !cargandoPgp && (
                    <tr>
                      <td colSpan={17} className="text-center py-8 text-slate-500">
                        Sin datos para el rango seleccionado.
                      </td>
                    </tr>
                  )}
                </tbody>
                {resumenPgp.length > 0 && (
                  <tfoot className="border-t-2 border-[#1B2A59] sticky bottom-0 z-10">
                    <tr className="bg-[#EEF2FF] text-[#1B2A59] font-bold border-b border-[#CBD5E1]">
                      <td colSpan={4} className="border border-[#F2C6D4] px-3 py-2.5 text-left text-xs uppercase tracking-wide">
                        Total Consolidado · Todas las Empresas
                      </td>
                      <td className="border border-[#F2C6D4] px-3 py-2.5 text-center">
                        <span className="inline-block px-2 py-0.5 rounded text-[11px] font-bold bg-[#1B2A59] text-white">
                          Pacientes
                        </span>
                      </td>
                      {MESES_KEYS.map((mesKey) => (
                        <td
                          key={`tot-pac-${mesKey}`}
                          className={`border border-[#F2C6D4] px-3 py-2.5 text-right font-mono whitespace-nowrap ${
                            mesKey === "acumulado" ? "bg-[#E0E7FF] font-extrabold" : ""
                          }`}
                        >
                          {Math.round(totalesVerticalesPgp.pacientes[mesKey] || 0).toLocaleString("es-CO")}
                        </td>
                      ))}
                    </tr>
                    <tr className="bg-[#FCE7EF] text-[#1B2A59] font-bold">
                      <td
                        colSpan={4}
                        className="border border-[#F2C6D4] px-3 py-2.5 text-left text-xs uppercase tracking-wide text-[#D81B60]"
                      >
                        Total Consolidado · Valor ($)
                      </td>
                      <td className="border border-[#F2C6D4] px-3 py-2.5 text-center">
                        <span className="inline-block px-2 py-0.5 rounded text-[11px] font-bold bg-[#D81B60] text-white">
                          Total
                        </span>
                      </td>
                      {MESES_KEYS.map((mesKey) => (
                        <td
                          key={`tot-val-${mesKey}`}
                          className={`border border-[#F2C6D4] px-3 py-2.5 text-right font-mono whitespace-nowrap ${
                            mesKey === "acumulado" ? "bg-[#F8D0E0] text-[#B81450] font-extrabold" : ""
                          }`}
                        >
                          $ {Math.round(totalesVerticalesPgp.total[mesKey] || 0).toLocaleString("es-CO")}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </ContenedorExportable>
        )}

        {subVistaPgp === "DETALLE" && (
          <section className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full max-w-xl">
                <input
                  type="text"
                  value={busquedaPaciente}
                  onChange={(e) => setBusquedaPaciente(e.target.value)}
                  placeholder="Buscar por identificación, nombres, empresa o mes (YYYY-MM)..."
                  className="w-full text-xs pl-3 pr-9 py-2 border border-[#F2C6D4] rounded-md focus:ring-2 focus:ring-[#D81B60]/20 focus:border-[#D81B60] outline-none"
                />
                {busquedaPaciente.trim() !== "" && (
                  <button
                    type="button"
                    onClick={() => setBusquedaPaciente("")}
                    title="Limpiar búsqueda"
                    aria-label="Limpiar búsqueda"
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded-full text-slate-400 hover:text-[#D81B60] hover:bg-[#FCE7EF] text-xs font-bold cursor-pointer transition"
                  >
                    ✕
                  </button>
                )}
              </div>
              {pgpOrdenTotal !== "default" && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#D81B60] bg-[#FCE7EF] border border-[#F2C6D4] rounded-full px-3 py-1.5">
                  Ordenado por Total ($):{" "}
                  {pgpOrdenTotal === "desc" ? "Mayor a menor" : "Menor a mayor"}
                  <button
                    type="button"
                    onClick={restablecerOrdenTotalDetalle}
                    title="Volver al orden original"
                    className="ml-0.5 w-5 h-5 rounded-full hover:bg-white/80 text-[#1B2A59] font-bold leading-none cursor-pointer"
                    aria-label="Restablecer orden por Total"
                  >
                    ✕
                  </button>
                </span>
              )}
            </div>
            <ContenedorExportable
              exportar={exportDetallePacientesConCarga}
              className="bg-white rounded-lg border border-[#F2C6D4] shadow-sm overflow-hidden"
            >
              <div
                data-tour="tabla-detalle-pacientes-pgp"
                className="overflow-x-auto max-h-[65vh] overflow-y-auto"
              >
                <table className="w-full border-collapse text-xs min-w-[1400px]">
                  <thead className="bg-[#F8E5EC] text-[#1B2A59] sticky top-0 z-10">
                    <tr>
                      <th className="border border-[#F2C6D4] px-2 py-2">Fecha</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Mes</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Agrupa Empresa</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Tarifa</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Cod. Empresa</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Empresa</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Fuente</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Concepto</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Identificación</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Nombres</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Agrupador</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">CIE-10 (dx1)</th>
                      <th className="border border-[#F2C6D4] px-2 py-2">Diagnóstico (dx1nom)</th>
                      <th className="border border-[#F2C6D4] px-2 py-2 text-right font-bold text-[#1B2A59] whitespace-nowrap select-none">
                        <button
                          type="button"
                          onClick={alternarOrdenTotalDetalle}
                          title={
                            pgpOrdenTotal === "default"
                              ? "Orden original · Clic para ordenar de mayor a menor ($)"
                              : pgpOrdenTotal === "desc"
                                ? "Ordenado de mayor a menor ($) · Clic para ordenar de menor a mayor ($)"
                                : "Ordenado de menor a mayor ($) · Clic para volver al orden original"
                          }
                          className={`inline-flex items-center justify-end gap-1.5 px-2 py-1 rounded-lg transition cursor-pointer ${
                            pgpOrdenTotal !== "default"
                              ? "bg-[#FCE7EF] text-[#D81B60] ring-1 ring-[#F2C6D4]"
                              : "hover:bg-white/80 text-[#1B2A59]"
                          }`}
                        >
                          <span>Total ($)</span>
                          {pgpOrdenTotal === "default" && (
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              className="w-3.5 h-3.5 text-slate-400"
                            >
                              <path
                                fillRule="evenodd"
                                d="M10 3a.75.75 0 01.55.24l3.25 3.5a.75.75 0 11-1.1 1.02L10 4.852 7.3 7.76a.75.75 0 01-1.1-1.02l3.25-3.5A.75.75 0 0110 3zm-3.76 9.2a.75.75 0 011.06.04l2.7 2.908 2.7-2.908a.75.75 0 111.1 1.02l-3.25 3.5a.75.75 0 01-1.1 0l-3.25-3.5a.75.75 0 01.04-1.06z"
                                clipRule="evenodd"
                              />
                            </svg>
                          )}
                          {pgpOrdenTotal === "desc" && (
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              className="w-3.5 h-3.5 text-[#D81B60]"
                            >
                              <path
                                fillRule="evenodd"
                                d="M10 3a.75.75 0 01.75.75v10.638l3.96-4.158a.75.75 0 111.08 1.04l-5.25 5.5a.75.75 0 01-1.08 0l-5.25-5.5a.75.75 0 111.08-1.04l3.96 4.158V3.75A.75.75 0 0110 3z"
                                clipRule="evenodd"
                              />
                            </svg>
                          )}
                          {pgpOrdenTotal === "asc" && (
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              className="w-3.5 h-3.5 text-[#D81B60]"
                            >
                              <path
                                fillRule="evenodd"
                                d="M10 17a.75.75 0 01-.75-.75V5.612L5.29 9.77a.75.75 0 01-1.08-1.04l5.25-5.5a.75.75 0 011.08 0l5.25 5.5a.75.75 0 11-1.08 1.04l-3.96-4.158V16.25A.75.75 0 0110 17z"
                                clipRule="evenodd"
                              />
                            </svg>
                          )}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {detallePacientesPagina.map((p, i) => (
                      <tr key={`${p.identificacion}-${p.fecha}-${i}`} className="hover:bg-[#FDF7F9]">
                        <td className="border border-[#F2C6D4] px-2 py-1 font-mono">{p.fecha}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1 font-mono">{p.mes}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1">{p.agrupaempresa}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1 text-center">{p.tarifa}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1 text-center font-mono">{p.codempresa}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1">{p.empresa}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1 text-center">{p.fuente}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1">
                          <button
                            type="button"
                            onClick={() => setDetalleServicioModal(p)}
                            title="Clic para ver el detalle del servicio prestado"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wide bg-white hover:bg-[#FCE7EF] text-[#D81B60] border border-[#F2C6D4] hover:border-[#D81B60] shadow-2xs transition cursor-pointer max-w-[190px]"
                          >
                            <span className="truncate">{p.concepto || "SIN CONCEPTO"}</span>
                            <svg
                              xmlns="http://www.w3.org/2000/svg"
                              viewBox="0 0 20 20"
                              fill="currentColor"
                              className="w-3.5 h-3.5 shrink-0 opacity-75"
                            >
                              <path d="M10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
                              <path
                                fillRule="evenodd"
                                d="M.664 10.59a1.651 1.651 0 010-1.186A10.004 10.004 0 0110 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0110 17c-4.257 0-7.893-2.66-9.336-6.41zM14 10a4 4 0 11-8 0 4 4 0 018 0z"
                                clipRule="evenodd"
                              />
                            </svg>
                          </button>
                        </td>
                        <td className="border border-[#F2C6D4] px-2 py-1 font-mono font-semibold">{p.identificacion}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1">{p.nombres}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1">{p.agrupador}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1 font-mono">{p.dx1}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1">{p.dx1nom}</td>
                        <td className="border border-[#F2C6D4] px-2 py-1 text-right font-mono">{formatCOP(p.total)}</td>
                      </tr>
                    ))}
                    {cargandoDetallePgp && detallePacientesPagina.length === 0 && (
                      <tr>
                        <td colSpan={14} className="text-center py-6 text-slate-500">
                          Cargando filas del detalle…
                        </td>
                      </tr>
                    )}
                    {detallePacientesPagina.length === 0 && !cargandoDetallePgp && (
                      <tr>
                        <td colSpan={14} className="text-center py-8 text-slate-500">
                          Sin registros para el filtro aplicado.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </ContenedorExportable>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#1B2A59]">
              <span>
                Mostrando{" "}
                {detallePacientesFiltrados.length === 0 ? 0 : (paginaPacientes - 1) * PAGE_SIZE_PACIENTES + 1}–
                {Math.min(paginaPacientes * PAGE_SIZE_PACIENTES, detallePacientesFiltrados.length)} de{" "}
                {detallePacientesFiltrados.length.toLocaleString("es-CO")} registros
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={paginaPacientes <= 1}
                  onClick={() => setPaginaPacientes((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded border border-[#F2C6D4] bg-white disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Anterior
                </button>
                <span className="font-semibold">
                  Pág. {paginaPacientes} / {totalPaginasPacientes}
                </span>
                <button
                  type="button"
                  disabled={paginaPacientes >= totalPaginasPacientes}
                  onClick={() => setPaginaPacientes((p) => Math.min(totalPaginasPacientes, p + 1))}
                  className="px-3 py-1.5 rounded border border-[#F2C6D4] bg-white disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                >
                  Siguiente
                </button>
              </div>
            </div>
          </section>
        )}
      </div>
    );
  };

  const alternarSidebarColapsado = () => {
    setSidebarColapsado((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("pgp_sidebar_colapsado", next ? "true" : "false");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const seleccionarVista = (vista) => {
    if (vista === "COMPARATIVO_SERVICIOS") {
      compSrvMesAutoRef.current = false;
    }
    setVistaActiva(vista);
    setSidebarMovilAbierto(false);
  };

  const irADocumentacion = () => {
    destruirGuiaActiva();
    navegarA("/documentacion");
    setSidebarMovilAbierto(false);
  };

  const expandirSidebar = () => {
    setSidebarColapsado(false);
    try {
      localStorage.setItem("pgp_sidebar_colapsado", "false");
    } catch {
      /* ignore */
    }
  };

  const sidebarMuestraTexto = sidebarMovilAbierto || !sidebarColapsado;

  const inicialesUsuario = useMemo(() => {
    const n = String(user?.nombre || "Usuario").trim();
    const parts = n.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return n.slice(0, 2).toUpperCase();
  }, [user?.nombre]);

  const esAdminPortal = user?.portal_rol === "admin" || user?.rol === "ADMIN";

  const claseItemNavSidebar = (activo) => {
    if (sidebarMuestraTexto) {
      return activo
        ? "bg-[#FCE7EF] text-[#D81B60] font-semibold rounded-xl px-3 py-2.5 flex items-center gap-3 transition-all w-full cursor-pointer"
        : "text-slate-600 hover:bg-slate-50 hover:text-[#1B2A59] font-medium rounded-xl px-3 py-2.5 flex items-center gap-3 transition-all w-full cursor-pointer group";
    }
    return activo
      ? "w-11 h-11 mx-auto bg-[#FCE7EF] text-[#D81B60] rounded-xl flex items-center justify-center transition-all cursor-pointer"
      : "w-11 h-11 mx-auto text-slate-500 hover:bg-slate-50 hover:text-[#1B2A59] rounded-xl flex items-center justify-center transition-all cursor-pointer";
  };

  const iconoSidebar = (tipo, activo) => {
    const cls = sidebarMuestraTexto
      ? `w-5 h-5 shrink-0 ${activo ? "text-[#D81B60]" : "text-slate-400 group-hover:text-[#1B2A59]"}`
      : `w-5 h-5 shrink-0 ${activo ? "text-[#D81B60]" : "text-slate-500"}`;
    switch (tipo) {
      case "file":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
            <path d="M14 2v6h6M8 13h8M8 17h8M8 9h2" />
          </svg>
        );
      case "users":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" />
          </svg>
        );
      case "chart":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M3 3v18h18M7 16v-5M12 16V8M17 16v-9" />
          </svg>
        );
      case "layers":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
          </svg>
        );
      case "calendar":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="3" y="4" width="18" height="18" rx="2" />
            <path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" />
          </svg>
        );
      case "usercog":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="9" cy="7" r="4" />
            <path d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
            <circle cx="19" cy="17" r="2" />
            <path d="M19 14v1M19 19v1M21 17h-1M17 17h-1" />
          </svg>
        );
      case "book":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M2 3h6a4 4 0 014 4v14a3 3 0 00-3-3H2zM22 3h-6a4 4 0 00-4 4v14a3 3 0 013-3h7z" />
          </svg>
        );
      case "logout":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
          </svg>
        );
      case "plus":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
        );
      case "upload":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3v12" />
          </svg>
        );
      case "save":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z" />
            <path d="M17 21v-8H7v8M7 3v5h8" />
          </svg>
        );
      case "list":
        return (
          <svg className={cls} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
          </svg>
        );
      default:
        return null;
    }
  };

  const seccionesSidebar = useMemo(() => {
    const secciones = [
      {
        titulo: "NOTA TÉCNICA",
        items: [
          {
            tipo: "vista",
            vista: "NOTA_TECNICA",
            label: "Nota Técnica",
            tooltip: "CUPS y Tarifas",
            dataTour: "tab-nota-tecnica",
            icono: "file",
          },
        ],
      },
      {
        titulo: "AUDITORÍA PGP",
        items: [
          {
            tipo: "vista",
            vista: "PACIENTES_PGP",
            label: "Datos y Pacientes",
            tooltip: "Ver Datos / Pacientes PGP",
            dataTour: "tab-pacientes-pgp",
            icono: "users",
          },
          {
            tipo: "vista",
            vista: "COMPARATIVO_PGP",
            label: "Comparativo y Alertas",
            tooltip: "Comparativo y Alertas PGP",
            dataTour: "tab-comparativo-pgp",
            icono: "chart",
          },
          {
            tipo: "vista",
            vista: "COMPARATIVO_SERVICIOS",
            label: "Servicios Específicos",
            tooltip: "Comparativo Servicios Específicos",
            dataTour: "tab-comparativo-servicios",
            icono: "layers",
          },
          {
            tipo: "vista",
            vista: "DIVISION_MENSUAL_DIA",
            label: "División Mensual / Día",
            tooltip: "División mensual, semanal y diaria vs ejecutado",
            dataTour: "tab-division-mensual",
            icono: "calendar",
          },
        ],
      },
    ];
    if (esAdmin) {
      secciones.push({
        titulo: "CONTROL DE ACCESOS",
        items: [
          {
            tipo: "vista",
            vista: "USUARIOS",
            label: "Usuarios",
            tooltip: "Gestión de Usuarios",
            dataTour: "tab-usuarios",
            icono: "usercog",
          },
        ],
      });
    }
    return secciones;
  }, [esAdmin]);

  const alternarModoGuia = () => {
    const siguiente = !modoGuiaActivo;
    if (siguiente) {
      if (sidebarColapsado) {
        setSidebarColapsado(false);
        try {
          localStorage.setItem("pgp_sidebar_colapsado", "false");
        } catch {
          /* ignore */
        }
      }
      setModoGuiaActivo(true);
      setMenuGuiaOpen(false);
      window.setTimeout(() => iniciarTourVistaActual(), 360);
    } else {
      setMenuGuiaOpen(false);
      destruirGuiaActiva();
      setModoGuiaActivo(false);
    }
  };

  const renderPanelMenuGuia = () =>
    modoGuiaActivo && menuGuiaOpen ? (
      <div className="absolute left-0 right-0 top-full mt-2 z-[55] w-[min(20rem,calc(100vw-2rem))] lg:left-full lg:right-auto lg:top-0 lg:mt-0 lg:ml-2 bg-white border border-[#F2C6D4] rounded-2xl shadow-2xl overflow-hidden text-slate-800">
        <div className="bg-[#1B2A59] px-4 py-3 text-white flex items-center justify-between">
          <div>
            <p className="text-xs font-extrabold tracking-wide uppercase text-[#F48FB1]">Documentación Interactiva</p>
            <p className="text-xs text-slate-200 mt-0.5">Elige qué parte de la app deseas explorar</p>
          </div>
          <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#D81B60] text-white">ACTIVO</span>
        </div>
        <div className="p-2.5 space-y-1.5 max-h-[50vh] overflow-y-auto overflow-x-hidden">
          <button
            type="button"
            onClick={() => {
              setMenuGuiaOpen(false);
              iniciarTourGuia("SIDEBAR", callbacksTourGuia);
            }}
            className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
          >
            <p className="text-xs font-bold text-[#1B2A59]">0. Menú lateral y contratos</p>
            <p className="text-[11px] text-slate-500">Selector, pestañas, navegación y guía.</p>
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuGuiaOpen(false);
              iniciarTourVistaActual();
            }}
            className="w-full text-left px-3 py-2 rounded-xl bg-[#FCE7EF] border border-[#F2C6D4] transition cursor-pointer"
          >
            <p className="text-xs font-extrabold text-[#D81B60]">▶ Recorrido de la vista actual</p>
            <p className="text-[11px] text-slate-600 mt-0.5">Tour contextual según la pantalla abierta.</p>
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuGuiaOpen(false);
              iniciarTourGuia("COMPLETO", {
                ...callbacksTourGuia,
                expandirPrimerAgrupador: expandirPrimerAgrupadorTour,
              });
            }}
            className="w-full text-left px-3 py-2.5 rounded-xl bg-[#FCE7EF] hover:bg-[#FAD1E1] border border-[#F2C6D4] transition cursor-pointer"
          >
            <p className="text-xs font-extrabold text-[#D81B60]">★ Recorrido Completo (Paso a Paso)</p>
            <p className="text-[11px] text-slate-600 mt-0.5">
              Explica toda la app desde contratos y creación de CUPS hasta filtros y gráficas.
            </p>
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuGuiaOpen(false);
              iniciarTourGuia("NOTA_TECNICA", {
                ...callbacksTourGuia,
                expandirPrimerAgrupador: expandirPrimerAgrupadorTour,
              });
            }}
            className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
          >
            <p className="text-xs font-bold text-[#1B2A59]">2. Nota Técnica, + CUPS y Cotizaciones</p>
            <p className="text-[11px] text-slate-500">KPIs, niveles 1/2, creación de CUPS, estado OK y observaciones.</p>
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuGuiaOpen(false);
              iniciarTourGuia("PACIENTES_PGP", callbacksTourGuia);
            }}
            className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
          >
            <p className="text-xs font-bold text-[#1B2A59]">3. Datos y Pacientes PGP</p>
            <p className="text-[11px] text-slate-500">Filtros reactivos, CUPS↔Servicio, KPIs y gráficas colapsables.</p>
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuGuiaOpen(false);
              iniciarTourGuia("COMPARATIVO_PGP", callbacksTourGuia);
            }}
            className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
          >
            <p className="text-xs font-bold text-[#1B2A59]">4. Comparativo y Alertas</p>
            <p className="text-[11px] text-slate-500">Tarjetas, alertas, agrupador buscable y matriz anual.</p>
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuGuiaOpen(false);
              iniciarTourGuia("COMPARATIVO_SERVICIOS", callbacksTourGuia);
            }}
            className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
          >
            <p className="text-xs font-bold text-[#1B2A59]">5. Servicios Específicos (CUPS)</p>
            <p className="text-[11px] text-slate-500">Filtros en línea, Top 15 y tabla paginada.</p>
          </button>
          <button
            type="button"
            onClick={() => {
              setMenuGuiaOpen(false);
              iniciarTourGuia("DIVISION_MENSUAL_DIA", callbacksTourGuia);
            }}
            className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
          >
            <p className="text-xs font-bold text-[#1B2A59]">6. División Mensual / Día</p>
            <p className="text-[11px] text-slate-500">Prorrateo ÷2, ÷4, ÷días y matriz Ene–Dic.</p>
          </button>
          {esAdmin && (
            <button
              type="button"
              onClick={() => {
                setMenuGuiaOpen(false);
                iniciarTourGuia("USUARIOS", callbacksTourGuia);
              }}
              className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
            >
              <p className="text-xs font-bold text-[#1B2A59]">7. Usuarios (Admin)</p>
              <p className="text-[11px] text-slate-500">Control de accesos intranet.</p>
            </button>
          )}
        </div>
        <div className="px-3 py-2 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">Apaga el switch para ocultar la guía</span>
          <button
            type="button"
            onClick={() => {
              setModoGuiaActivo(false);
              setMenuGuiaOpen(false);
              destruirGuiaActiva();
            }}
            className="text-[11px] font-bold text-[#D81B60] hover:underline cursor-pointer"
          >
            Desactivar
          </button>
        </div>
      </div>
    ) : null;

  const botonColapsarSidebar = (
    <button
      type="button"
      onClick={alternarSidebarColapsado}
      title={sidebarColapsado ? "Expandir menú" : "Colapsar menú"}
      className="w-8 h-8 rounded-lg border border-slate-200 bg-white hover:bg-[#FFF5F8] hover:border-[#F2C6D4] text-slate-500 hover:text-[#D81B60] flex items-center justify-center transition cursor-pointer shrink-0 text-lg leading-none font-bold"
    >
      {sidebarColapsado ? "›" : "‹"}
    </button>
  );

  const renderBloqueGestionNota = () => {
    if (sidebarMuestraTexto) {
      return (
        <div
          data-tour="bloque-gestion-nota"
          className="px-3 py-3 border-b border-slate-100 bg-slate-50/60 space-y-2.5"
        >
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-0.5">NOTA TÉCNICA ACTIVA</p>
          <select
            data-tour="selector-contrato"
            value={nota?.id_nota || ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v) cargarDetalleNota(Number(v));
            }}
            className="w-full px-2.5 py-2 text-xs font-semibold text-[#1B2A59] bg-white border border-slate-200 rounded-xl focus:outline-none focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 truncate"
          >
            <option value="" disabled>
              -- Selecciona o importa una Nota Técnica --
            </option>
            {notasList.map((n) => (
              <option key={n.id_nota} value={n.id_nota}>
                {n.consecutivo} - {n.contratante} ({n.especialidad})
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-tour="btn-nueva-pestana"
              onClick={handleNuevaPestana}
              className="px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white text-[#1B2A59] hover:border-[#D81B60] hover:text-[#D81B60] transition cursor-pointer truncate"
            >
              + Nueva Pestaña
            </button>
            <button
              type="button"
              data-tour="btn-importar-excel"
              onClick={() => importExcelInputRef.current?.click()}
              disabled={importBloqueado}
              title={
                importBloqueado
                  ? "Ya tienes una Nota Técnica activa. Haz clic en '+ Nueva Pestaña' para habilitar la importación de otro Excel."
                  : "Importar Excel (.xlsx)"
              }
              className="px-2 py-1.5 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 transition cursor-pointer truncate disabled:opacity-45 disabled:cursor-not-allowed"
            >
              Importar Excel
            </button>
          </div>
          <button
            type="button"
            data-tour="btn-guardar-cambios"
            onClick={handleSaveChanges}
            disabled={guardando || !nota}
            className="w-full py-2 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-bold text-xs shadow-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            {guardando ? "Guardando..." : "Guardar Cambios"}
          </button>
        </div>
      );
    }
    return (
      <div
        data-tour="bloque-gestion-nota"
        className="py-2.5 px-2 border-b border-slate-100 flex flex-col items-center gap-2"
      >
        <button
          type="button"
          title="Cambiar Nota Técnica"
          onClick={expandirSidebar}
          className="w-10 h-10 rounded-xl border border-slate-200 bg-white text-slate-600 hover:border-[#D81B60] hover:text-[#D81B60] flex items-center justify-center transition cursor-pointer"
        >
          {iconoSidebar("list", false)}
        </button>
        <button
          type="button"
          data-tour="btn-nueva-pestana"
          title="+ Nueva Pestaña"
          onClick={handleNuevaPestana}
          className="w-10 h-10 rounded-xl border border-slate-200 bg-white text-[#1B2A59] hover:border-[#D81B60] flex items-center justify-center transition cursor-pointer"
        >
          {iconoSidebar("plus", false)}
        </button>
        <button
          type="button"
          data-tour="btn-importar-excel"
          title="Importar Excel (.xlsx)"
          onClick={() => importExcelInputRef.current?.click()}
          disabled={importBloqueado}
          className="w-10 h-10 rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center justify-center transition cursor-pointer disabled:opacity-45"
        >
          {iconoSidebar("upload", false)}
        </button>
        <button
          type="button"
          data-tour="btn-guardar-cambios"
          title="Guardar Cambios"
          onClick={handleSaveChanges}
          disabled={guardando || !nota}
          className="w-10 h-10 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 flex items-center justify-center transition cursor-pointer disabled:opacity-50"
        >
          {iconoSidebar("save", true)}
        </button>
      </div>
    );
  };

  const renderBloqueRecursosGuia = () => (
    <div className="space-y-1.5 pt-1">
      <p
        className={
          sidebarMuestraTexto
            ? "text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-3 mb-1.5"
            : "sr-only"
        }
      >
        RECURSOS Y AYUDA
      </p>
      {!sidebarMuestraTexto && <div className="border-t border-slate-100 my-2" aria-hidden="true" />}
      <button
        type="button"
        data-tour="nav-documentacion"
        onClick={irADocumentacion}
        title="Leer Manual de Usuario y Documentación Técnica"
        className={claseItemNavSidebar(false)}
      >
        {iconoSidebar("book", false)}
        {sidebarMuestraTexto && <span className="text-sm">Documentación</span>}
      </button>
      <div ref={menuGuiaRef} className="relative">
        {sidebarMuestraTexto ? (
          <div
            data-tour="guia-interactiva-switch"
            className="px-3 py-2 rounded-xl border border-slate-200/80 bg-white flex items-center justify-between gap-2"
          >
            <button
              type="button"
              onClick={() => {
                if (!modoGuiaActivo) {
                  alternarModoGuia();
                } else {
                  setMenuGuiaOpen((prev) => !prev);
                }
              }}
              className="flex items-center gap-2 text-left flex-1 min-w-0 cursor-pointer"
              title="Abrir recorridos de la guía interactiva"
            >
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#D81B60] text-white text-[11px] font-extrabold shrink-0">
                ?
              </span>
              <span className="text-xs font-semibold text-[#1B2A59] truncate">Guía interactiva</span>
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={modoGuiaActivo}
              onClick={alternarModoGuia}
              title={modoGuiaActivo ? "Desactivar modo guía" : "Activar modo guía"}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                modoGuiaActivo ? "bg-[#D81B60]" : "bg-slate-300"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out ${
                  modoGuiaActivo ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              if (!modoGuiaActivo) {
                setModoGuiaActivo(true);
                setMenuGuiaOpen(true);
              } else {
                alternarModoGuia();
              }
            }}
            title="Activar / Desactivar Guía interactiva"
            className={`w-11 h-11 mx-auto rounded-xl flex items-center justify-center transition cursor-pointer ${
              modoGuiaActivo ? "bg-[#FCE7EF] text-[#D81B60]" : "text-slate-500 hover:bg-slate-50 hover:text-[#1B2A59]"
            }`}
          >
            <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#D81B60] text-white text-[11px] font-extrabold">
              ?
            </span>
          </button>
        )}
        {renderPanelMenuGuia()}
      </div>
    </div>
  );

  const renderAppSidebar = () => (
    <aside
      className={`fixed inset-y-0 left-0 z-40 h-screen bg-white border-r border-slate-200/90 flex flex-col transition-all duration-300 ease-in-out select-none shadow-2xl lg:sticky lg:top-0 lg:translate-x-0 lg:shadow-none lg:shrink-0 lg:z-30 ${
        sidebarMovilAbierto ? "translate-x-0 flex w-72" : "-translate-x-full hidden w-72"
      } ${sidebarColapsado ? "lg:w-[78px]" : "lg:w-72"} lg:flex`}
    >
      {sidebarMuestraTexto ? (
        <div className="px-4 py-4 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <img src={logoLiga} alt="Fundación Liga Contra el Cáncer" className="h-8 w-auto object-contain shrink-0" />
            <span className="font-bold text-sm tracking-tight text-[#1B2A59] truncate">Liga · PGP</span>
          </div>
          <div className="hidden lg:block">{botonColapsarSidebar}</div>
        </div>
      ) : (
        <div className="py-4 px-2 border-b border-slate-100 flex flex-col items-center gap-3 shrink-0">
          <img src={logoLiga} alt="Fundación Liga Contra el Cáncer" className="h-7 w-auto object-contain" />
          <div className="hidden lg:block">{botonColapsarSidebar}</div>
        </div>
      )}

      {renderBloqueGestionNota()}

      <nav
        data-tour="tabs-principales"
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-3 space-y-4"
        aria-label="Navegación principal"
      >
        {seccionesSidebar.map((seccion, idxSeccion) => (
          <div key={seccion.titulo}>
            {sidebarMuestraTexto ? (
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-3 mb-1.5">
                {seccion.titulo}
              </p>
            ) : (
              idxSeccion > 0 && <div className="border-t border-slate-100 my-2" aria-hidden="true" />
            )}
            <div className="space-y-1">
              {seccion.items.map((item) => {
                const activo = vistaActiva === item.vista;
                const iconKey = item.icono || "file";
                return (
                  <button
                    key={item.vista}
                    type="button"
                    data-tour={item.dataTour}
                    onClick={() => seleccionarVista(item.vista)}
                    title={item.tooltip}
                    className={claseItemNavSidebar(activo)}
                  >
                    {iconoSidebar(iconKey, activo)}
                    {sidebarMuestraTexto && <span className="text-sm">{item.label}</span>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {renderBloqueRecursosGuia()}
      </nav>

      <div className="border-t border-slate-100 p-3 space-y-2 shrink-0">
        {sidebarMuestraTexto ? (
          <div className="px-3 py-2 rounded-xl bg-slate-50/80 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#1B2A59] truncate">{user?.nombre || "Usuario"}</span>
            <span
              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                esAdminPortal ? "text-[#1B2A59] bg-white" : "text-[#D81B60] bg-[#FCE7EF]"
              }`}
            >
              {esAdminPortal ? "ADMIN" : user?.rol || "LECTOR"}
            </span>
          </div>
        ) : (
          <div
            className="w-9 h-9 mx-auto rounded-full bg-[#EEF2FF] text-[#1B2A59] font-bold text-xs flex items-center justify-center"
            title={`${user?.nombre || "Usuario"} (${esAdminPortal ? "ADMIN" : user?.rol || "LECTOR"})`}
          >
            {inicialesUsuario}
          </div>
        )}
        <button
          type="button"
          onClick={handleLogout}
          title="Cerrar sesión"
          className={
            sidebarMuestraTexto
              ? "w-full px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:text-[#D81B60] hover:bg-[#FFF5F8] flex items-center gap-3 transition cursor-pointer"
              : "w-11 h-11 mx-auto rounded-xl text-slate-500 hover:text-[#D81B60] hover:bg-[#FFF5F8] flex items-center justify-center transition cursor-pointer"
          }
        >
          {iconoSidebar("logout", false)}
          {sidebarMuestraTexto && <span>Cerrar sesión</span>}
        </button>
      </div>
    </aside>
  );

  if (!token) {
    return (
      <div className="min-h-screen bg-[#FDF4F6] flex items-center justify-center p-4 md:p-8 relative">
        <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
          <div className="absolute w-[500px] h-[500px] rounded-full bg-[#F8BBD0]/30 blur-3xl -top-32 -left-32" />
          <div className="absolute w-[500px] h-[500px] rounded-full bg-[#F8BBD0]/30 blur-3xl -bottom-32 -right-32" />
        </div>

        <div className="max-w-[880px] w-full bg-white rounded-3xl shadow-[0_12px_40px_rgba(216,27,96,0.08)] overflow-hidden grid grid-cols-1 md:grid-cols-2 min-h-[430px] relative z-10">
          <div className="bg-white p-10 md:p-12 flex flex-col justify-center">
            <h1 className="text-[#D81B60] font-semibold text-base mb-6">Nota Técnica PGP</h1>
            {rutaActual.startsWith("/documentacion") && (
              <p className="text-xs text-[#1B2A59] bg-[#EEF2FF] border border-[#C7D2FE] rounded-lg px-3 py-2 mb-4">
                Inicie sesión para abrir el <b>Centro de Documentación</b> en{" "}
                <code className="text-[11px]">/documentacion</code>.
              </p>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#1B2A59] mb-1.5">Usuario</label>
                <input
                  type="text"
                  required
                  value={usuarioInput}
                  onChange={(e) => setUsuarioInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm text-slate-700 placeholder-slate-400 bg-white border border-[#F2C6D4] rounded-md focus:outline-none focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 transition"
                  placeholder="Usuario"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#1B2A59] mb-1.5">Contraseña</label>
                <input
                  type="password"
                  required
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm text-slate-700 placeholder-slate-400 bg-white border border-[#F2C6D4] rounded-md focus:outline-none focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 transition"
                  placeholder="••••••••"
                />
              </div>

              {loginError && (
                <div className="p-3 bg-[#FCE7EF] border border-[#F2C6D4] text-[#B81450] text-sm rounded-md">
                  {loginError}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="mt-3 w-36 py-2.5 bg-[#D81B60] hover:bg-[#B81450] disabled:opacity-70 text-white text-xs font-semibold rounded-md shadow-sm transition cursor-pointer"
              >
                {loading ? "Validando..." : "Login"}
              </button>
            </form>
          </div>

          <div className="bg-[#FDF7F8] flex items-center justify-center p-10 border-t md:border-t-0 md:border-l border-[#F9E8EE]">
            <img
              src={logoLiga}
              alt="Fundación La Liga Ama Salvar Vidas - 50 años"
              className="max-w-[270px] w-full h-auto object-contain"
            />
          </div>
        </div>
      </div>
    );
  }

  if (rutaActual.startsWith("/documentacion")) {
    return (
      <DocumentacionPage
        onVolverApp={() => {
          navegarA("/");
        }}
        onIrASeccionApp={manejarNavegacionDesdeDocs}
      />
    );
  }

  return (
    <div className="flex min-h-screen bg-[#FDF8FA]">
      {loading && loadingMsg && (
        <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl px-8 py-6 max-w-md text-center border border-[#F2C6D4]">
            <div className="w-10 h-10 border-4 border-[#D81B60] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-sm font-semibold text-slate-800">{loadingMsg}</p>
            <p className="text-xs text-slate-500 mt-2">No cierre esta ventana hasta finalizar.</p>
          </div>
        </div>
      )}

      <input
        ref={importExcelInputRef}
        type="file"
        accept=".xlsx,.xls"
        onChange={handleImportExcel}
        disabled={importBloqueado}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      />

      {sidebarMovilAbierto && (
        <button
          type="button"
          aria-label="Cerrar menú"
          className="fixed inset-0 z-30 lg:hidden bg-slate-900/40 backdrop-blur-[1px] cursor-default"
          onClick={() => setSidebarMovilAbierto(false)}
        />
      )}

      {!sidebarMovilAbierto && (
        <button
          type="button"
          className="lg:hidden fixed top-3 left-3 z-20 w-10 h-10 rounded-xl bg-white border border-slate-200/90 shadow-md text-[#1B2A59] flex items-center justify-center cursor-pointer hover:border-[#F2C6D4] hover:bg-[#FFF5F8]"
          aria-label="Abrir menú de navegación"
          onClick={() => setSidebarMovilAbierto(true)}
        >
          <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
      )}

      {renderAppSidebar()}

      <div className="flex-1 min-w-0 flex flex-col text-slate-800">
        {!nota || !calculos ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-[#FDF8FA]">
          <div className="max-w-lg w-full bg-white border border-[#F2C6D4] rounded-2xl shadow-sm p-8 space-y-4">
            <p className="text-[#1B2A59] text-sm leading-relaxed">
              Listo para cargar una nueva Nota Técnica. Usa &quot;Importar Excel&quot; en el menú lateral o selecciona
              una nota existente en el selector del mismo menú.
            </p>
            {!importBloqueado && (
              <button
                type="button"
                onClick={() => importExcelInputRef.current?.click()}
                className="inline-block bg-[#D81B60] hover:bg-[#B81450] text-white text-xs font-semibold px-4 py-2.5 rounded-md cursor-pointer transition shadow-sm"
              >
                Seleccionar archivo Excel (.xlsx)
              </button>
            )}
            {loading && !nota && (
              <p className="text-sm text-slate-500">Cargando...</p>
            )}
          </div>
        </div>
        ) : (
        <main className="flex-1 overflow-auto p-4 space-y-4 max-w-[1600px] w-full mx-auto bg-[#FDF8FA]">
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 bg-white p-4 rounded-lg shadow-sm border border-slate-200">
            <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-xs">
              <div>
                <span className="font-bold text-slate-500 block">CONTRATANTE:</span>
                <span className="font-semibold text-slate-900">{nota.contratante}</span>
              </div>
              <div>
                <span className="font-bold text-slate-500 block">CONTRATISTA:</span>
                <span className="font-semibold text-slate-900">{nota.contratista}</span>
              </div>
              <div>
                <span className="font-bold text-slate-500 block">NIT DEL PRESTADOR:</span>
                <span className="font-semibold text-slate-900">{nota.nit_prestador}</span>
              </div>
              <div>
                <span className="font-bold text-slate-500 block">REGIONAL / DEPARTAMENTO:</span>
                <span>
                  {nota.regional} - {nota.departamento}
                </span>
              </div>
              <div>
                <span className="font-bold text-slate-500 block">MUNICIPIOS DE COBERTURA:</span>
                <span>{nota.municipios}</span>
              </div>
              <div>
                <span className="font-bold text-slate-500 block">CONSECUTIVO / VIGENCIA:</span>
                <span className="font-semibold">
                  {nota.consecutivo} ({nota.vigencia})
                </span>
              </div>
              <div>
                <span className="font-bold text-slate-500 block">ESPECIALIDAD:</span>
                <span className="font-bold text-[#D81B60]">{nota.especialidad}</span>
              </div>
              <div>
                <span className="font-bold text-slate-500 block">ÁMBITO / GRUPO ETAREO:</span>
                <span>
                  {nota.ambito} ({nota.grupo_etareo})
                </span>
              </div>
              <div>
                <span className="font-bold text-slate-500 block">RÉGIMEN:</span>
                <span>{nota.regimen}</span>
              </div>
            </div>

            <div
              data-tour="kpis-nota-tecnica"
              className="lg:col-span-5 border border-[#F2C6D4] rounded overflow-hidden"
            >
              <div className="bg-[#FCE7EF] text-[#D81B60] text-center font-bold text-xs py-1 border-b border-[#F2C6D4]">
                NOTA TECNICA
              </div>
              <div className="grid grid-cols-3 bg-[#1B2A59] text-white text-xs font-bold text-center">
                <div className="py-1.5 border-r border-white/20">POBLACION</div>
                <div className="py-1.5 border-r border-white/20">VALOR TOTAL DEL MES</div>
                <div className="py-1.5">CXU</div>
              </div>
              <div className="grid grid-cols-3 bg-white text-sm font-bold text-center border-b border-[#F2C6D4]">
                <div className="py-2 border-r border-[#F2C6D4] px-2">
                  <input
                    type="number"
                    value={nota.poblacion}
                    onChange={(e) =>
                      setNota({ ...nota, poblacion: parseInt(e.target.value || "0", 10) })
                    }
                    className="w-full text-center font-bold bg-[#FDF2F6] border border-[#F2C6D4] text-[#1B2A59] rounded px-1 py-0.5 focus:outline-none focus:border-[#D81B60]"
                  />
                </div>
                <div className="py-2 border-r border-slate-300 text-slate-900">
                  {formatCOP(calculos.valorTotalMesGlobal)}
                </div>
                <div className="py-2 text-slate-900">{formatCOP(calculos.cxuGlobal)}</div>
              </div>
              <div className="text-xs divide-y divide-slate-200 bg-slate-50">
                <div className="grid grid-cols-3 px-3 py-1">
                  <span className="font-semibold">CONTRIBUTIVO</span>
                  <span className="text-right font-mono">{formatCOP(calculos.valorContributivo)}</span>
                  <span className="text-right font-bold">
                    {Math.round((nota.pct_contributivo || 0.78) * 100)}%
                  </span>
                </div>
                <div className="grid grid-cols-3 px-3 py-1">
                  <span className="font-semibold">SUBSIDIADO</span>
                  <span className="text-right font-mono">{formatCOP(calculos.valorSubsidiado)}</span>
                  <span className="text-right font-bold">
                    {Math.round((nota.pct_subsidiado || 0.22) * 100)}%
                  </span>
                </div>
              </div>
            </div>
          </section>

          {vistaActiva === "USUARIOS" && esAdmin && renderVistaGestionUsuarios()}

          {vistaActiva === "PACIENTES_PGP" && renderVistaPacientesPgp()}

          {vistaActiva === "COMPARATIVO_PGP" && renderVistaComparativoPgp()}

          {vistaActiva === "COMPARATIVO_SERVICIOS" && renderVistaComparativoServicios()}

          {vistaActiva === "DIVISION_MENSUAL_DIA" && renderVistaDivisionMensualDia()}

          {vistaActiva === "NOTA_TECNICA" && (
          <>
          <section
            data-tour="controles-jerarquia"
            className="flex flex-wrap items-center justify-between gap-3 bg-white px-4 py-2.5 rounded-lg border border-slate-200 shadow-sm"
          >
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 mr-1">ESQUEMA EXCEL:</span>
              <button
                type="button"
                onClick={() => expandirTodos(false)}
                title="Nivel 1: Contraer todo (Solo Agrupadores)"
                className="w-7 h-7 flex items-center justify-center text-xs font-bold border border-slate-400 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
              >
                1
              </button>
              <button
                type="button"
                onClick={() => expandirTodos(true)}
                title="Nivel 2: Expandir todos los CUPS"
                className="w-7 h-7 flex items-center justify-center text-xs font-bold border border-slate-400 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer"
              >
                2
              </button>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <input
                type="text"
                value={filtroTexto}
                onChange={(e) => setFiltroTexto(e.target.value)}
                placeholder="Buscar por Agrupador, CUPS o Descripción..."
                className="text-xs px-3 py-1.5 border border-[#F2C6D4] rounded-md w-72 focus:ring-2 focus:ring-[#D81B60]/20 focus:border-[#D81B60] outline-none"
              />
              <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={soloConFrecuencia}
                  onChange={(e) => setSoloConFrecuencia(e.target.checked)}
                />
                Solo CUPS con frecuencia &gt; 0
              </label>
              <select
                value={filtroEstado}
                onChange={(e) => setFiltroEstado(e.target.value)}
                className="text-xs px-2.5 py-1.5 border border-slate-300 rounded-md bg-white text-slate-700 font-medium outline-none focus:ring-2 focus:ring-purple-500"
              >
                <option value="TODOS">Todos los registros</option>
                <option value="COTIZACIONES">Estado: Cotizaciones (Nuevos)</option>
                <option value="OK">Estado: OK (Aprobados)</option>
                <option value="NUEVOS">Todos los nuevos (Cotizaciones + OK)</option>
              </select>
            </div>
          </section>

          <ContenedorExportable
            exportar={exportNotaTecnicaTabla}
            className="bg-white rounded-lg border border-slate-300 shadow-sm overflow-hidden"
          >
            <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
              <table className="w-full border-collapse text-xs min-w-[1400px]">
                <thead className="bg-[#F8E5EC] text-[#1B2A59] sticky top-0 z-20 shadow-sm">
                  <tr>
                    <th className="sticky left-0 z-30 bg-[#F8E5EC] border border-[#F2C6D4] w-10 px-2 py-2.5 text-center">
                      +/-
                    </th>
                    <th className="sticky left-10 z-30 bg-[#F8E5EC] border border-[#F2C6D4] min-w-[260px] px-3 py-2.5 text-left">
                      Agrupador
                    </th>
                    <th className="border border-slate-300 min-w-[95px] px-2 py-2.5 text-center">Cups</th>
                    <th className="border border-slate-300 min-w-[320px] px-3 py-2.5 text-left">
                      Descripción
                    </th>
                    <th className="border border-[#F2C6D4] min-w-[130px] px-2 py-2.5 text-right bg-[#FCE7EF]/80">
                      Frecuencia anual
                    </th>
                    <th className="border border-slate-300 min-w-[110px] px-2 py-2.5 text-right">
                      Eventos año
                    </th>
                    <th className="border border-slate-300 min-w-[110px] px-2 py-2.5 text-right">
                      Evento mes
                    </th>
                    <th className="border border-slate-300 min-w-[145px] px-2 py-2.5 text-right">
                      Costo medio evento
                    </th>
                    <th className="border border-slate-300 min-w-[155px] px-2 py-2.5 text-right">
                      Costo total
                    </th>
                    <th className="border border-slate-300 min-w-[105px] px-2 py-2.5 text-right">CxU</th>
                    <th className="border border-slate-300 min-w-[230px] px-3 py-2.5 text-left">
                      Agrupador
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {calculos.agrupadores.map((agr) => {
                    const query = filtroTexto.trim().toLowerCase();
                    const detallesFiltrados = agr.detalles.filter((d) => {
                      if (soloConFrecuencia && d.frecuencia_anual <= 0) return false;
                      if (
                        filtroEstado === "COTIZACIONES" &&
                        !(
                          d.estado_contratacion === "COTIZACIONES" ||
                          d.estado_contratacion === "CONTRATACION"
                        )
                      ) {
                        return false;
                      }
                      if (filtroEstado === "OK" && d.estado_contratacion !== "OK") return false;
                      if (filtroEstado === "NUEVOS" && !d.estado_contratacion) return false;
                      if (!query) return true;
                      return (
                        agr.nombre_agrupador.toLowerCase().includes(query) ||
                        String(d.codigo_cups).toLowerCase().includes(query) ||
                        String(d.descripcion).toLowerCase().includes(query)
                      );
                    });

                    const hayFiltroActivo = query.length > 0 || filtroEstado !== "TODOS";
                    if (
                      hayFiltroActivo &&
                      detallesFiltrados.length === 0 &&
                      !(query && agr.nombre_agrupador.toLowerCase().includes(query))
                    ) {
                      return null;
                    }

                    const isExpanded =
                      !!expandedGroups[agr.id_agrupador] || query.length > 0 || filtroEstado !== "TODOS";

                    return (
                      <React.Fragment key={agr.id_agrupador}>
                        <tr className="bg-[#F4EDF2] font-bold text-[#1B2A59] hover:bg-[#FCE7EF]/70">
                          <td className="sticky left-0 z-10 bg-[#F4EDF2] border border-[#F2C6D4] text-center py-1.5">
                            <button
                              type="button"
                              onClick={() => toggleAgrupador(agr.id_agrupador)}
                              className="w-5 h-5 inline-flex items-center justify-center border border-slate-500 bg-white hover:bg-slate-200 text-slate-800 font-bold text-xs rounded cursor-pointer"
                            >
                              {isExpanded ? "−" : "+"}
                            </button>
                          </td>
                          <td className="sticky left-10 z-10 bg-[#F4EDF2] border border-[#F2C6D4] px-3 py-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span
                                onClick={() => toggleAgrupador(agr.id_agrupador)}
                                className="cursor-pointer"
                                role="presentation"
                              >
                                {agr.nombre_agrupador}{" "}
                                <span className="text-[10px] font-normal text-slate-500">
                                  ({agr.detalles.length})
                                </span>
                              </span>
                              <button
                                type="button"
                                data-tour={
                                  agr.id_agrupador === tourDetalleGuia.primerAgrId
                                    ? "btn-agregar-cups"
                                    : undefined
                                }
                                onClick={() => setModalCupsAgrId(agr.id_agrupador)}
                                title="Agregar CUPS a este agrupador"
                                className="text-[10px] px-1.5 py-0.5 bg-[#D81B60] text-white rounded hover:bg-[#B81450] cursor-pointer"
                              >
                                + CUPS
                              </button>
                            </div>
                          </td>
                          <td className="border border-slate-300 px-2 py-1.5" />
                          <td className="border border-slate-300 px-3 py-1.5" />
                          <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">
                            {formatNum(agr.totales.frecuencia_anual, 4)}
                          </td>
                          <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">
                            {formatNum(agr.totales.eventosAnio, 0)}
                          </td>
                          <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">
                            {formatNum(agr.totales.eventosMes, 2)}
                          </td>
                          <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">
                            {formatCOP(agr.totales.costo_medio_evento)}
                          </td>
                          <td className="border border-[#F2C6D4] px-2 py-1.5 text-right font-mono text-[#1B2A59]">
                            {formatCOP(agr.totales.costoTotal)}
                          </td>
                          <td className="border border-slate-300 px-2 py-1.5 text-right font-mono">
                            {formatCOP(agr.totales.cxu)}
                          </td>
                          <td className="border border-slate-300 px-3 py-1.5">{agr.nombre_agrupador}</td>
                        </tr>

                        {isExpanded &&
                          detallesFiltrados.map((det) => (
                            <tr
                              key={det.id_detalle}
                              className="bg-white hover:bg-amber-50/40 text-slate-700"
                            >
                              <td className="sticky left-0 z-10 bg-slate-50 border border-slate-200 text-center text-slate-300">
                                •
                              </td>
                              <td className="sticky left-10 z-10 bg-white border border-slate-200 px-3 py-1 text-slate-500 truncate max-w-[260px]">
                                {agr.nombre_agrupador}
                              </td>
                              <td className="border border-slate-200 px-2 py-1 text-center font-mono font-semibold text-slate-900">
                                {det.estado_contratacion ? (
                                  <input
                                    type="text"
                                    value={det.codigo_cups}
                                    onChange={(e) =>
                                      handleCellChange(
                                        agr.id_agrupador,
                                        det.id_detalle,
                                        "codigo_cups",
                                        e.target.value
                                      )
                                    }
                                    className="w-24 text-center font-mono px-1.5 py-0.5 border border-purple-200 rounded bg-purple-50/40 focus:border-purple-500 outline-none"
                                  />
                                ) : (
                                  det.codigo_cups
                                )}
                              </td>
                              <td className="border border-slate-200 px-3 py-1">
                                {det.estado_contratacion ? (
                                  <div className="flex items-center justify-between gap-2 min-w-[280px]">
                                    <input
                                      type="text"
                                      value={det.descripcion}
                                      onChange={(e) =>
                                        handleCellChange(
                                          agr.id_agrupador,
                                          det.id_detalle,
                                          "descripcion",
                                          e.target.value.toUpperCase()
                                        )
                                      }
                                      className="flex-1 min-w-0 text-xs px-1.5 py-0.5 border border-purple-200 rounded bg-purple-50/30 focus:border-purple-500 outline-none uppercase"
                                    />
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        data-tour={
                                          tourDetalleGuia.badgeDetKey ===
                                          `${agr.id_agrupador}-${det.id_detalle}`
                                            ? "badge-cotizaciones"
                                            : undefined
                                        }
                                        onClick={() =>
                                          handleToggleEstado(
                                            agr.id_agrupador,
                                            det.id_detalle,
                                            det.estado_contratacion
                                          )
                                        }
                                        className={
                                          esEstadoCotizaciones(det.estado_contratacion)
                                            ? "text-[10px] font-bold px-2 py-0.5 rounded border border-purple-300 bg-purple-100 text-purple-800 hover:bg-purple-200 cursor-pointer whitespace-nowrap"
                                            : "text-[10px] font-bold px-2 py-0.5 rounded border border-emerald-300 bg-emerald-100 text-emerald-800 hover:bg-emerald-200 cursor-pointer whitespace-nowrap"
                                        }
                                      >
                                        {esEstadoCotizaciones(det.estado_contratacion) ? "Cotizaciones" : "OK ✓"}
                                      </button>
                                      <button
                                        type="button"
                                        data-tour={
                                          tourDetalleGuia.obsDetKey ===
                                          `${agr.id_agrupador}-${det.id_detalle}`
                                            ? "btn-observacion-cups"
                                            : undefined
                                        }
                                        onClick={() =>
                                          setModalObs({
                                            idAgrupador: agr.id_agrupador,
                                            nombreAgrupador: agr.nombre_agrupador,
                                            det,
                                            textoObs: det.observacion || "",
                                            guardando: false,
                                          })
                                        }
                                        title={
                                          det.observacion
                                            ? `Observación: ${det.observacion}`
                                            : "Agregar o editar observación"
                                        }
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border transition cursor-pointer ${
                                          det.observacion && det.observacion.trim()
                                            ? "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"
                                            : "bg-slate-50 text-slate-600 border-slate-300 hover:bg-slate-100"
                                        }`}
                                      >
                                        <svg
                                          xmlns="http://www.w3.org/2000/svg"
                                          viewBox="0 0 20 20"
                                          fill="currentColor"
                                          className="w-3.5 h-3.5"
                                        >
                                          <path
                                            fillRule="evenodd"
                                            d="M3.43 2.524A41.29 41.29 0 0110 2c2.236 0 4.43.18 6.57.524 1.437.231 2.43 1.49 2.43 2.902v5.148c0 1.413-.993 2.67-2.43 2.902a41.102 41.102 0 01-3.55.414c-.28.02-.521.18-.643.413l-1.712 3.293a.75.75 0 01-1.33 0l-1.713-3.293a.783.783 0 00-.642-.413 41.108 41.108 0 01-3.55-.414C1.993 13.245 1 11.986 1 10.574V5.426c0-1.413.993-2.67 2.43-2.902z"
                                            clipRule="evenodd"
                                          />
                                        </svg>
                                        <span>Obs.</span>
                                        {det.observacion && det.observacion.trim() && (
                                          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleEliminarCupsNuevo(agr.id_agrupador, det)}
                                        title="Eliminar este CUPS nuevo"
                                        className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded border border-transparent hover:border-rose-200 transition cursor-pointer"
                                      >
                                        <svg
                                          xmlns="http://www.w3.org/2000/svg"
                                          viewBox="0 0 20 20"
                                          fill="currentColor"
                                          className="w-4 h-4"
                                        >
                                          <path
                                            fillRule="evenodd"
                                            d="M8.75 1A2.75 2.75 0 006 3.75v.443c-.795.077-1.584.176-2.365.298a.75.75 0 10.23 1.482l.149-.022.841 10.518A2.75 2.75 0 007.596 19h4.807a2.75 2.75 0 002.742-2.53l.841-10.52.149.023a.75.75 0 00.23-1.482A41.03 41.03 0 0014 4.193V3.75A2.75 2.75 0 0011.25 1h-2.5zM10 4c.84 0 1.673.025 2.5.075V3.75c0-.69-.56-1.25-1.25-1.25h-2.5c-.69 0-1.25.56-1.25 1.25v.325C8.327 4.025 9.16 4 10 4zM8.58 7.72a.75.75 0 00-1.5.06l.3 7.5a.75.75 0 101.5-.06l-.3-7.5zm4.34.06a.75.75 0 10-1.5-.06l-.3 7.5a.75.75 0 101.5.06l.3-7.5z"
                                            clipRule="evenodd"
                                          />
                                        </svg>
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  det.descripcion
                                )}
                              </td>
                              <td className="border border-slate-200 px-1.5 py-1 text-right bg-[#FDF2F6]/50">
                                <input
                                  type="number"
                                  step="0.0001"
                                  value={det.frecuencia_anual}
                                  onChange={(e) =>
                                    handleCellChange(
                                      agr.id_agrupador,
                                      det.id_detalle,
                                      "frecuencia_anual",
                                      e.target.value
                                    )
                                  }
                                  className="w-28 text-right font-mono px-1.5 py-0.5 border border-[#F2C6D4] rounded bg-[#FDF2F6]/60 focus:border-[#D81B60] outline-none"
                                />
                              </td>
                              <td className="border border-slate-200 px-2 py-1 text-right font-mono">
                                {formatNum(det.eventosAnio, 0)}
                              </td>
                              <td className="border border-slate-200 px-2 py-1 text-right font-mono">
                                {formatNum(det.eventoMes, 2)}
                              </td>
                              <td className="border border-slate-200 px-1.5 py-1 text-right">
                                <input
                                  type="number"
                                  step="1"
                                  value={Math.round(det.costo_medio_evento)}
                                  onChange={(e) =>
                                    handleCellChange(
                                      agr.id_agrupador,
                                      det.id_detalle,
                                      "costo_medio_evento",
                                      e.target.value
                                    )
                                  }
                                  className="w-32 text-right font-mono px-1.5 py-0.5 border border-slate-200 rounded bg-slate-50 focus:bg-white focus:border-blue-600 outline-none"
                                />
                              </td>
                              <td className="border border-slate-200 px-2 py-1 text-right font-mono font-medium text-slate-900">
                                {formatCOP(det.costoTotal)}
                              </td>
                              <td className="border border-slate-200 px-2 py-1 text-right font-mono">
                                {formatCOP(det.cxu)}
                              </td>
                              <td className="border border-slate-200 px-3 py-1 text-slate-500">
                                {agr.nombre_agrupador}
                              </td>
                            </tr>
                          ))}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </ContenedorExportable>
          </>
          )}
        </main>
        )}

      </div>

      {detalleServicioModal && (
        <div
          onClick={() => setDetalleServicioModal(null)}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white w-full max-w-2xl rounded-2xl border border-[#F2C6D4] shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="bg-[#1B2A59] px-6 py-4 flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-[#D81B60] text-white">
                    {detalleServicioModal.concepto || "CONCEPTO"}
                  </span>
                  <span className="text-xs text-slate-300 font-medium">{detalleServicioModal.fecha}</span>
                </div>
                <h3 className="text-base font-bold text-white mt-1">Detalle del Servicio Prestado</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetalleServicioModal(null)}
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-[#D81B60] text-white flex items-center justify-center font-bold transition cursor-pointer"
                title="Cerrar ventana"
              >
                ✕
              </button>
            </div>
            <div className="p-6 space-y-5">
              <div className="bg-[#FFF7FA] border border-[#F2C6D4] rounded-xl p-4">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="min-w-0">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#D81B60]">
                      Servicio Registrado (tmpbi1 · servicio)
                    </span>
                    {detalleServicioModal.codserv ? (
                      <p className="text-[11px] font-semibold text-slate-500 mt-0.5">
                        Código servicio (codserv):{" "}
                        <strong className="text-[#1B2A59] font-mono">{detalleServicioModal.codserv}</strong>
                      </p>
                    ) : null}
                  </div>
                  <span className="text-sm font-extrabold text-[#1B2A59] shrink-0">
                    $ {Math.round(Number(detalleServicioModal.total || 0)).toLocaleString("es-CO")}
                  </span>
                </div>
                <p className="text-sm font-bold text-slate-900 leading-relaxed whitespace-pre-wrap">
                  {detalleServicioModal.servicio || "Sin descripción de servicio registrada"}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Paciente</p>
                  <p className="font-bold text-slate-800 mt-0.5">{detalleServicioModal.nombres || "—"}</p>
                  <p className="text-slate-500 mt-0.5">
                    ID:{" "}
                    <strong className="text-slate-700">{detalleServicioModal.identificacion || "—"}</strong>
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Empresa / Régimen</p>
                  <p className="font-bold text-[#1B2A59] mt-0.5">
                    {detalleServicioModal.codempresa} · {detalleServicioModal.empresa || "—"}
                  </p>
                  <p className="text-slate-500 mt-0.5">
                    Fuente: <strong className="text-slate-700">{detalleServicioModal.fuente || "—"}</strong> ·
                    Tarifa: <strong className="text-slate-700">{detalleServicioModal.tarifa || "—"}</strong>
                  </p>
                </div>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Agrupador Principal (agrupappal)</p>
                  <p className="font-bold text-slate-800 mt-0.5">{detalleServicioModal.agrupappal || "Sin dato"}</p>
                </div>
                <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Agrupador Servicio (agrupserv1)</p>
                  <p className="font-bold text-slate-800 mt-0.5">
                    {detalleServicioModal.agrupserv1 || detalleServicioModal.agrupaserv1 || "Sin dato"}
                  </p>
                </div>
                <div className="sm:col-span-2 bg-slate-50 border border-slate-200/80 rounded-xl p-3">
                  <p className="text-[11px] font-semibold text-slate-500">Diagnóstico Principal y Agrupador CIE-10</p>
                  <p className="font-bold text-slate-800 mt-0.5">
                    <span className="text-[#D81B60] mr-1.5">{detalleServicioModal.dx1}</span>
                    {detalleServicioModal.dx1nom || "—"}
                  </p>
                  <p className="text-slate-500 mt-1">
                    Agrupador diagnóstico:{" "}
                    <strong className="text-[#1B2A59]">{detalleServicioModal.agrupador || "OTROS"}</strong>
                  </p>
                </div>
              </div>
            </div>
            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setDetalleServicioModal(null)}
                className="px-5 py-2 text-xs font-bold text-white bg-[#D81B60] hover:bg-[#B81450] rounded-lg transition cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {modalObs && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleGuardarObservacion}
            className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto"
          >
            <div className="bg-[#1B2A59] text-white px-6 py-4 flex items-center justify-between border-b-4 border-[#D81B60] rounded-t-xl">
              <h2 className="text-sm font-bold tracking-tight">Detalle y Observación del CUPS Nuevo</h2>
              <button
                type="button"
                onClick={() => setModalObs(null)}
                className="text-white/80 hover:text-white text-xl leading-none px-2 cursor-pointer"
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>
            <div className="p-6">
              <div className="bg-[#FDF7F9] border border-[#F2C6D4] rounded-lg p-4 mb-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-700">
                  <div>
                    <span className="font-bold text-[#1B2A59]">Agrupador:</span> {modalObs.nombreAgrupador}
                  </div>
                  <div>
                    <span className="font-bold text-[#1B2A59]">Estado:</span>{" "}
                    {esEstadoCotizaciones(modalObs.det.estado_contratacion) ? (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded border border-purple-300 bg-purple-100 text-purple-800">
                        Cotizaciones
                      </span>
                    ) : (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded border border-emerald-300 bg-emerald-100 text-emerald-800">
                        OK ✓
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="font-bold text-[#1B2A59]">Código CUPS:</span> {modalObs.det.codigo_cups}
                  </div>
                  <div className="sm:col-span-2">
                    <span className="font-bold text-[#1B2A59]">Descripción:</span> {modalObs.det.descripcion}
                  </div>
                  <div>
                    <span className="font-bold text-[#1B2A59]">Frecuencia Anual:</span>{" "}
                    {Number(modalObs.det.frecuencia_anual || 0).toFixed(6)}
                  </div>
                  <div>
                    <span className="font-bold text-[#1B2A59]">Eventos Año:</span>{" "}
                    {Math.round(
                      (Number(modalObs.det.frecuencia_anual) || 0) * (Number(nota?.poblacion) || 0)
                    ).toLocaleString("es-CO")}
                  </div>
                  <div>
                    <span className="font-bold text-[#1B2A59]">Evento Mes:</span>{" "}
                    {(
                      ((Number(modalObs.det.frecuencia_anual) || 0) * (Number(nota?.poblacion) || 0)) /
                      12
                    ).toFixed(2)}
                  </div>
                  <div>
                    <span className="font-bold text-[#1B2A59]">Costo Medio Evento:</span>{" "}
                    $ {Math.round(Number(modalObs.det.costo_medio_evento) || 0).toLocaleString("es-CO")}
                  </div>
                  <div>
                    <span className="font-bold text-[#1B2A59]">Costo Total:</span>{" "}
                    $ {Math.round(
                      (((Number(modalObs.det.frecuencia_anual) || 0) * (Number(nota?.poblacion) || 0)) / 12) *
                        (Number(modalObs.det.costo_medio_evento) || 0)
                    ).toLocaleString("es-CO")}
                  </div>
                  <div>
                    <span className="font-bold text-[#1B2A59]">CxU:</span>{" "}
                    $ {Math.round(
                      ((((Number(modalObs.det.frecuencia_anual) || 0) * (Number(nota?.poblacion) || 0)) / 12) *
                        (Number(modalObs.det.costo_medio_evento) || 0)) /
                        (Number(nota?.poblacion) || 1)
                    ).toLocaleString("es-CO")}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-[#1B2A59]">Observación</label>
                  <span className="text-[11px] text-slate-500">
                    {modalObs.textoObs.length} / 4000 caracteres
                  </span>
                </div>
                <textarea
                  rows={5}
                  maxLength={4000}
                  value={modalObs.textoObs}
                  onChange={(e) =>
                    setModalObs((prev) => (prev ? { ...prev, textoObs: e.target.value } : null))
                  }
                  placeholder="Ingresa aquí la observación detallada, justificación clínica o notas de cotización..."
                  className="w-full px-3.5 py-2.5 text-sm text-slate-800 border border-[#F2C6D4] rounded-lg focus:outline-none focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 resize-y"
                />
              </div>
              <div className="flex justify-end gap-2 mt-5">
                <button
                  type="button"
                  onClick={() => setModalObs(null)}
                  className="px-4 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={modalObs.guardando}
                  className="px-4 py-2 text-xs font-semibold bg-[#D81B60] hover:bg-[#B81450] disabled:opacity-60 text-white rounded-md cursor-pointer"
                >
                  {modalObs.guardando ? "Guardando..." : "Guardar Observación"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {modalCupsAgrId && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <form
            onSubmit={handleAgregarCupsSubmit}
            className="bg-white rounded-lg shadow-xl max-w-md w-full p-6 space-y-4"
          >
            <h2 className="text-base font-bold text-slate-800">Agregar Procedimiento CUPS</h2>
            <div>
              <label className="block text-xs font-bold mb-1">Código CUPS</label>
              <input
                type="text"
                required
                value={nuevoCups.codigo_cups}
                onChange={(e) => setNuevoCups({ ...nuevoCups, codigo_cups: e.target.value })}
                className="w-full border border-slate-300 rounded px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Descripción</label>
              <input
                type="text"
                required
                value={nuevoCups.descripcion}
                onChange={(e) => setNuevoCups({ ...nuevoCups, descripcion: e.target.value })}
                className="w-full border border-slate-300 rounded px-3 py-1.5 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1">Frecuencia Anual</label>
                <input
                  type="number"
                  step="0.0001"
                  value={nuevoCups.frecuencia_anual}
                  onChange={(e) => setNuevoCups({ ...nuevoCups, frecuencia_anual: e.target.value })}
                  className="w-full border border-slate-300 rounded px-3 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">Costo Medio Evento</label>
                <input
                  type="number"
                  step="1"
                  value={nuevoCups.costo_medio_evento}
                  onChange={(e) =>
                    setNuevoCups({ ...nuevoCups, costo_medio_evento: e.target.value })
                  }
                  className="w-full border border-slate-300 rounded px-3 py-1.5 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1 text-[#1B2A59]">Observación inicial (opcional)</label>
              <textarea
                rows={3}
                maxLength={4000}
                value={nuevoCups.observacion}
                onChange={(e) => setNuevoCups({ ...nuevoCups, observacion: e.target.value })}
                placeholder="Observación inicial (opcional)..."
                className="w-full border border-[#F2C6D4] rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15 resize-y"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalCupsAgrId(null)}
                className="px-4 py-1.5 text-xs font-semibold border border-slate-300 rounded cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold bg-[#D81B60] hover:bg-[#B81450] text-white rounded cursor-pointer"
              >
                Guardar CUPS
              </button>
            </div>
          </form>
        </div>
      )}

      {modoGuiaActivo && (
        <button
          type="button"
          onClick={() => setMenuGuiaOpen(true)}
          className="fixed bottom-5 right-5 z-[60] flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#1B2A59] text-white text-xs font-bold shadow-lg border border-[#D81B60]/40 hover:bg-[#24356e] transition cursor-pointer"
          title="Abrir menú de recorridos interactivos"
        >
          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-[#D81B60] text-[10px] font-extrabold">
            ?
          </span>
          Abrir Menú de Guía (?)
        </button>
      )}
    </div>
  );
}