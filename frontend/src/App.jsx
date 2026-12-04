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
import { iniciarTourGuia, destruirGuiaActiva } from "./utils/guiaInteractiva";
import DocumentacionPage from "./pages/DocumentacionPage";
import { DESTINOS_APP } from "./data/documentacionData";

const API_URL = import.meta.env.VITE_API_URL || "http://localhost:8000/api";

function readStoredToken() {
  try {
    const raw = localStorage.getItem("nt_token");
    if (!raw || raw === "null" || raw === "undefined") return "";
    return raw;
  } catch {
    return "";
  }
}

function readStoredUser() {
  try {
    const raw = localStorage.getItem("nt_user");
    if (!raw || raw === "null" || raw === "undefined") return null;
    return JSON.parse(raw);
  } catch {
    localStorage.removeItem("nt_user");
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
  const [modoGuiaActivo, setModoGuiaActivo] = useState(false);
  const [menuGuiaOpen, setMenuGuiaOpen] = useState(false);
  const menuGuiaRef = useRef(null);
  const [rutaActual, setRutaActual] = useState(() => window.location.pathname);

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
  const PGP_CLIENT_CACHE_TTL_MS = 10 * 60 * 1000;
  const [pgpConfigurado, setPgpConfigurado] = useState(true);
  const [pgpCodEmpresa, setPgpCodEmpresa] = useState("ALL");
  const [pgpAgrupappal, setPgpAgrupappal] = useState("ALL");
  const [pgpCodservInput, setPgpCodservInput] = useState("");
  const [pgpServicio, setPgpServicio] = useState("");
  const [sugerenciasServicio, setSugerenciasServicio] = useState([]);
  const [loadingSugerenciasServicio, setLoadingSugerenciasServicio] = useState(false);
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
  const [mostrarGraficasPgp, setMostrarGraficasPgp] = useState(true);
  const [rankingAgrupappalPgp, setRankingAgrupappalPgp] = useState([]);
  const [mostrarGraficaAgrupadores, setMostrarGraficaAgrupadores] = useState(true);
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
  const [subVistaComparativo, setSubVistaComparativo] = useState("DETALLE");
  const [mostrarKpisComparativo, setMostrarKpisComparativo] = useState(true);
  const [mostrarGraficaComparativo, setMostrarGraficaComparativo] = useState(true);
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
  const [compSrvAgrupadorNt, setCompSrvAgrupadorNt] = useState("ALL");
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
  const [dropdownCompSrvAgrupadorOpen, setDropdownCompSrvAgrupadorOpen] = useState(false);
  const [busquedaCompSrvAgrupador, setBusquedaCompSrvAgrupador] = useState("");
  const dropdownCompSrvAgrupadorRef = useRef(null);
  const [subVistaComparativoServicios, setSubVistaComparativoServicios] = useState("DETALLE");
  const [mostrarGraficaCompServ, setMostrarGraficaCompServ] = useState(true);
  const compSrvMesAutoRef = useRef(false);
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
      localStorage.setItem("nt_user", JSON.stringify(data));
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
    localStorage.removeItem("nt_token");
    localStorage.removeItem("nt_user");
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
    setSugerenciasServicio([]);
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
      localStorage.setItem("nt_token", data.access_token);
      localStorage.setItem("nt_user", JSON.stringify(data.user));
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

  const callbacksTourGuia = useMemo(
    () => ({
      irANotaTecnica: () => setVistaActiva("NOTA_TECNICA"),
      irAPacientesPgp: () => setVistaActiva("PACIENTES_PGP"),
      irAConsolidadoMensual: () => setSubVistaPgp("MENSUAL"),
      irADetallePacientes: () => setSubVistaPgp("DETALLE"),
      expandirPrimerAgrupador: () => {
        if (nota?.agrupadores?.length > 0) {
          const primerId = nota.agrupadores[0].id_agrupador;
          setExpandedGroups((prev) => ({ ...prev, [primerId]: true }));
        }
      },
    }),
    [nota?.agrupadores]
  );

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
    if (typeof data.pacientes_unicos_rango === "number") {
      setPacientesUnicosRango(data.pacientes_unicos_rango);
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
    codServVal = pgpCodservInput,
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
    if (!idNota) {
      setCargandoPgp(false);
      setCargandoDetallePgp(false);
      return;
    }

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
      codserv: (codServVal || "").trim(),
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
        codserv: (codServVal || "").trim(),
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
        codServVal,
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
    const serv = String(valorServicio ?? pgpServicio ?? "").trim();
    if (valorServicio !== null && valorServicio !== undefined) {
      setPgpServicio(serv);
    }
    setDropdownServicioOpen(false);
    setPaginaPacientes(1);
    cargarDatosPgp(
      nota?.id_nota,
      pgpFechaInicio,
      pgpFechaFin,
      pgpCodEmpresa,
      pgpAgrupappal,
      pgpCodservInput,
      pgpAgrupador,
      pgpDx1Input,
      pgpOrdenTotal,
      serv
    );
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
    if (token && vistaActiva === "PACIENTES_PGP" && nota?.id_nota) {
      cargarDatosPgp(
        nota.id_nota,
        pgpFechaInicio,
        pgpFechaFin,
        pgpCodEmpresa,
        pgpAgrupappal,
        pgpCodservInput,
        pgpAgrupador,
        pgpDx1Input
      );
    }
    return () => {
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
      if (dropdownCompSrvMesRef.current && !dropdownCompSrvMesRef.current.contains(event.target)) {
        setDropdownCompSrvMesOpen(false);
      }
      if (dropdownCompSrvEmpresaRef.current && !dropdownCompSrvEmpresaRef.current.contains(event.target)) {
        setDropdownCompSrvEmpresaOpen(false);
      }
      if (dropdownCompSrvEstadoRef.current && !dropdownCompSrvEstadoRef.current.contains(event.target)) {
        setDropdownCompSrvEstadoOpen(false);
      }
      if (dropdownCompSrvAgrupadorRef.current && !dropdownCompSrvAgrupadorRef.current.contains(event.target)) {
        setDropdownCompSrvAgrupadorOpen(false);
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
        setDropdownCompSrvMesOpen(false);
        setDropdownCompSrvEmpresaOpen(false);
        setDropdownCompSrvEstadoOpen(false);
        setDropdownCompSrvAgrupadorOpen(false);
        setDropdownServicioOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscapeDropdowns);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscapeDropdowns);
    };
  }, []);

  useEffect(() => {
    const q = pgpServicio.trim();
    if (!token || !nota?.id_nota || vistaActiva !== "PACIENTES_PGP") return undefined;

    if (q.length < 2) {
      setSugerenciasServicio([]);
      setLoadingSugerenciasServicio(false);
      return undefined;
    }

    setLoadingSugerenciasServicio(true);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          q,
          fecha_inicio: pgpFechaInicio,
          fecha_fin: pgpFechaFin,
          codempresa: pgpCodEmpresa || "ALL",
        });
        const res = await fetch(
          `${API_URL}/notas-tecnicas/${nota.id_nota}/pgp-servicios-sugerencias?${params.toString()}`,
          { headers: authHeaders }
        );
        if (res.status === 401) {
          handleLogout();
          return;
        }
        if (!res.ok) throw new Error("Error cargando sugerencias de servicio");
        const data = await res.json();
        const items = Array.isArray(data?.items) ? data.items : [];
        setSugerenciasServicio(items);
        if (items.length > 0) setDropdownServicioOpen(true);
      } catch (err) {
        console.error("Error sugerencias servicio PGP:", err);
        setSugerenciasServicio([]);
      } finally {
        setLoadingSugerenciasServicio(false);
      }
    }, 300);

    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pgpServicio, nota?.id_nota, pgpFechaInicio, pgpFechaFin, pgpCodEmpresa, token, vistaActiva]);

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
    const valorTotal = detallePacientesPgp.reduce((s, p) => s + (p.total || 0), 0);
    return { totalPacientesAcum, pacientesUnicos, valorTotal };
  }, [resumenPgp, detallePacientesPgp, pacientesUnicosRango]);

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

  useEffect(() => {
    if (!detalleServicioModal) return;
    const onKey = (e) => {
      if (e.key === "Escape") setDetalleServicioModal(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [detalleServicioModal]);

  const filtrosPgpPendientes = useMemo(
    () =>
      pgpFechaInicio !== pgpFiltrosAplicados.fechaInicio ||
      pgpFechaFin !== pgpFiltrosAplicados.fechaFin ||
      pgpCodEmpresa !== pgpFiltrosAplicados.codEmpresa ||
      pgpAgrupappal !== pgpFiltrosAplicados.agrupappal ||
      (pgpCodservInput || "").trim() !== (pgpFiltrosAplicados.codserv || "").trim() ||
      (pgpServicio || "").trim() !== (pgpFiltrosAplicados.servicio || "").trim() ||
      pgpAgrupador !== pgpFiltrosAplicados.agrupador ||
      (pgpDx1Input || "").trim() !== (pgpFiltrosAplicados.dx1 || "").trim(),
    [
      pgpFechaInicio,
      pgpFechaFin,
      pgpCodEmpresa,
      pgpAgrupappal,
      pgpCodservInput,
      pgpServicio,
      pgpAgrupador,
      pgpDx1Input,
      pgpFiltrosAplicados,
    ]
  );

  const aplicarFiltrosPgp = () => {
    if (!nota?.id_nota) return;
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
      pgpCodservInput,
      pgpAgrupador,
      pgpDx1Input
    );
  };

  const tieneAgrupadorSeleccionado = pgpAgrupador !== "ALL";
  const tieneDx1Escrito = pgpDx1Input.trim().length > 0;
  const tieneCodservEscrito = pgpCodservInput.trim().length > 0;
  const tieneServicioEscrito = pgpServicio.trim().length > 0;
  const hayFiltrosActivos =
    pgpCodEmpresa !== "ALL" ||
    pgpAgrupappal !== "ALL" ||
    tieneCodservEscrito ||
    tieneServicioEscrito ||
    tieneAgrupadorSeleccionado ||
    tieneDx1Escrito;

  const handleLimpiarFiltrosPgp = () => {
    setPgpCodEmpresa("ALL");
    setPgpAgrupappal("ALL");
    setBusquedaAgrupappal("");
    setPgpCodservInput("");
    setPgpServicio("");
    setSugerenciasServicio([]);
    setDropdownServicioOpen(false);
    setPgpAgrupador("ALL");
    setPgpDx1Input("");
    setBusquedaAgrupador("");
    setDropdownEmpresaOpen(false);
    setDropdownAgrupadorOpen(false);
    setDropdownAgrupappalOpen(false);
    setPaginaPacientes(1);
    setPgpOrdenTotal("default");
    if (nota?.id_nota) {
      cargarDatosPgp(nota.id_nota, pgpFechaInicio, pgpFechaFin, "ALL", "ALL", "", "ALL", "", "default");
    }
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

  const itemsComparativoVisibles = useMemo(() => {
    const items = comparativoPgp?.comparativo_items || [];
    const q = compBusqueda.trim().toLowerCase();
    return items.filter((item) => {
      if (q) {
        const blob = `${item.agrupador_nt} ${item.agrupappal_bd} ${item.clave}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      const { pactado, ejecutado } = calcCompValoresItem(item);
      const porcentaje = pactado > 0 ? (ejecutado / pactado) * 100 : ejecutado > 0 ? 100 : 0;
      if (compFiltroEstado === "SOBRECOSTO" && porcentaje <= 100) return false;
      if (compFiltroEstado === "PREVENTIVO" && (porcentaje < 85 || porcentaje > 100)) return false;
      if (compFiltroEstado === "DENTRO" && porcentaje >= 85) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comparativoPgp, compBusqueda, compFiltroEstado, compMesFiltro]);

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

  const agrupadoresNtOpciones = useMemo(() => {
    const desdeApi = Array.isArray(comparativoServicios?.agrupadores_nt)
      ? comparativoServicios.agrupadores_nt
      : [];
    if (desdeApi.length) return desdeApi;
    const s = new Set();
    (comparativoServicios?.items || []).forEach((i) => {
      if (i.agrupador_nt) s.add(i.agrupador_nt);
    });
    return [...s].sort();
  }, [comparativoServicios]);

  const agrupadoresNtFiltrados = useMemo(() => {
    const q = busquedaCompSrvAgrupador.trim().toLowerCase();
    if (!q) return agrupadoresNtOpciones;
    return agrupadoresNtOpciones.filter((a) => a.toLowerCase().includes(q));
  }, [agrupadoresNtOpciones, busquedaCompSrvAgrupador]);

  useEffect(() => {
    setPaginaCompServicios(1);
  }, [
    compSrvAnio,
    compSrvMesFiltro,
    compSrvCodEmpresa,
    compSrvAgrupadorNt,
    compSrvFiltroEstado,
    compSrvBusqueda,
    subVistaComparativoServicios,
    ordenEjecutadoServicios,
  ]);

  const serviciosComparativoPreEstado = useMemo(() => {
    const base = Array.isArray(comparativoServicios?.items) ? comparativoServicios.items : [];
    return base.filter((item) => {
      if (compSrvAgrupadorNt !== "ALL" && item.agrupador_nt !== compSrvAgrupadorNt) return false;
      const q = compSrvBusqueda.trim().toLowerCase();
      if (q) {
        const blob = `${item.codigo_cups} ${item.descripcion_nt} ${item.servicio_tmpbi1}`.toLowerCase();
        if (!blob.includes(q)) return false;
      }
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comparativoServicios, compSrvAgrupadorNt, compSrvBusqueda, compSrvMesFiltro]);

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

        <section className="bg-white border border-[#F2C6D4] rounded-xl p-5 shadow-sm space-y-3">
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
    const textoEmpresaSeleccionada =
      OPCIONES_EMPRESA_PGP.find((o) => o.value === compSrvCodEmpresa)?.label || "Todas (10243 + 10244)";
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
          <section className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Año</label>
                <input
                  type="number"
                  min={2020}
                  max={2035}
                  value={compSrvAnio}
                  onChange={(e) => {
                    compSrvMesAutoRef.current = false;
                    setCompSrvAnio(Number(e.target.value) || compSrvAnio);
                  }}
                  className="w-28 h-[40px] box-border px-3 text-sm border border-slate-300 rounded-lg focus:border-[#D81B60] outline-none"
                />
              </div>
              <div ref={dropdownCompSrvMesRef} className="relative">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Mes de análisis</label>
                <button
                  type="button"
                  onClick={() => {
                    setDropdownCompSrvMesOpen((p) => !p);
                    setDropdownCompSrvEmpresaOpen(false);
                    setDropdownCompSrvEstadoOpen(false);
                    setDropdownCompSrvAgrupadorOpen(false);
                  }}
                  className={`w-48 h-[40px] box-border px-3 text-sm bg-white border rounded-lg text-left flex items-center justify-between gap-2 cursor-pointer whitespace-nowrap ${
                    dropdownCompSrvMesOpen ? "border-[#D81B60] ring-2 ring-[#D81B60]/15" : "border-slate-300"
                  }`}
                >
                  <span className="truncate font-medium text-slate-800">
                    {COMP_MESES_OPTS.find((m) => m.value === compSrvMesFiltro)?.label || "Mes"}
                  </span>
                  <span className="text-slate-400">▾</span>
                </button>
                {dropdownCompSrvMesOpen && (
                  <div className="absolute left-0 mt-1.5 w-64 bg-white border border-[#F2C6D4] rounded-xl shadow-xl z-40 overflow-hidden">
                    <div className="p-2 border-b border-slate-100">
                      <input
                        type="text"
                        value={busquedaCompSrvMes}
                        onChange={(e) => setBusquedaCompSrvMes(e.target.value)}
                        placeholder="Buscar mes..."
                        className="w-full px-2.5 py-1.5 text-xs border border-[#D81B60] rounded-lg"
                      />
                    </div>
                    <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                      {opcionesCompSrvMesFiltradas.map((opcion) => (
                        <button
                          key={opcion.value}
                          type="button"
                          onClick={() => {
                            setCompSrvMesFiltro(opcion.value);
                            setDropdownCompSrvMesOpen(false);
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
                  </div>
                )}
              </div>
              <div ref={dropdownCompSrvEmpresaRef} className="relative">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Empresa / Régimen</label>
                <button
                  type="button"
                  onClick={() => setDropdownCompSrvEmpresaOpen((p) => !p)}
                  className="w-64 h-[40px] box-border px-3 text-sm border border-slate-300 rounded-lg text-left cursor-pointer whitespace-nowrap flex items-center gap-2"
                >
                  <span className="truncate block text-left flex-1 min-w-0" title={textoEmpresaSeleccionada}>
                    {textoEmpresaSeleccionada}
                  </span>
                  <span className="text-slate-400 shrink-0 text-xs">▾</span>
                </button>
                {dropdownCompSrvEmpresaOpen && (
                  <div className="absolute z-40 mt-1 w-80 bg-white border border-[#F2C6D4] rounded-xl shadow-xl">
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
                          compSrvCodEmpresa === opt.value ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : ""
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div ref={dropdownCompSrvAgrupadorRef} className="relative">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Agrupador NT</label>
                <button
                  type="button"
                  onClick={() => setDropdownCompSrvAgrupadorOpen((p) => !p)}
                  className="w-56 h-[40px] box-border px-3 text-sm border border-slate-300 rounded-lg text-left truncate cursor-pointer whitespace-nowrap"
                >
                  {compSrvAgrupadorNt === "ALL" ? "Todos los agrupadores" : compSrvAgrupadorNt}
                </button>
                {dropdownCompSrvAgrupadorOpen && (
                  <div className="absolute z-40 mt-1 w-72 bg-white border border-[#F2C6D4] rounded-xl shadow-xl max-h-64 overflow-y-auto">
                    <input
                      className="w-full px-2 py-1 text-xs border-b"
                      value={busquedaCompSrvAgrupador}
                      onChange={(e) => setBusquedaCompSrvAgrupador(e.target.value)}
                      placeholder="Buscar agrupador..."
                    />
                    <button
                      type="button"
                      className="w-full px-3 py-2 text-left text-xs font-bold"
                      onClick={() => {
                        setCompSrvAgrupadorNt("ALL");
                        setDropdownCompSrvAgrupadorOpen(false);
                      }}
                    >
                      Todos
                    </button>
                    {agrupadoresNtFiltrados.map((agr) => (
                      <button
                        key={agr}
                        type="button"
                        onClick={() => {
                          setCompSrvAgrupadorNt(agr);
                          setDropdownCompSrvAgrupadorOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-xs ${
                          compSrvAgrupadorNt === agr ? "bg-[#FCE7EF] text-[#D81B60] font-bold" : ""
                        }`}
                      >
                        {agr}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div ref={dropdownCompSrvEstadoRef} className="relative">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Estado</label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDropdownCompSrvEstadoOpen((p) => !p);
                      setDropdownCompSrvMesOpen(false);
                      setDropdownCompSrvEmpresaOpen(false);
                      setDropdownCompSrvAgrupadorOpen(false);
                    }}
                    className={`min-w-[14rem] h-[40px] box-border px-3 text-sm border rounded-lg text-left cursor-pointer flex items-center gap-2 whitespace-nowrap ${
                      dropdownCompSrvEstadoOpen || compSrvFiltroEstado !== "ALL"
                        ? "border-[#D81B60] ring-2 ring-[#D81B60]/15 bg-white"
                        : "border-slate-300"
                    }`}
                  >
                    {compSrvFiltroEstado !== "ALL" && estadoCompSrvSeleccionado && (
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${estadoCompSrvSeleccionado.dotClass}`}
                      />
                    )}
                    <span className="truncate font-medium text-slate-800 text-xs">
                      {estadoCompSrvSeleccionado?.label || "Estado"}
                    </span>
                  </button>
                  {compSrvFiltroEstado !== "ALL" && (
                    <button
                      type="button"
                      onClick={() => setCompSrvFiltroEstado("ALL")}
                      title="Quitar filtro de estado"
                      className="text-slate-400 hover:text-[#D81B60] text-xs font-bold px-1 cursor-pointer"
                    >
                      ✕
                    </button>
                  )}
                </div>
                {dropdownCompSrvEstadoOpen && (
                  <div className="absolute z-40 mt-1 w-80 bg-white border border-[#F2C6D4] rounded-xl shadow-xl overflow-hidden">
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
                )}
              </div>
              <div className="flex-1 min-w-[200px]">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Buscar CUPS / Servicio</label>
                <input
                  type="text"
                  value={compSrvBusqueda}
                  onChange={(e) => setCompSrvBusqueda(e.target.value)}
                  placeholder="Código CUPS, descripción NT o servicio tmpbi1..."
                  className="w-full h-[40px] box-border px-3 text-sm border border-slate-300 rounded-lg focus:border-[#D81B60] outline-none"
                />
              </div>
              <div className="flex flex-wrap gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => {
                    compSrvMesAutoRef.current = false;
                    limpiarCachePgpCliente();
                    cargarComparativoServicios(undefined, undefined, undefined, false, true);
                  }}
                  disabled={cargandoComparativoServicios}
                  className="h-[40px] px-4 text-sm font-semibold text-white bg-[#D81B60] rounded-lg disabled:opacity-60 cursor-pointer"
                >
                  {cargandoComparativoServicios ? "Actualizando..." : "Actualizar"}
                </button>
              </div>
            </div>
          </section>

          <section className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-[#1B2A59]">
                Top 15 Servicios Específicos: Pactado NT vs. Ejecutado Real ({mesLabelSrv})
              </h3>
              <button
                type="button"
                onClick={() => setMostrarGraficaCompServ((v) => !v)}
                className="px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg"
              >
                {mostrarGraficaCompServ ? "Ocultar gráfica" : "Mostrar gráfica"}
              </button>
            </div>
            {mostrarGraficaCompServ &&
              (datosGraficaCompServ.length === 0 ? (
                <p className="text-sm text-slate-400 text-center py-10">Sin datos para graficar.</p>
              ) : (
                <div className="w-full overflow-x-auto pb-2">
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
          </section>

          <div className="flex flex-wrap gap-2">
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
            <div className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white">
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
            </div>
            </div>
          ) : (
            <div className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white">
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
            </div>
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
        <section className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Año</label>
              <input
                type="number"
                min={2020}
                max={2035}
                value={compAnio}
                onChange={(e) => setCompAnio(Number(e.target.value) || compAnio)}
                className="w-28 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#D81B60] outline-none"
              />
            </div>
            <div ref={dropdownCompMesRef} className="relative">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Mes de análisis</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownCompMesOpen((prev) => !prev);
                  setDropdownCompEmpresaOpen(false);
                  setDropdownCompEstadoOpen(false);
                  setBusquedaCompMes("");
                }}
                className={`w-48 px-3 py-2 text-sm bg-white border rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownCompMesOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : compMesFiltro !== "ALL"
                      ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                      : "border-slate-300 hover:border-slate-400"
                }`}
              >
                <span className="truncate font-medium text-slate-800">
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
                <div className="absolute left-0 mt-1.5 w-64 bg-white border border-[#F2C6D4] rounded-xl shadow-xl z-40 overflow-hidden">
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

            <div ref={dropdownCompEmpresaRef} className="relative">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Empresa / Régimen</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownCompEmpresaOpen((prev) => !prev);
                  setDropdownCompMesOpen(false);
                  setDropdownCompEstadoOpen(false);
                }}
                className={`w-64 px-3 py-2 text-sm bg-white border rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownCompEmpresaOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : compCodEmpresa !== "ALL"
                      ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                      : "border-slate-300 hover:border-slate-400"
                }`}
              >
                <span className="truncate font-medium text-slate-800">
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
                <div className="absolute left-0 mt-1.5 w-80 bg-white border border-[#F2C6D4] rounded-xl shadow-xl z-40 overflow-hidden">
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

            <div ref={dropdownCompEstadoRef} className="relative">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Estado</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownCompEstadoOpen((prev) => !prev);
                  setDropdownCompMesOpen(false);
                  setDropdownCompEmpresaOpen(false);
                }}
                className={`w-52 px-3 py-2 text-sm bg-white border rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownCompEstadoOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : compFiltroEstado !== "TODOS"
                      ? "border-[#D81B60]/60 bg-[#FFF9FB]"
                      : "border-slate-300 hover:border-slate-400"
                }`}
              >
                <span className="truncate font-medium text-slate-800">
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
                <div className="absolute left-0 mt-1.5 w-64 bg-white border border-[#F2C6D4] rounded-xl shadow-xl z-40 overflow-hidden">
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
            <div className="flex-1 min-w-[200px]">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Buscar agrupador</label>
              <input
                type="text"
                value={compBusqueda}
                onChange={(e) => setCompBusqueda(e.target.value)}
                placeholder="Nombre agrupador..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:border-[#D81B60] outline-none"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:ml-auto">
              <button
                type="button"
                onClick={() => setMostrarKpisComparativo((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-[#1B2A59] border border-slate-300 transition cursor-pointer"
                title={mostrarKpisComparativo ? "Ocultar tarjetas resumen" : "Mostrar tarjetas resumen"}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className={`w-4 h-4 text-slate-500 transition-transform ${
                    mostrarKpisComparativo ? "" : "rotate-180"
                  }`}
                >
                  <path
                    fillRule="evenodd"
                    d="M14.77 12.79a.75.75 0 01-1.06-.02L10 8.832 6.29 12.77a.75.75 0 11-1.08-1.04l4.25-4.5a.75.75 0 011.08 0l4.25 4.5a.75.75 0 01-.02 1.06z"
                    clipRule="evenodd"
                  />
                </svg>
                <span>{mostrarKpisComparativo ? "Ocultar tarjetas" : "Mostrar tarjetas"}</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawerAlertasOpen(true)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer shadow-xs ${
                  alertasVisiblesCount > 0
                    ? "bg-[#FFF0F5] hover:bg-[#FCE7EF] text-[#D81B60] border border-[#F2C6D4]"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200"
                }`}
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
                  className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                    alertasVisiblesCount > 0 ? "bg-[#D81B60] text-white" : "bg-slate-300 text-slate-700"
                  }`}
                >
                  {alertasVisiblesCount}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  limpiarCachePgpCliente();
                  cargarComparativoPgp(undefined, undefined, undefined, true);
                }}
                disabled={cargandoComparativo}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#D81B60] hover:bg-[#B81450] rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {cargandoComparativo ? "Actualizando..." : "Actualizar"}
              </button>
            </div>
          </div>

          {mostrarKpisComparativo && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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

        <section className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div>
              <h3 className="text-sm font-bold text-[#1B2A59]">
                Pactado Nota Técnica vs. Ejecutado Real ({nombreMesComparativo})
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Comparación directa por agrupador entre presupuesto contractual y facturación registrada
              </p>
            </div>

            <button
              type="button"
              onClick={() => setMostrarGraficaComparativo((prev) => !prev)}
              title={mostrarGraficaComparativo ? "Ocultar gráfica comparativa" : "Mostrar gráfica comparativa"}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-[#FFF5F8] text-[#1B2A59] hover:text-[#D81B60] border border-slate-300 hover:border-[#F2C6D4] transition cursor-pointer shrink-0"
            >
              {mostrarGraficaComparativo ? (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-4 h-4 text-slate-500"
                >
                  <path
                    fillRule="evenodd"
                    d="M3.28 2.22a.75.75 0 00-1.06 1.06l14.5 14.5a.75.75 0 101.06-1.06l-1.745-1.745a10.029 10.029 0 003.3-4.38 1.651 1.651 0 000-1.185A10.004 10.004 0 009.999 3a9.956 9.956 0 00-4.744 1.194L3.28 2.22zM7.752 6.69l1.092 1.092a2.5 2.5 0 013.374 3.373l1.091 1.092a4 4 0 00-5.557-5.557z"
                    clipRule="evenodd"
                  />
                  <path d="M10.748 13.93l2.523 2.523a9.987 9.987 0 01-3.27.547c-4.258 0-7.894-2.66-9.337-6.41a1.651 1.651 0 010-1.186A10.007 10.007 0 012.839 6.02L6.07 9.252a4 4 0 004.678 4.678z" />
                </svg>
              ) : (
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 20 20"
                  fill="currentColor"
                  className="w-4 h-4 text-[#D81B60]"
                >
                  <path d="M10 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z" />
                  <path
                    fillRule="evenodd"
                    d="M.664 10.59a1.651 1.651 0 010-1.186A10.004 10.004 0 0110 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0110 17c-4.257 0-7.893-2.66-9.336-6.41zM14 10a4 4 0 11-8 0 4 4 0 018 0z"
                    clipRule="evenodd"
                  />
                </svg>
              )}
              <span>{mostrarGraficaComparativo ? "Ocultar gráfica" : "Mostrar gráfica"}</span>
            </button>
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
        </section>

        <div className="flex flex-wrap gap-2">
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
          <div className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white">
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
          </div>
        ) : (
          <div className="overflow-x-auto border border-[#F2C6D4] rounded-xl bg-white">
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
          </div>
        )}
      </div>

      {drawerAlertasOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex justify-end"
          role="presentation"
          onClick={() => setDrawerAlertasOpen(false)}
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
        </div>
      )}
    </>
    );
  };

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
        <section className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm space-y-4">
          <div
            data-tour="filtros-fechas-pgp"
            className="flex flex-wrap items-end gap-3 pb-3 border-b border-slate-100"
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
                const ini = `${anio}-01-01`;
                const fin = `${anio}-12-31`;
                setPgpFechaInicio(ini);
                setPgpFechaFin(fin);
                setPaginaPacientes(1);
                cargarDatosPgp(
                  nota.id_nota,
                  ini,
                  fin,
                  pgpCodEmpresa,
                  pgpAgrupappal,
                  pgpCodservInput,
                  pgpAgrupador,
                  pgpDx1Input
                );
              }}
              className="px-3.5 py-2 text-sm font-semibold text-[#1B2A59] bg-white hover:bg-[#FDF7F9] border border-[#F2C6D4] rounded-lg transition cursor-pointer"
            >
              Año Actual (Ene - Dic)
            </button>
          </div>
          <div className="flex flex-wrap items-end gap-3 pt-1">
            <div ref={dropdownEmpresaRef} data-tour="filtro-empresa-pgp" className="relative">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Empresa / Régimen</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownEmpresaOpen((prev) => !prev);
                  setDropdownAgrupadorOpen(false);
                  setDropdownAgrupappalOpen(false);
                }}
                className={`w-80 px-3 py-2 text-sm bg-white border rounded-lg text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  dropdownEmpresaOpen
                    ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                    : "border-slate-300 hover:border-slate-400"
                }`}
              >
                <span className="truncate font-medium text-slate-800">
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
                <div className="absolute left-0 mt-1.5 w-80 sm:w-96 bg-white border border-[#F2C6D4] rounded-xl shadow-xl z-40 overflow-hidden">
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

            <div ref={dropdownAgrupappalRef} className="relative">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Agrupador Principal</label>
              <button
                type="button"
                onClick={() => {
                  setDropdownAgrupappalOpen((prev) => !prev);
                  setDropdownEmpresaOpen(false);
                  setDropdownAgrupadorOpen(false);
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
                <div className="absolute left-0 mt-1.5 w-72 sm:w-80 bg-white border border-[#F2C6D4] rounded-xl shadow-xl z-40 overflow-hidden">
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
              <label className="block text-xs font-semibold text-slate-600 mb-1">Código Servicio (codserv)</label>
              <input
                type="text"
                value={pgpCodservInput}
                onChange={(e) => setPgpCodservInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    aplicarFiltrosPgp();
                  }
                }}
                placeholder="Ej: 890201 o 9925..."
                className={`w-56 px-3 py-2 text-sm bg-white border rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none transition ${
                  tieneCodservEscrito
                    ? "border-[#D81B60]/60 bg-[#FFF9FB] focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15"
                    : "border-slate-300 focus:border-[#D81B60] focus:ring-2 focus:ring-[#D81B60]/15"
                }`}
              />
            </div>

            <div ref={dropdownServicioRef} data-tour="filtro-servicio-pgp" className="relative min-w-[230px] flex-1 max-w-md">
              <label className="block text-xs font-semibold text-slate-600 mb-1">Servicio (tmpbi1)</label>
              <div className="relative">
                <input
                  type="text"
                  value={pgpServicio}
                  onFocus={() => {
                    if (pgpServicio.trim().length >= 2) setDropdownServicioOpen(true);
                  }}
                  onChange={(e) => {
                    setPgpServicio(e.target.value);
                    if (e.target.value.trim().length >= 2) {
                      setDropdownServicioOpen(true);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      setDropdownServicioOpen(false);
                      aplicarFiltrosPgp();
                    }
                  }}
                  placeholder="Ej: MOHS, BIOPSIA, QUIMIO..."
                  className={`w-full px-3 pr-8 py-2 text-sm bg-white border rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none transition ${
                    dropdownServicioOpen || pgpServicio.trim()
                      ? "border-[#D81B60] ring-2 ring-[#D81B60]/15"
                      : "border-slate-300 hover:border-slate-400"
                  }`}
                />
                {pgpServicio && (
                  <button
                    type="button"
                    onClick={() => {
                      setPgpServicio("");
                      setSugerenciasServicio([]);
                      setDropdownServicioOpen(false);
                    }}
                    title="Limpiar servicio"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#D81B60] text-xs font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              {dropdownServicioOpen && pgpServicio.trim().length >= 2 && (
                <div className="absolute left-0 mt-1.5 w-96 max-w-[90vw] bg-white border border-[#F2C6D4] rounded-xl shadow-xl z-40 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => cargarDatosPgpConServicio(pgpServicio.trim())}
                    className="w-full px-3.5 py-2.5 text-left text-xs bg-[#FFF5F8] hover:bg-[#FCE7EF] text-[#D81B60] font-bold border-b border-[#F2C6D4] flex items-center justify-between gap-2 transition cursor-pointer"
                  >
                    <span>
                      Filtrar todos los relacionados con «{pgpServicio.trim().toUpperCase()}»
                    </span>
                    <span className="shrink-0">↵</span>
                  </button>

                  <div className="max-h-64 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
                    {loadingSugerenciasServicio ? (
                      <div className="px-3.5 py-3 text-xs text-slate-400 text-center">
                        Buscando servicios relacionados en tmpbi1...
                      </div>
                    ) : sugerenciasServicio.length === 0 ? (
                      <div className="px-3.5 py-3 text-xs text-slate-400 text-center">
                        No se encontraron servicios con «{pgpServicio.trim()}»
                      </div>
                    ) : (
                      sugerenciasServicio.map((sug, idx) => (
                        <button
                          key={`${sug.servicio}-${idx}`}
                          type="button"
                          onClick={() => cargarDatosPgpConServicio(sug.servicio)}
                          className="w-full px-3.5 py-2.5 text-left hover:bg-[#FCE7EF]/60 transition cursor-pointer flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-800 leading-snug">{sug.servicio}</p>
                            {sug.codserv && (
                              <span className="inline-block mt-0.5 text-[11px] font-mono text-[#1B2A59] bg-[#EEF2FF] px-1.5 py-0.5 rounded">
                                codserv: {sug.codserv}
                              </span>
                            )}
                          </div>
                          <span className="shrink-0 text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                            {Number(sug.registros || 0).toLocaleString("es-CO")} reg.
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div data-tour="filtros-excluyentes-pgp" className="flex flex-wrap items-end gap-3">
            <div ref={dropdownAgrupadorRef} className="relative">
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
                <div className="absolute left-0 mt-1.5 w-80 sm:w-96 bg-white border border-[#F2C6D4] rounded-xl shadow-xl z-40 overflow-hidden">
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
                    setPaginaPacientes(1);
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
              </div>
            </div>
            </div>
            {filtrosPgpPendientes && !cargandoPgp && (
              <span className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-1 rounded-md self-center">
                Filtros pendientes — pulsa Filtrar
              </span>
            )}
            {hayFiltrosActivos && (
              <button
                type="button"
                onClick={handleLimpiarFiltrosPgp}
                disabled={cargandoPgp}
                className="px-3.5 py-2 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition cursor-pointer whitespace-nowrap disabled:opacity-60"
              >
                Limpiar Filtros
              </button>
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

        <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm">
            <p className="text-[10px] font-bold uppercase text-[#D81B60] tracking-wide">Pacientes atendidos</p>
            <p className="text-2xl font-bold text-[#1B2A59] mt-1">
              {Math.round(kpiPgp.totalPacientesAcum).toLocaleString("es-CO")}
            </p>
            <p className="text-xs text-slate-500 mt-1">Acumulado mensual (resumen)</p>
          </div>
          <div className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm">
            <p className="text-[10px] font-bold uppercase text-[#D81B60] tracking-wide">Pacientes únicos</p>
            <p className="text-2xl font-bold text-[#1B2A59] mt-1">
              {kpiPgp.pacientesUnicos.toLocaleString("es-CO")}
            </p>
            <p className="text-xs text-slate-500 mt-1">En el rango de fechas</p>
          </div>
          <div className="bg-white border border-[#F2C6D4] rounded-xl p-4 shadow-sm">
            <p className="text-[10px] font-bold uppercase text-[#D81B60] tracking-wide">Valor total PGP</p>
            <p className="text-2xl font-bold text-[#1B2A59] mt-1">{formatCOP(kpiPgp.valorTotal)}</p>
            <p className="text-xs text-slate-500 mt-1">Suma detalle tmpbi1</p>
          </div>
        </section>

        {subVistaPgp === "MENSUAL" && resumenPgp.length > 0 && (
          <section
            data-tour="graficas-mensuales-pgp"
            className="bg-white border border-[#F2C6D4] rounded-xl shadow-sm p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h3 className="text-sm font-bold text-[#1B2A59]">Gráficas del consolidado mensual</h3>
              <button
                type="button"
                onClick={() => setMostrarGraficasPgp((v) => !v)}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-[#F2C6D4] text-[#1B2A59] bg-[#FDF7F9] hover:bg-[#FCE7EF] cursor-pointer"
              >
                {mostrarGraficasPgp ? "Ocultar gráficas" : "Mostrar gráficas"}
              </button>
            </div>

            {mostrarGraficasPgp && (
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 mb-5">
                <div className="bg-white border border-slate-200/90 rounded-2xl p-5 shadow-xs">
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
                </div>

                <div className="bg-white border border-[#F2C6D4] rounded-2xl p-5 shadow-xs">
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
                </div>
              </div>
            )}
          </section>
        )}

        {subVistaPgp === "MENSUAL" && resumenPgp.length > 0 && (
          <div
            data-tour="grafica-agrupadores-pgp"
            className="w-full bg-[#FFFDFD] border border-[#F2C6D4] rounded-2xl p-5 shadow-xs mb-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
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
                className="px-3.5 py-1.5 text-xs font-semibold text-[#1B2A59] bg-white hover:bg-[#FDF7F9] border border-[#F2C6D4] rounded-lg transition cursor-pointer shrink-0"
              >
                {mostrarGraficaAgrupadores ? "Ocultar gráfica" : "Mostrar gráfica"}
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
          </div>
        )}

        {subVistaPgp === "MENSUAL" && resumenPgp.length > 0 && (
          <div
            data-tour="grafica-medicamentos-oncologicos-pgp"
            className="w-full bg-[#FFFDFD] border border-[#F2C6D4] rounded-2xl p-5 shadow-xs mb-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-[#1B2A59] border border-slate-300 transition cursor-pointer shrink-0"
                >
                  {mostrarGraficaMedOncologicos ? "Ocultar gráfica" : "Mostrar gráfica"}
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
          </div>
        )}

        {subVistaPgp === "MENSUAL" && resumenPgp.length > 0 && (
          <div
            data-tour="grafica-medicos-pgp"
            className="w-full bg-[#FFFDFD] border border-[#F2C6D4] rounded-2xl p-5 shadow-xs mb-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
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
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-white hover:bg-slate-50 text-[#1B2A59] border border-slate-300 transition cursor-pointer shrink-0"
                >
                  {mostrarGraficaMedicos ? "Ocultar gráfica" : "Mostrar gráfica"}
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
          </div>
        )}

        {subVistaPgp === "MENSUAL" && (
          <section
            data-tour="tabla-consolidado-mensual-pgp"
            className="bg-white rounded-lg border border-[#F2C6D4] shadow-sm overflow-hidden"
          >
            <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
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
          </section>
        )}

        {subVistaPgp === "DETALLE" && (
          <section data-tour="tabla-detalle-pacientes-pgp" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={busquedaPaciente}
                onChange={(e) => setBusquedaPaciente(e.target.value)}
                placeholder="Buscar por identificación, nombres, empresa o mes (YYYY-MM)..."
                className="w-full max-w-xl text-xs px-3 py-2 border border-[#F2C6D4] rounded-md focus:ring-2 focus:ring-[#D81B60]/20 focus:border-[#D81B60] outline-none"
              />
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
            <div className="bg-white rounded-lg border border-[#F2C6D4] shadow-sm overflow-hidden">
              <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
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
            </div>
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
    <div className="min-h-screen bg-[#FDF7F9] text-slate-800 flex flex-col">
      {loading && loadingMsg && (
        <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl px-8 py-6 max-w-md text-center border border-[#F2C6D4]">
            <div className="w-10 h-10 border-4 border-[#D81B60] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-sm font-semibold text-slate-800">{loadingMsg}</p>
            <p className="text-xs text-slate-500 mt-2">No cierre esta ventana hasta finalizar.</p>
          </div>
        </div>
      )}

      <header className="bg-[#1B2A59] text-white border-b-4 border-[#D81B60] px-6 py-3 flex flex-wrap items-center justify-between gap-4 shadow">
        <div className="flex items-center gap-2 flex-wrap flex-1 min-w-0">
          <div className="bg-white px-2.5 py-1 rounded-md shadow-sm shrink-0">
            <img src={logoLiga} alt="Logo" className="h-6 w-auto object-contain" />
          </div>
          <h1 className="text-lg font-bold tracking-tight shrink-0 hidden sm:block">Liga · PGP</h1>

          <select
            data-tour="selector-contrato"
            value={nota?.id_nota || ""}
            onChange={(e) => {
              const v = e.target.value;
              if (v) cargarDetalleNota(Number(v));
            }}
            className="bg-[#131F44] text-white text-sm px-3 py-1.5 rounded border border-white/20 outline-none max-w-[280px] min-w-[200px]"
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

          <button
            type="button"
            data-tour="btn-nueva-pestana"
            onClick={handleNuevaPestana}
            className="bg-white/15 hover:bg-white/25 text-white border border-white/25 text-xs font-semibold px-3 py-2 rounded transition cursor-pointer shrink-0"
          >
            + Nueva Pestaña
          </button>

          <label
            data-tour="btn-importar-excel"
            className={
              importBloqueado
                ? "text-white text-xs font-semibold px-3 py-2 rounded transition opacity-45 cursor-not-allowed pointer-events-none bg-emerald-700/60 shrink-0"
                : "bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-3 py-2 rounded cursor-pointer transition shrink-0"
            }
            title={
              importBloqueado
                ? "Ya tienes una Nota Técnica activa. Haz clic en '+ Nueva Pestaña' para habilitar la importación de otro Excel."
                : undefined
            }
          >
            Importar Excel (.xlsx)
            <input
              type="file"
              accept=".xlsx"
              onChange={handleImportExcel}
              disabled={importBloqueado}
              className="hidden"
            />
          </label>

          {nota && (
            <button
              type="button"
              data-tour="btn-guardar-cambios"
              onClick={handleSaveChanges}
              disabled={guardando}
              className="bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-bold px-3 py-2 rounded transition cursor-pointer shrink-0"
            >
              {guardando ? "Guardando..." : "Guardar Cambios"}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            destruirGuiaActiva();
            navegarA("/documentacion");
          }}
          title="Leer Manual de Usuario y Documentación Técnica (/documentacion)"
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-[#D81B60] border border-white/20 hover:border-[#F48FB1] text-white text-xs font-semibold transition cursor-pointer shrink-0"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="w-4 h-4 shrink-0"
          >
            <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" />
            <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" />
          </svg>
          <span className="hidden md:inline">Documentación</span>
        </button>

        <div ref={menuGuiaRef} className="relative ml-auto mr-3">
          <div
            className={`flex items-center gap-2.5 px-3 py-1.5 rounded-lg border transition ${
              modoGuiaActivo
                ? "bg-[#D81B60]/20 border-[#F48FB1] text-white"
                : "bg-white/10 border-white/20 text-slate-200 hover:bg-white/15"
            }`}
          >
            <button
              type="button"
              onClick={() => {
                if (!modoGuiaActivo) {
                  setModoGuiaActivo(true);
                  setMenuGuiaOpen(true);
                } else {
                  setMenuGuiaOpen((prev) => !prev);
                }
              }}
              className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer"
              title="Activar o abrir la guía interactiva paso a paso"
            >
              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#D81B60] text-white text-[10px] font-extrabold">
                ?
              </span>
              <span>Guía</span>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={modoGuiaActivo}
              onClick={() => {
                const siguiente = !modoGuiaActivo;
                setModoGuiaActivo(siguiente);
                if (siguiente) {
                  setMenuGuiaOpen(true);
                } else {
                  setMenuGuiaOpen(false);
                  destruirGuiaActiva();
                }
              }}
              title={modoGuiaActivo ? "Desactivar modo guía" : "Activar modo guía"}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                modoGuiaActivo ? "bg-[#D81B60]" : "bg-slate-500/70"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out ${
                  modoGuiaActivo ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          {modoGuiaActivo && menuGuiaOpen && (
            <div className="absolute right-0 mt-2 w-80 bg-white border border-[#F2C6D4] rounded-2xl shadow-2xl z-50 overflow-hidden text-slate-800">
              <div className="bg-[#1B2A59] px-4 py-3 text-white flex items-center justify-between">
                <div>
                  <p className="text-xs font-extrabold tracking-wide uppercase text-[#F48FB1]">
                    Documentación Interactiva
                  </p>
                  <p className="text-xs text-slate-200 mt-0.5">Elige qué parte de la app deseas explorar</p>
                </div>
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#D81B60] text-white">
                  ACTIVO
                </span>
              </div>

              <div className="p-2.5 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMenuGuiaOpen(false);
                    iniciarTourGuia("COMPLETO", {
                      irANotaTecnica: () => setVistaActiva("NOTA_TECNICA"),
                      irAPacientesPgp: () => setVistaActiva("PACIENTES_PGP"),
                      irAConsolidadoMensual: () => setSubVistaPgp("MENSUAL"),
                      irADetallePacientes: () => setSubVistaPgp("DETALLE"),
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
                    iniciarTourGuia("HEADER");
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
                >
                  <p className="text-xs font-bold text-[#1B2A59]">1. Barra Superior, Contratos y Excel</p>
                  <p className="text-[11px] text-slate-500">Cambio de EPS, nuevas pestañas, importación y guardado.</p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMenuGuiaOpen(false);
                    iniciarTourGuia("NOTA_TECNICA", {
                      irANotaTecnica: () => setVistaActiva("NOTA_TECNICA"),
                      expandirPrimerAgrupador: expandirPrimerAgrupadorTour,
                    });
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
                >
                  <p className="text-xs font-bold text-[#1B2A59]">2. Nota Técnica, + CUPS y Cotizaciones</p>
                  <p className="text-[11px] text-slate-500">
                    KPIs, niveles 1/2, creación de CUPS, estado OK y observaciones.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMenuGuiaOpen(false);
                    iniciarTourGuia("PACIENTES_PGP", {
                      irAPacientesPgp: () => setVistaActiva("PACIENTES_PGP"),
                      irAConsolidadoMensual: () => setSubVistaPgp("MENSUAL"),
                      irADetallePacientes: () => setSubVistaPgp("DETALLE"),
                    });
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-50 border border-transparent hover:border-slate-200 transition cursor-pointer"
                >
                  <p className="text-xs font-bold text-[#1B2A59]">3. Filtros PGP, CIE-10 y Gráficas</p>
                  <p className="text-[11px] text-slate-500">
                    Fechas, filtros excluyentes, consolidado mensual y ranking.
                  </p>
                </button>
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
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <span className="text-xs text-white/85 flex items-center gap-1.5 flex-wrap">
            <span>{user?.nombre}</span>
            {(user?.portal_rol === "admin" || user?.rol === "ADMIN") && (
              <span className="px-2 py-0.5 rounded bg-white/20 text-[10px] font-bold uppercase tracking-wide text-amber-100">
                ADMIN
              </span>
            )}
            {user?.rol && user?.portal_rol !== "admin" && user?.rol !== "ADMIN" && (
              <span className="px-2 py-0.5 rounded bg-white/15 text-[10px] font-semibold uppercase tracking-wide">
                {user.rol}
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={handleLogout}
            className="text-xs bg-red-600/80 hover:bg-red-600 px-2.5 py-1.5 rounded cursor-pointer"
          >
            Salir
          </button>
        </div>
      </header>

      {!nota || !calculos ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
          <div className="max-w-lg w-full bg-white border border-[#F2C6D4] rounded-2xl shadow-sm p-8 space-y-4">
            <p className="text-[#1B2A59] text-sm leading-relaxed">
              Listo para cargar una nueva Nota Técnica. Usa el botón &quot;Importar Excel (.xlsx)&quot; en la barra
              superior o selecciona una nota existente en el listado.
            </p>
            {!importBloqueado && (
              <label className="inline-block bg-[#D81B60] hover:bg-[#B81450] text-white text-xs font-semibold px-4 py-2.5 rounded-md cursor-pointer transition shadow-sm">
                Seleccionar archivo Excel (.xlsx)
                <input type="file" accept=".xlsx" onChange={handleImportExcel} className="hidden" />
              </label>
            )}
            {loading && !nota && (
              <p className="text-sm text-slate-500">Cargando...</p>
            )}
          </div>
        </div>
      ) : (
        <main className="p-4 space-y-4 max-w-[1600px] w-full mx-auto">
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

          <section
            data-tour="tabs-principales"
            className="flex flex-wrap gap-2 bg-white border border-[#F2C6D4] rounded-lg px-4 py-3 shadow-sm"
          >
            <button
              type="button"
              onClick={() => setVistaActiva("NOTA_TECNICA")}
              className={
                vistaActiva === "NOTA_TECNICA"
                  ? "text-xs font-semibold px-4 py-2 rounded-lg bg-[#D81B60] text-white cursor-pointer"
                  : "text-xs font-semibold px-4 py-2 rounded-lg bg-[#FCE7EF] text-[#1B2A59] border border-[#F2C6D4] hover:bg-[#FDF7F9] cursor-pointer"
              }
            >
              Nota Técnica (CUPS y Tarifas)
            </button>
            <button
              type="button"
              data-tour="tab-pacientes-pgp"
              onClick={() => setVistaActiva("PACIENTES_PGP")}
              className={
                vistaActiva === "PACIENTES_PGP"
                  ? "text-xs font-semibold px-4 py-2 rounded-lg bg-[#D81B60] text-white cursor-pointer"
                  : "text-xs font-semibold px-4 py-2 rounded-lg bg-[#FCE7EF] text-[#1B2A59] border border-[#F2C6D4] hover:bg-[#FDF7F9] cursor-pointer"
              }
            >
              Ver Datos / Pacientes PGP · {nota.contratante}
            </button>
            <button
              type="button"
              onClick={() => setVistaActiva("COMPARATIVO_PGP")}
              className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-2 cursor-pointer ${
                vistaActiva === "COMPARATIVO_PGP"
                  ? "bg-[#D81B60] text-white shadow-md shadow-[#D81B60]/20"
                  : "bg-[#FCE7EF] text-[#1B2A59] hover:bg-[#F8D0E0]"
              }`}
            >
              <span>Comparativo y Alertas PGP</span>
            </button>
            <button
              type="button"
              onClick={() => {
                compSrvMesAutoRef.current = false;
                setVistaActiva("COMPARATIVO_SERVICIOS");
              }}
              className={`px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition flex items-center gap-2 cursor-pointer ${
                vistaActiva === "COMPARATIVO_SERVICIOS"
                  ? "bg-[#D81B60] text-white shadow-md shadow-[#D81B60]/20"
                  : "bg-[#FCE7EF] text-[#1B2A59] hover:bg-[#F8D0E0]"
              }`}
            >
              <span>Comparativo Servicios Específicos</span>
            </button>
            {esAdmin && (
              <button
                type="button"
                onClick={() => setVistaActiva("USUARIOS")}
                className={
                  vistaActiva === "USUARIOS"
                    ? "text-xs font-semibold px-4 py-2 rounded-lg bg-[#D81B60] text-white cursor-pointer"
                    : "text-xs font-semibold px-4 py-2 rounded-lg bg-[#FCE7EF] text-[#1B2A59] border border-[#F2C6D4] hover:bg-[#FDF7F9] cursor-pointer"
                }
              >
                Gestión de Usuarios
              </button>
            )}
          </section>

          {vistaActiva === "USUARIOS" && esAdmin && renderVistaGestionUsuarios()}

          {vistaActiva === "PACIENTES_PGP" && renderVistaPacientesPgp()}

          {vistaActiva === "COMPARATIVO_PGP" && renderVistaComparativoPgp()}

          {vistaActiva === "COMPARATIVO_SERVICIOS" && renderVistaComparativoServicios()}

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

          <section className="bg-white rounded-lg border border-slate-300 shadow-sm overflow-hidden">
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
          </section>
          </>
          )}
        </main>
      )}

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