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

export function iniciarTourGuia(tipoTour, callbacks = {}) {
  const {
    irANotaTecnica,
    irAPacientesPgp,
    irAConsolidadoMensual,
    irADetallePacientes,
    expandirPrimerAgrupador,
    onTourFinish,
  } = callbacks;

  destruirGuiaActiva();

  const crearDriver = (steps) => {
    const stepsValidos = steps.filter(
      (s) => !s.element || document.querySelector(s.element) || s.dinamico
    );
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

  const pasosHeader = [
    {
      element: '[data-tour="selector-contrato"]',
      popover: {
        title: "1. Selector de Contrato / EPS",
        description:
          "Aquí eliges la Nota Técnica activa (por ejemplo, EPS Sanitas Contributivo/Subsidiado u otras EPS). Al cambiar de contrato se cargan automáticamente sus agrupadores, tarifas y datos PGP.",
        side: "bottom",
        align: "start",
      },
    },
    {
      element: '[data-tour="btn-nueva-pestana"]',
      popover: {
        title: "2. Crear Nuevo Contrato (+ Nueva Pestaña)",
        description:
          "Permite crear una nueva pestaña de Nota Técnica desde cero indicando el código de contrato, EPS, NIT y vigencia sin afectar los contratos existentes.",
        side: "bottom",
        align: "start",
      },
    },
    {
      element: '[data-tour="btn-importar-excel"]',
      popover: {
        title: "3. Importar Plantilla Excel (.xlsx)",
        description:
          "Carga o actualiza la estructura base de la Nota Técnica desde el archivo oficial de Excel, respetando agrupadores, frecuencias, valores unitarios y fórmulas.",
        side: "bottom",
        align: "start",
      },
    },
    {
      element: '[data-tour="btn-guardar-cambios"]',
      popover: {
        title: "4. Guardar Cambios en Base de Datos",
        description:
          "Persiste en Oracle todas tus modificaciones: nuevos procedimientos CUPS, cambios de frecuencia/tarifa, estados de Cotización, observaciones y cláusulas.",
        side: "bottom",
        align: "center",
      },
    },
  ];

  const pasosNotaTecnica = [
    {
      element: '[data-tour="tabs-principales"]',
      dinamico: true,
      popover: {
        title: "5. Vistas Principales del Módulo",
        description:
          "Alterna entre la <b>Nota Técnica</b> (presupuesto, agrupadores y cotizaciones) y <b>Ver Datos / Pacientes PGP</b> (ejecución real y gráficas).",
        side: "bottom",
        align: "start",
        onNextClick: () => {
          if (irANotaTecnica) irANotaTecnica();
          setTimeout(() => activeDriver?.moveNext(), 120);
        },
      },
    },
    {
      element: '[data-tour="kpis-nota-tecnica"]',
      dinamico: true,
      popover: {
        title: "6. Indicadores Globales del Contrato",
        description:
          "Muestran el <b>Valor Total del Mes</b>, <b>CXU</b>, <b>Contributivo</b> y <b>Subsidiado</b>. Estos KPIs globales se mantienen aislados de las cotizaciones nuevas hasta ser oficializadas.",
        side: "bottom",
        align: "center",
      },
    },
    {
      element: '[data-tour="controles-jerarquia"]',
      dinamico: true,
      popover: {
        title: "7. Niveles de Esquema (1 / 2 y + / -)",
        description:
          "Igual que en Excel: usa <b>Nivel 1</b> para colapsar todo y ver solo subtotales por agrupador, o <b>Nivel 2</b> para desplegar todos los códigos CUPS.",
        side: "bottom",
        align: "start",
        onNextClick: () => {
          if (expandirPrimerAgrupador) expandirPrimerAgrupador();
          setTimeout(() => activeDriver?.moveNext(), 140);
        },
      },
    },
    {
      element: '[data-tour="btn-agregar-cups"]',
      dinamico: true,
      popover: {
        title: "8. Agregar Nuevo Procedimiento (+ CUPS)",
        description:
          "Haz clic aquí dentro de cualquier agrupador para añadir un procedimiento nuevo. Se crea automáticamente en estado <b>COTIZACIONES</b> y suma al subtotal del grupo.",
        side: "left",
        align: "center",
      },
    },
    {
      element: '[data-tour="badge-cotizaciones"]',
      dinamico: true,
      popover: {
        title: "9. Control de Estado: COTIZACIONES ↔ OK",
        description:
          "Los procedimientos nuevos nacen como <b>COTIZACIONES</b> (puedes editar su descripción, frecuencia y tarifa en línea). Haz clic en la etiqueta para aprobarlo a <b>OK</b> cuando quede en firme.",
        side: "top",
        align: "center",
      },
    },
    {
      element: '[data-tour="btn-observacion-cups"]',
      dinamico: true,
      popover: {
        title: "10. Observaciones y Eliminación Segura",
        description:
          "Abre la ventana de <b>Observación</b> para documentar justificaciones clínicas o tarifarias de cada procedimiento. Los ítems nuevos también pueden eliminarse con el botón de papelera.",
        side: "left",
        align: "center",
      },
    },
  ];

  const pasosPacientesPgp = [
    {
      element: '[data-tour="tab-pacientes-pgp"]',
      dinamico: true,
      popover: {
        title: "11. Módulo Ver Datos / Pacientes PGP",
        description:
          "Aquí auditas la ejecución real atendida en la institución cruzada contra los agrupadores diagnósticos CIE-10 y regímenes.",
        side: "bottom",
        align: "start",
        onNextClick: () => {
          if (irAPacientesPgp) irAPacientesPgp();
          setTimeout(() => activeDriver?.moveNext(), 180);
        },
      },
    },
    {
      element: '[data-tour="filtros-fechas-pgp"]',
      dinamico: true,
      popover: {
        title: "12. Rango de Fechas de Consulta",
        description:
          "Define la <b>Fecha inicio</b> y <b>Fecha fin</b> o usa el atajo <b>Año Actual (Ene - Dic)</b> para acotar el periodo de análisis.",
        side: "bottom",
        align: "start",
      },
    },
    {
      element: '[data-tour="filtro-empresa-pgp"]',
      dinamico: true,
      popover: {
        title: "13. Filtro por Empresa / Régimen",
        description:
          "Filtra la información por <b>Todas</b>, <b>10243 Contributivo</b> o <b>10244 Subsidiado</b>.",
        side: "bottom",
        align: "start",
      },
    },
    {
      element: '[data-tour="filtros-excluyentes-pgp"]',
      dinamico: true,
      popover: {
        title: "14. Agrupador vs. Código CIE-10 (Excluyentes)",
        description:
          "Puedes filtrar por <b>Agrupador</b> (con buscador interno) <b>O</b> por <b>Código CIE-10 (dx1)</b>. Al usar uno, el otro se deshabilita automáticamente para evitar cruces inválidos; usa <b>Limpiar Filtros</b> para cambiar de criterio.",
        side: "bottom",
        align: "center",
      },
    },
    {
      element: '[data-tour="btn-filtrar-pgp"]',
      dinamico: true,
      popover: {
        title: "15. Ejecutar Consulta (Afecta Ambas Vistas)",
        description:
          "Ningún filtro consulta hasta que presiones <b>Filtrar</b> (o <b>Enter</b> en Código Servicio o CIE-10). Los criterios elegidos —fechas, empresa/régimen, agrupador principal, <b>codserv</b>, agrupador o CIE-10— actualizan <b>simultáneamente 1. Consolidado Mensual y 2. Detalle Paciente por Paciente</b>.",
        side: "left",
        align: "center",
      },
    },
    {
      element: '[data-tour="graficas-mensuales-pgp"]',
      dinamico: true,
      popover: {
        title: "16. Gráficas del Consolidado Mensual",
        description:
          "Visualiza mes a mes los <b>Pacientes Atendidos</b> y el <b>Valor Total PGP ($)</b> con tooltips detallados por régimen. Puedes ocultarlas cuando necesites más espacio.",
        side: "top",
        align: "center",
      },
    },
    {
      element: '[data-tour="grafica-agrupadores-pgp"]',
      dinamico: true,
      popover: {
        title: "17. Ranking de Consumo por Agrupador",
        description:
          "Gráfica de <b>mayor a menor consumo ($)</b> por <b>Agrupador Principal (<code>agrupappal</code>)</b>, con scroll horizontal, participación % y pacientes únicos por categoría.",
        side: "top",
        align: "center",
      },
    },
    {
      element: '[data-tour="subvistas-pgp"]',
      dinamico: true,
      popover: {
        title: "18. Sub-vistas Sincronizadas con los Filtros",
        description:
          "Alterna entre <b>1. Consolidado Mensual (Ene - Dic)</b> y <b>2. Detalle Paciente por Paciente</b>. <b>Ambas sub-vistas obedecen exactamente a los mismos filtros activos</b> en la barra superior.",
        side: "bottom",
        align: "start",
        onNextClick: () => {
          if (irAConsolidadoMensual) irAConsolidadoMensual();
          setTimeout(() => activeDriver?.moveNext(), 140);
        },
      },
    },
    {
      element: '[data-tour="tabla-consolidado-mensual-pgp"]',
      dinamico: true,
      popover: {
        title: "19. Tabla Consolidado Mensual (Ene - Dic)",
        description:
          "Presenta el resumen matricial por <b>Cod. Empresa</b> (<code>10243</code> Contributivo y <code>10244</code> Subsidiado) dividido en <b>Pacientes</b> y <b>Total ($)</b> mes a mes, además de las filas inferiores de <b>TOTAL CONSOLIDADO</b> vertical. Desliza horizontalmente para ver hasta Diciembre y el acumulado.",
        side: "top",
        align: "center",
        onNextClick: () => {
          if (irADetallePacientes) irADetallePacientes();
          setTimeout(() => activeDriver?.moveNext(), 180);
        },
      },
    },
    {
      element: '[data-tour="tabla-detalle-pacientes-pgp"]',
      dinamico: true,
      popover: {
        title: "20. Detalle Paciente por Paciente",
        description:
          "Muestra el registro individual de cada atención filtrada (identificación, paciente, fecha, código diagnóstico <code>dx1</code>, agrupador asignado y valor), paginado y sincronizado con los mismos filtros del consolidado mensual.",
        side: "top",
        align: "center",
        onPrevClick: () => {
          if (irAConsolidadoMensual) irAConsolidadoMensual();
          setTimeout(() => activeDriver?.movePrevious(), 160);
        },
      },
    },
  ];

  if (tipoTour === "COMPLETO") {
    return crearDriver([...pasosHeader, ...pasosNotaTecnica, ...pasosPacientesPgp]);
  }
  if (tipoTour === "HEADER") {
    return crearDriver(pasosHeader);
  }
  if (tipoTour === "NOTA_TECNICA") {
    if (irANotaTecnica) irANotaTecnica();
    setTimeout(() => crearDriver(pasosNotaTecnica), 120);
    return;
  }
  if (tipoTour === "PACIENTES_PGP") {
    if (irAPacientesPgp) irAPacientesPgp();
    setTimeout(() => crearDriver(pasosPacientesPgp), 160);
    return;
  }
}