import { driver } from "driver.js";
import "driver.js/dist/driver.css";

let activeDriver = null;

export function destruirGuiaActiva() {
  if (activeDriver) {
    try {
      activeDriver.destroy();
    } catch (_) {
      /* ignore */
    }
    activeDriver = null;
  }
}

function elementoTourVisible(selector) {
  if (!selector) return true;
  const el = document.querySelector(selector);
  if (!el) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  if (el.offsetParent !== null) return true;
  return style.position === "fixed" || style.position === "sticky";
}

function filtrarPasosVisibles(steps) {
  return steps.filter((s) => !s.element || elementoTourVisible(s.element));
}

export function tourTipoDesdeVista(vista) {
  switch (vista) {
    case "NOTA_TECNICA":
      return "NOTA_TECNICA";
    case "PACIENTES_PGP":
      return "PACIENTES_PGP";
    case "COMPARATIVO_PGP":
      return "COMPARATIVO_PGP";
    case "COMPARATIVO_SERVICIOS":
      return "COMPARATIVO_SERVICIOS";
    case "DIVISION_MENSUAL_DIA":
      return "DIVISION_MENSUAL_DIA";
    case "USUARIOS":
      return "USUARIOS";
    default:
      return "SIDEBAR";
  }
}

export function iniciarTourGuia(tipoTour, callbacks = {}) {
  const {
    irANotaTecnica,
    irAPacientesPgp,
    irAConsolidadoMensual,
    irADetallePacientes,
    irAComparativoPgp,
    irAComparativoServicios,
    irADivisionMensual,
    irAMatrizDivision,
    irAUsuarios,
    expandirPrimerAgrupador,
    esAdmin = false,
    onTourFinish,
  } = callbacks;

  destruirGuiaActiva();

  const crearDriver = (steps) => {
    const stepsValidos = filtrarPasosVisibles(steps);
    if (stepsValidos.length === 0) {
      if (onTourFinish) onTourFinish();
      return null;
    }
    const d = driver({
      showProgress: true,
      progressText: "Paso {{current}} de {{total}}",
      nextBtnText: "Siguiente →",
      prevBtnText: "← Anterior",
      doneBtnText: "¡Finalizar!",
      allowClose: true,
      animate: true,
      smoothScroll: true,
      overlayColor: "#1B2A59",
      overlayOpacity: 0.58,
      stagePadding: 8,
      stageRadius: 10,
      popoverClass: "liga-driver-popover",
      onDestroyed: () => {
        activeDriver = null;
        if (onTourFinish) onTourFinish();
      },
      steps: stepsValidos,
    });
    activeDriver = d;
    d.drive();
    return d;
  };

  const pasoNav = (selector, titulo, descripcion, side = "right") => ({
    element: selector,
    popover: { title: titulo, description: descripcion, side, align: "start" },
  });

  const pasosGestionContrato = [
    pasoNav(
      '[data-tour="bloque-gestion-nota"]',
      "Nota Técnica activa",
      "Selector de contrato, <b>+ Nueva Pestaña</b>, <b>Importar Excel</b> y <b>Guardar Cambios</b> viven en el menú lateral (ya no en la barra superior)."
    ),
    pasoNav(
      '[data-tour="selector-contrato"]',
      "Selector de Contrato / EPS",
      "Elige la Nota Técnica activa. Al cambiar se cargan agrupadores, tarifas y datos PGP del contrato."
    ),
    pasoNav(
      '[data-tour="btn-nueva-pestana"]',
      "+ Nueva Pestaña",
      "Crea otra nota sin borrar las existentes. Necesario antes de importar un Excel distinto si ya hay una nota cargada."
    ),
    pasoNav(
      '[data-tour="btn-importar-excel"]',
      "Importar Excel",
      "Carga la plantilla oficial <code>.xlsx</code> hacia tablas <code>NT_*</code>."
    ),
    pasoNav(
      '[data-tour="btn-guardar-cambios"]',
      "Guardar Cambios",
      "Persiste en Oracle población, CUPS, frecuencias, estados y observaciones.",
      "bottom"
    ),
  ];

  const pasosNavSidebar = [
    pasoNav(
      '[data-tour="tabs-principales"]',
      "Navegación AUDITORÍA PGP",
      "Accede a <b>Datos y Pacientes</b>, <b>Comparativo y Alertas</b>, <b>Servicios Específicos</b> y la nueva <b>División Mensual / Día</b>.",
      "right"
    ),
    pasoNav(
      '[data-tour="tab-nota-tecnica"]',
      "Nota Técnica",
      "Presupuesto contractual, agrupadores editables y cotizaciones CUPS."
    ),
    pasoNav(
      '[data-tour="tab-pacientes-pgp"]',
      "Datos y Pacientes",
      "Ejecución real en <code>tmpbi1</code>, filtros reactivos y gráficas colapsables."
    ),
    pasoNav(
      '[data-tour="tab-comparativo-pgp"]',
      "Comparativo y Alertas",
      "Techo mensual pactado vs. ejecutado por agrupador y bandejas de alertas."
    ),
    pasoNav(
      '[data-tour="tab-comparativo-servicios"]',
      "Servicios Específicos",
      "Cruce CUPS de la NT contra facturación real, con filtros en una línea."
    ),
    pasoNav(
      '[data-tour="tab-division-mensual"]',
      "División Mensual / Día",
      "Prorrateo quincenal (÷2), semanal (÷4) y diario (÷ días del mes) vs. ejecutado."
    ),
    pasoNav(
      '[data-tour="nav-documentacion"]',
      "Documentación",
      "Manual de usuario y referencia técnica con enlaces profundos a cada módulo.",
      "top"
    ),
    pasoNav(
      '[data-tour="guia-interactiva-switch"]',
      "Guía interactiva",
      "Al activar el interruptor se inicia un recorrido sobre la <b>vista actual</b>. Al cerrar o finalizar, la guía se apaga para que puedas reactivarla cuando quieras.",
      "top"
    ),
  ];

  const pasosNavAdmin = esAdmin
    ? [
        pasoNav(
          '[data-tour="tab-usuarios"]',
          "Control de Accesos (solo Admin)",
          "Gestión de cuentas intranet, roles <b>Administrador</b> y <b>Lector</b>."
        ),
      ]
    : [];

  const pasosSidebar = [...pasosGestionContrato, ...pasosNavSidebar, ...pasosNavAdmin];

  const pasosNotaTecnica = [
    pasoNav(
      '[data-tour="kpis-nota-tecnica"]',
      "Indicadores del contrato",
      "<b>Población</b>, <b>Valor Total del Mes</b>, <b>CXU</b> y reparto <b>Contributivo / Subsidiado</b> (sin sumar cotizaciones pendientes)."
    ),
    pasoNav(
      '[data-tour="controles-jerarquia"]',
      "Niveles 1 / 2 y + / −",
      "Colapsa o expande agrupadores y CUPS como en Excel.",
      "bottom"
    ),
    pasoNav(
      '[data-tour="btn-agregar-cups"]',
      "Agregar CUPS",
      "Nuevos procedimientos nacen en estado <b>COTIZACIONES</b>.",
      "left"
    ),
    pasoNav(
      '[data-tour="badge-cotizaciones"]',
      "COTIZACIONES ↔ OK",
      "Aprueba a <b>OK</b> para que cuenten en KPIs globales al guardar.",
      "top"
    ),
    pasoNav(
      '[data-tour="btn-observacion-cups"]',
      "Observaciones",
      "Documenta justificaciones por procedimiento (hasta 4000 caracteres).",
      "left"
    ),
  ];

  const pasosPacientesPgp = [
    pasoNav(
      '[data-tour="filtros-fechas-pgp"]',
      "Rango de fechas",
      "Ajusta inicio/fin o usa el atajo de año completo. Los cambios aplican en vivo al consolidado y detalle."
    ),
    pasoNav(
      '[data-tour="filtro-empresa-pgp"]',
      "Empresa / Régimen",
      "10243 Contributivo, 10244 Subsidiado o ambas."
    ),
    pasoNav(
      '[data-tour="filtro-servicio-pgp"]',
      "Servicio (tmpbi1) ↔ CUPS",
      "Desplegable buscable: al elegir un <b>Servicio</b> se autocompleta su <b>Código CUPS</b> cuando es único. Al digitar un <b>CUPS</b> se selecciona el servicio asociado."
    ),
    pasoNav(
      '[data-tour="filtro-codserv-pgp"]',
      "Código CUPS",
      "Búsqueda por código con vínculo bidireccional al campo Servicio."
    ),
    pasoNav(
      '[data-tour="filtros-excluyentes-pgp"]',
      "Agrupador o CIE-10 (dx1)",
      "Filtros diagnósticos excluyentes entre sí. Usa <b>Limpiar</b> para cambiar de criterio."
    ),
    pasoNav(
      '[data-tour="kpis-pacientes-pgp"]',
      "KPIs inmediatos",
      "<b>Pacientes atendidos</b>, <b>Pacientes activos</b> en el rango y <b>Valor total PGP</b> se recalculan al instante con los filtros."
    ),
    pasoNav(
      '[data-tour="subvistas-pgp"]',
      "Consolidado vs. detalle",
      "Dos sub-pestañas sincronizadas con los mismos filtros."
    ),
    pasoNav(
      '[data-tour="btn-toggle-graficas-pgp"]',
      "Mostrar gráficas (pulso magenta)",
      "Las gráficas inician <b>cerradas</b> para priorizar tablas. Pulsa aquí para desplegarlas.",
      "left"
    ),
    pasoNav(
      '[data-tour="tabla-consolidado-mensual-pgp"]',
      "Consolidado mensual Ene–Dic",
      "Matriz por empresa, pacientes y valores mensuales."
    ),
    pasoNav(
      '[data-tour="tabla-detalle-pacientes-pgp"]',
      "Detalle paciente a paciente",
      "Registro paginado con dx1, agrupador y valor.",
      "top"
    ),
  ];

  const pasosComparativoPgp = [
    pasoNav(
      '[data-tour="comp-kpis-toggle"]',
      "Mostrar tarjetas",
      "KPI resumen colapsable con animación magenta. Prioriza espacio para tablas.",
      "bottom"
    ),
    pasoNav(
      '[data-tour="comp-alertas-btn"]',
      "Ver Alertas PGP",
      "Bandeja de sobrecostos críticos y alertas preventivas del año."
    ),
    pasoNav(
      '[data-tour="comp-actualizar-btn"]',
      "Actualizar comparativo",
      "Refresca ejecutado desde caché rápido / tmpbi1."
    ),
    pasoNav(
      '[data-tour="comp-filtros-bar"]',
      "Filtros del comparativo",
      "Año, mes de análisis, empresa y búsqueda textual reactiva."
    ),
    pasoNav(
      '[data-tour="comp-filtro-agrupador"]',
      "Agrupador (buscable)",
      "Filtra el comparativo por agrupador NT exacto con flecha animada."
    ),
    pasoNav(
      '[data-tour="comp-grafica-toggle"]',
      "Gráfica Pactado vs. Ejecutado",
      "Colapsable; compara techo mensual y real por agrupador.",
      "top"
    ),
    pasoNav(
      '[data-tour="comp-subvistas"]',
      "Detalle del mes y matriz anual",
      "Pestañas <b>1. Comparativo Detallado</b> y <b>2. Matriz Anual</b> con acceso <b>Auditar ↗</b>."
    ),
  ];

  const pasosComparativoServicios = [
    pasoNav(
      '[data-tour="comp-srv-filtros-bar"]',
      "Filtros en una línea",
      "Año, mes, empresa, régimen, estado y búsqueda CUPS/servicio; los datos se actualizan al cambiar filtros."
    ),
    pasoNav(
      '[data-tour="comp-srv-grafica-toggle"]',
      "Top 15 Servicios Específicos",
      "Gráfica colapsable sobre la tabla de CUPS contratados."
    ),
    pasoNav(
      '[data-tour="comp-srv-subvistas"]',
      "Detalle y matriz anual",
      "Tabla paginada con orden por <b>Ejecutado ($)</b> y matriz Ene–Dic por servicio."
    ),
  ];

  const pasosDivisionMensual = [
    pasoNav(
      '[data-tour="div-contexto-bar"]',
      "Contexto del mes",
      "Píldora con días calendario, 4 semanas y 2 quincenas del mes elegido."
    ),
    pasoNav(
      '[data-tour="div-kpis-toggle"]',
      "Mostrar tarjetas (5 KPIs)",
      "Techo mensual, cupos ÷2, ÷4, ÷días y ejecutado real del mes (colapsable)."
    ),
    pasoNav(
      '[data-tour="div-filtros-bar"]',
      "Filtros contextuales",
      "En <b>Agrupador</b> y <b>Matriz</b> solo ves Agrupador; en <b>Servicio (CUPS)</b> ves Servicio y Código CUPS."
    ),
    pasoNav(
      '[data-tour="div-subvistas"]',
      "Tres vistas de prorrateo",
      "División por agrupador, por CUPS y matriz mes a mes."
    ),
    pasoNav(
      '[data-tour="div-matriz-escala"]',
      "Escala en la matriz anual",
      "Mensual, Quincenal ÷2, Semanal ÷4 o Diario: divide <b>techo y Ejecutado (Ej:)</b> a la misma escala. El techo pactado mensual NT es constante por mes; <b>Ej:</b> es la ejecución real de cada mes.",
      "bottom"
    ),
  ];

  const pasosUsuarios = [
    pasoNav(
      '[data-tour="usuarios-panel"]',
      "Gestión de usuarios",
      "Alta, edición y búsqueda de cuentas intranet. Solo visible para <b>Administrador</b>."
    ),
  ];

  const runLater = (fn, delay = 140) => setTimeout(fn, delay);

  if (tipoTour === "COMPLETO") {
    if (irANotaTecnica) irANotaTecnica();
    return runLater(() => {
      crearDriver([
        ...pasosSidebar,
        ...pasosNotaTecnica,
        ...pasosPacientesPgp.slice(0, 3),
      ]);
    }, 200);
  }
  if (tipoTour === "HEADER" || tipoTour === "SIDEBAR") {
    return crearDriver(pasosSidebar);
  }
  if (tipoTour === "NOTA_TECNICA") {
    if (irANotaTecnica) irANotaTecnica();
    return runLater(() => {
      if (expandirPrimerAgrupador) expandirPrimerAgrupador();
      crearDriver(pasosNotaTecnica);
    }, 160);
  }
  if (tipoTour === "PACIENTES_PGP") {
    if (irAPacientesPgp) irAPacientesPgp();
    return runLater(() => crearDriver(pasosPacientesPgp), 180);
  }
  if (tipoTour === "COMPARATIVO_PGP") {
    if (irAComparativoPgp) irAComparativoPgp();
    return runLater(() => crearDriver(pasosComparativoPgp), 180);
  }
  if (tipoTour === "COMPARATIVO_SERVICIOS") {
    if (irAComparativoServicios) irAComparativoServicios();
    return runLater(() => crearDriver(pasosComparativoServicios), 180);
  }
  if (tipoTour === "DIVISION_MENSUAL_DIA") {
    if (irADivisionMensual) irADivisionMensual();
    if (irAMatrizDivision) irAMatrizDivision();
    return runLater(() => crearDriver(pasosDivisionMensual), 220);
  }
  if (tipoTour === "USUARIOS") {
    if (irAUsuarios) irAUsuarios();
    return runLater(() => crearDriver(pasosUsuarios), 160);
  }
  return crearDriver(pasosSidebar);
}