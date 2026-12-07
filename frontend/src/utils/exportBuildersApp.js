import { buildNombreArchivoXlsx, COL_NUM, COL_PCT, COL_TXT } from "./exportacionPgp";

export function metaNotaExport(nota) {
  return {
    consecutivo: nota?.consecutivo,
    contratante: nota?.contratante,
  };
}

const labelEmpresa = (cod, opciones) =>
  opciones.find((o) => o.value === cod)?.label || cod || "Todas";

export function filtrosPacientesPgp(ctx) {
  const {
    nota,
    pgpFechaInicio,
    pgpFechaFin,
    pgpCodEmpresa,
    pgpAgrupappal,
    pgpAgrupador,
    pgpServicio,
    pgpCodservInput,
    pgpDx1Input,
    OPCIONES_EMPRESA_PGP,
  } = ctx;
  return [
    { etiqueta: "Nota Técnica", valor: nota?.consecutivo || "—" },
    { etiqueta: "Fecha inicio", valor: pgpFechaInicio },
    { etiqueta: "Fecha fin", valor: pgpFechaFin },
    { etiqueta: "Empresa / Régimen", valor: labelEmpresa(pgpCodEmpresa, OPCIONES_EMPRESA_PGP) },
    { etiqueta: "Agrupador principal", valor: pgpAgrupappal === "ALL" ? "Todos" : pgpAgrupappal },
    { etiqueta: "Agrupador", valor: pgpAgrupador === "ALL" ? "Todos" : pgpAgrupador },
    { etiqueta: "Servicio", valor: pgpServicio || "Todos" },
    { etiqueta: "Código CUPS", valor: pgpCodservInput?.trim() || "Todos" },
    { etiqueta: "CIE-10 (dx1)", valor: pgpDx1Input?.trim() || "Todos" },
  ];
}

export function exportConfigDetallePacientes(ctx) {
  const { nota, detallePacientesFiltrados, filtros, obtenerMonto } = ctx;
  const columnas = [
    { id: "fecha", titulo: "Fecha", tipo: COL_TXT },
    { id: "mes", titulo: "Mes", tipo: COL_TXT },
    { id: "agrupaempresa", titulo: "Agrupa empresa", tipo: COL_TXT },
    { id: "tarifa", titulo: "Tarifa", tipo: COL_TXT },
    { id: "codempresa", titulo: "Cod. empresa", tipo: COL_TXT },
    { id: "empresa", titulo: "Empresa", tipo: COL_TXT },
    { id: "fuente", titulo: "Fuente", tipo: COL_TXT },
    { id: "concepto", titulo: "Concepto", tipo: COL_TXT },
    { id: "identificacion", titulo: "Identificación", tipo: COL_TXT },
    { id: "nombres", titulo: "Nombres", tipo: COL_TXT },
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    { id: "dx1", titulo: "CIE-10 (dx1)", tipo: COL_TXT },
    { id: "dx1nom", titulo: "Diagnóstico", tipo: COL_TXT },
    { id: "total", titulo: "Total ($)", tipo: COL_NUM },
  ];
  const filas = filasExportDesdeDetallePacientes(detallePacientesFiltrados, obtenerMonto);
  return {
    tituloReporte: "Detalle Paciente por Paciente",
    nombreArchivo: buildNombreArchivoXlsx([
      "PGP",
      nota?.consecutivo,
      "Detalle_Pacientes",
    ]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

function previewValorConsolidadoMes(raw, fila) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return "—";
  if (fila?.metrica === "Pacientes") {
    return Math.round(n).toLocaleString("es-CO");
  }
  return `$ ${Math.round(n).toLocaleString("es-CO")}`;
}

/** Matriz completa del consolidado (filas por empresa/métrica + totales horizontales en pie). */
export function exportConfigConsolidadoMensual(ctx) {
  const { nota, resumenPgp, totalesVerticales, mesesClaves, mesesTitulos, filtros } = ctx;
  const mesKeys = Array.isArray(mesesClaves) ? mesesClaves : [];
  const mesTit = Array.isArray(mesesTitulos) ? mesesTitulos : [];

  const columnas = [
    { id: "agrupaempresa", titulo: "Agrupa Empresa", tipo: COL_TXT },
    { id: "tarifa", titulo: "Tarifa", tipo: COL_TXT },
    { id: "codempresa", titulo: "Cod. Empresa", tipo: COL_TXT },
    { id: "empresa", titulo: "Empresa", tipo: COL_TXT },
    { id: "metrica", titulo: "Métrica", tipo: COL_TXT },
    ...mesKeys.map((mk, i) => ({
      id: mk,
      titulo: mesTit[i] || mk,
      tipo: COL_NUM,
      formatPreview: previewValorConsolidadoMes,
    })),
    {
      id: "acumulado",
      titulo: "Total Rango",
      tipo: COL_NUM,
      formatPreview: previewValorConsolidadoMes,
    },
  ];

  const filas = (resumenPgp || []).map((row) => {
    const esPacientes = row.metrica === "Pacientes";
    const out = {
      agrupaempresa: row.agrupaempresa,
      tarifa: row.tarifa,
      codempresa: row.codempresa,
      empresa: row.empresa,
      metrica: esPacientes ? "Pacientes" : "Total ($)",
    };
    mesKeys.forEach((mk) => {
      out[mk] = Number(row[mk]) || 0;
    });
    out.acumulado = Number(row.acumulado) || 0;
    return out;
  });

  if (totalesVerticales && filas.length > 0) {
    const piePac = {
      agrupaempresa: "Total Consolidado · Todas las Empresas",
      tarifa: "",
      codempresa: "",
      empresa: "",
      metrica: "Pacientes",
    };
    const pieVal = {
      agrupaempresa: "Total Consolidado · Todas las Empresas",
      tarifa: "",
      codempresa: "",
      empresa: "",
      metrica: "Total ($)",
    };
    mesKeys.forEach((mk) => {
      piePac[mk] = Number(totalesVerticales.pacientes?.[mk]) || 0;
      pieVal[mk] = Number(totalesVerticales.total?.[mk]) || 0;
    });
    piePac.acumulado = Number(totalesVerticales.pacientes?.acumulado) || 0;
    pieVal.acumulado = Number(totalesVerticales.total?.acumulado) || 0;
    piePac._filaDestacada = true;
    pieVal._filaDestacada = true;
    filas.push(piePac, pieVal);
  }

  return {
    tituloReporte: "Consolidado Mensual (Ene - Dic)",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Consolidado_Mensual"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

/** Convierte filas API de detalle paciente al formato de exportación. */
export function filasExportDesdeDetallePacientes(detallePacientesFiltrados, obtenerMonto) {
  return (detallePacientesFiltrados || []).map((p) => ({
    fecha: p.fecha,
    mes: p.mes,
    agrupaempresa: p.agrupaempresa,
    tarifa: p.tarifa,
    codempresa: p.codempresa,
    empresa: p.empresa,
    fuente: p.fuente,
    concepto: p.concepto,
    identificacion: p.identificacion,
    nombres: p.nombres,
    agrupador: p.agrupador,
    dx1: p.dx1,
    dx1nom: p.dx1nom,
    total: obtenerMonto ? obtenerMonto(p) : Number(p.total) || 0,
  }));
}

export function exportConfigGraficaPacientesMes(ctx) {
  const { nota, datosGraficasMensuales, filtros, sufijo } = ctx;
  const columnas = [
    { id: "mes", titulo: "Mes", tipo: COL_TXT },
    { id: "pacientesTotal", titulo: "Pacientes atendidos", tipo: COL_NUM },
    { id: "pacientes10243", titulo: "10243 Contributivo", tipo: COL_NUM },
    { id: "pacientes10244", titulo: "10244 Subsidiado", tipo: COL_NUM },
  ];
  const filas = (datosGraficasMensuales || []).map((m) => ({
    mes: m.largo,
    pacientesTotal: m.pacientesTotal,
    pacientes10243: m.pacientes10243,
    pacientes10244: m.pacientes10244,
  }));
  return {
    tituloReporte: sufijo || "Pacientes Atendidos · Mes a Mes",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Grafica_Pacientes_Mes"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigGraficaValorMes(ctx) {
  const { nota, datosGraficasMensuales, techoMensual, filtros } = ctx;
  const columnas = [
    { id: "mes", titulo: "Mes", tipo: COL_TXT },
    { id: "valorTotal", titulo: "Ejecutado Real ($)", tipo: COL_NUM },
    { id: "techoReferencia", titulo: "Techo NT referencia ($)", tipo: COL_NUM },
    { id: "valor10243", titulo: "10243 ($)", tipo: COL_NUM },
    { id: "valor10244", titulo: "10244 ($)", tipo: COL_NUM },
  ];
  const filas = (datosGraficasMensuales || []).map((m) => ({
    mes: m.largo,
    valorTotal: m.valorTotal,
    techoReferencia: techoMensual,
    valor10243: m.valor10243,
    valor10244: m.valor10244,
  }));
  return {
    tituloReporte: "Valor Total PGP ($) · Mes a Mes",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Grafica_Valor_PGP_Mes"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigRankingAgrupappal(ctx) {
  const { nota, rankingChart, filtros } = ctx;
  const columnas = [
    { id: "ranking", titulo: "#", tipo: COL_NUM },
    { id: "agrupappal", titulo: "Agrupador Principal", tipo: COL_TXT },
    { id: "total", titulo: "Consumo PGP ($)", tipo: COL_NUM },
    { id: "porcentaje", titulo: "% del total", tipo: COL_PCT },
    { id: "pacientes", titulo: "Pacientes únicos", tipo: COL_NUM },
  ];
  const filas = (rankingChart || []).map((item) => ({
    ranking: item.ranking,
    agrupappal: item.nombreCompleto || item.agrupappal,
    total: Number(item.total) || 0,
    porcentaje: Number(item.porcentaje) || 0,
    pacientes: Number(item.pacientes_unicos ?? item.pacientes) || 0,
  }));
  return {
    tituloReporte: "Consumo PGP por Agrupador Principal",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Ranking_Agrupador"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigMedOncologicos(ctx) {
  const { nota, items, filtros } = ctx;
  const columnas = [
    { id: "codserv", titulo: "Código", tipo: COL_TXT },
    { id: "servicio", titulo: "Medicamento / Servicio", tipo: COL_TXT },
    { id: "cantidad", titulo: "Cantidad", tipo: COL_NUM },
    { id: "total", titulo: "Valor ($)", tipo: COL_NUM },
  ];
  const filas = (items || []).map((it) => ({
    codserv: it.codserv,
    servicio: it.servicio || it.descripcion,
    cantidad: Number(it.cantidad_consumida ?? it.cantidad) || 0,
    total: Number(it.valor_total ?? it.total ?? it.valor) || 0,
  }));
  return {
    tituloReporte: "Medicamentos Oncológicos · Mayor a Menor",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Medicamentos_Oncologicos"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigMedicos(ctx) {
  const { nota, items, metrica, filtros } = ctx;
  const columnas = [
    { id: "medico", titulo: "Médico", tipo: COL_TXT },
    { id: "especialidad", titulo: "Especialidad", tipo: COL_TXT },
    { id: "valor", titulo: "Valor facturado ($)", tipo: COL_NUM },
    { id: "cantidad", titulo: "Atenciones", tipo: COL_NUM },
    { id: "metricaDestacada", titulo: "Métrica destacada", tipo: COL_TXT },
  ];
  const filas = (items || []).map((it) => ({
    medico: it.medico || it.nombre_medico,
    especialidad: it.especialidad,
    valor: Number(it.valor_total ?? it.valor ?? it.total) || 0,
    cantidad: Number(it.cantidad_atenciones ?? it.cantidad ?? it.atenciones) || 0,
    metricaDestacada: metrica === "valor" ? "Valor ($)" : "Cantidad",
  }));
  return {
    tituloReporte: "Consumo PGP por Médico y Especialidad",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Medicos_Especialidad"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function filtrosComparativo(ctx) {
  const {
    nota,
    compAnio,
    compMesFiltro,
    compCodEmpresa,
    compFiltroEstado,
    compBusqueda,
    COMP_MESES_OPTS,
    OPCIONES_EMPRESA_PGP,
    OPCIONES_COMP_ESTADO,
  } = ctx;
  const mesLbl =
    compMesFiltro === "ALL"
      ? "Año completo"
      : COMP_MESES_OPTS.find((m) => m.value === compMesFiltro)?.label || compMesFiltro;
  const est = OPCIONES_COMP_ESTADO.find((o) => o.value === compFiltroEstado)?.label;
  return [
    { etiqueta: "Nota Técnica", valor: nota?.consecutivo || "—" },
    { etiqueta: "Año", valor: String(compAnio) },
    { etiqueta: "Mes", valor: mesLbl },
    { etiqueta: "Empresa", valor: labelEmpresa(compCodEmpresa, OPCIONES_EMPRESA_PGP) },
    { etiqueta: "Estado", valor: est || compFiltroEstado },
    { etiqueta: "Agrupador", valor: compBusqueda?.trim() || "Todos" },
  ];
}

export function exportConfigComparativoGrafica(ctx) {
  const { nota, datosGrafica, filtros } = ctx;
  const columnas = [
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    { id: "pactado", titulo: "Techo / Pactado NT ($)", tipo: COL_NUM },
    { id: "ejecutado", titulo: "Ejecutado Real ($)", tipo: COL_NUM },
    { id: "diferencia", titulo: "Diferencia ($)", tipo: COL_NUM },
    { id: "porcentaje", titulo: "% Ejecución", tipo: COL_PCT },
  ];
  const filas = (datosGrafica || []).map((d) => ({
    agrupador: d.nombreCompleto || d.agrupappal,
    pactado: d.pactadoChart,
    ejecutado: d.ejecutadoChart,
    diferencia: d.ejecutadoChart - d.pactadoChart,
    porcentaje: d.porcentajeChart,
  }));
  return {
    tituloReporte: "Pactado NT vs. Ejecutado Real (gráfica)",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Comparativo_Grafica"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigComparativoDetalle(ctx) {
  const { nota, items, calcFn, filtros } = ctx;
  const columnas = [
    { id: "agrupador_nt", titulo: "Agrupador (NT)", tipo: COL_TXT },
    { id: "agrupappal_bd", titulo: "Agrupador Principal (tmpbi1)", tipo: COL_TXT },
    { id: "techo", titulo: "Techo mensual ($)", tipo: COL_NUM },
    { id: "ejecutado", titulo: "Ejecutado ($)", tipo: COL_NUM },
    { id: "diferencia", titulo: "Diferencia ($)", tipo: COL_NUM },
    { id: "porcentaje", titulo: "% Ejecución", tipo: COL_PCT },
    { id: "estado", titulo: "Estado", tipo: COL_TXT },
  ];
  const filas = (items || []).map((item) => {
    const { pactado, ejecutado, celda } = calcFn(item);
    const diff = ejecutado - pactado;
    const pct = pactado > 0 ? (ejecutado / pactado) * 100 : ejecutado > 0 ? 100 : 0;
    const estado = celda?.estado || (pct > 100 ? "CRITICA" : pct >= 85 ? "PREVENTIVA" : "OK");
    return {
      agrupador_nt: item.agrupador_nt,
      agrupappal_bd: item.agrupappal_bd,
      techo: pactado,
      ejecutado,
      diferencia: diff,
      porcentaje: pct,
      estado,
    };
  });
  return {
    tituloReporte: "Comparativo Detallado del Mes",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Comparativo_Detalle"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigComparativoMatriz(ctx) {
  const { nota, items, mesesGrafica, filtros } = ctx;
  const columnas = [
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    { id: "techo_mensual", titulo: "Techo mensual NT ($)", tipo: COL_NUM },
    ...mesesGrafica.map((m) => ({ id: `m_${m.key}`, titulo: m.corto, tipo: COL_NUM })),
  ];
  const filas = (items || []).map((item) => {
    const row = {
      agrupador: item.agrupador_nt,
      techo_mensual: Number(item.costo_mensual_pactado) || 0,
    };
    mesesGrafica.forEach((m, i) => {
      const mk = String(i + 1).padStart(2, "0");
      const cell = item.meses?.[mk];
      row[`m_${m.key}`] = Number(cell?.real) || 0;
    });
    return row;
  });
  return {
    tituloReporte: "Matriz Anual Comparativo (Ene - Dic)",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Comparativo_Matriz_Anual"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigAlertasPgp(ctx) {
  const { nota, alertas, filtros } = ctx;
  const columnas = [
    { id: "severidad", titulo: "Severidad", tipo: COL_TXT },
    { id: "mes", titulo: "Mes", tipo: COL_TXT },
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    { id: "pactado", titulo: "Pactado ($)", tipo: COL_NUM },
    { id: "real", titulo: "Ejecutado ($)", tipo: COL_NUM },
    { id: "porcentaje", titulo: "%", tipo: COL_PCT },
    { id: "mensaje", titulo: "Mensaje", tipo: COL_TXT },
  ];
  const filas = (alertas || []).map((a) => ({
    severidad: a.severidad,
    mes: a.nombre_mes || a.mes,
    agrupador: a.agrupador || a.agrupappal_bd,
    pactado: Number(a.pactado) || 0,
    real: Number(a.real) || 0,
    porcentaje: Number(a.porcentaje) || 0,
    mensaje: a.mensaje,
  }));
  return {
    tituloReporte: "Alertas PGP",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Alertas_PGP"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function filtrosCompServ(ctx) {
  const {
    nota,
    compSrvAnio,
    compSrvMesFiltro,
    compSrvCodEmpresa,
    compSrvFiltroEstado,
    compSrvBusqueda,
    COMP_MESES_OPTS,
    OPCIONES_EMPRESA_PGP,
    COMP_SERV_ESTADO_OPTS,
  } = ctx;
  const mesLbl =
    compSrvMesFiltro === "ALL"
      ? "Año completo"
      : COMP_MESES_OPTS.find((m) => m.value === compSrvMesFiltro)?.label;
  const est = COMP_SERV_ESTADO_OPTS.find((o) => o.value === compSrvFiltroEstado)?.label;
  return [
    { etiqueta: "Nota Técnica", valor: nota?.consecutivo || "—" },
    { etiqueta: "Año", valor: String(compSrvAnio) },
    { etiqueta: "Mes", valor: mesLbl },
    { etiqueta: "Empresa", valor: labelEmpresa(compSrvCodEmpresa, OPCIONES_EMPRESA_PGP) },
    { etiqueta: "Estado", valor: est || compSrvFiltroEstado },
    { etiqueta: "Búsqueda", valor: compSrvBusqueda?.trim() || "—" },
  ];
}

export function exportConfigCompServGrafica(ctx) {
  const { nota, datosGrafica, filtros } = ctx;
  const columnas = [
    { id: "cups", titulo: "CUPS", tipo: COL_TXT },
    { id: "nombre", titulo: "Servicio", tipo: COL_TXT },
    { id: "pactado", titulo: "Pactado NT ($)", tipo: COL_NUM },
    { id: "ejecutado", titulo: "Ejecutado ($)", tipo: COL_NUM },
    { id: "porcentaje", titulo: "% Ejecución", tipo: COL_PCT },
  ];
  const filas = (datosGrafica || []).map((d) => ({
    cups: d.cups,
    nombre: d.nombreCompleto,
    pactado: d.pactadoChart,
    ejecutado: d.ejecutadoChart,
    porcentaje: d.pactadoChart > 0 ? (d.ejecutadoChart / d.pactadoChart) * 100 : 0,
  }));
  return {
    tituloReporte: "Top 15 Servicios Específicos (gráfica)",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Servicios_Top15_Grafica"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigCompServDetalle(ctx) {
  const { nota, items, calcFn, estadoFn, filtros } = ctx;
  const columnas = [
    { id: "codigo_cups", titulo: "CUPS (NT)", tipo: COL_TXT },
    { id: "descripcion_nt", titulo: "Servicio NT", tipo: COL_TXT },
    { id: "servicio_tmpbi1", titulo: "Servicio tmpbi1", tipo: COL_TXT },
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    { id: "techo", titulo: "Techo mensual ($)", tipo: COL_NUM },
    { id: "ejecutado", titulo: "Ejecutado ($)", tipo: COL_NUM },
    { id: "diferencia", titulo: "Diferencia ($)", tipo: COL_NUM },
    { id: "porcentaje", titulo: "% Ejecución", tipo: COL_PCT },
    { id: "estado", titulo: "Estado", tipo: COL_TXT },
  ];
  const filas = (items || []).map((item) => {
    const { pactado, ejecutado } = calcFn(item);
    const diff = ejecutado - pactado;
    const pct = pactado > 0 ? (ejecutado / pactado) * 100 : ejecutado > 0 ? 100 : 0;
    return {
      codigo_cups: item.codigo_cups,
      descripcion_nt: item.descripcion_nt,
      servicio_tmpbi1: item.servicio_tmpbi1,
      agrupador: item.agrupador_nt,
      techo: pactado,
      ejecutado,
      diferencia: diff,
      porcentaje: pct,
      estado: estadoFn(item),
    };
  });
  return {
    tituloReporte: "Comparativo Detallado por Servicio (CUPS)",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Servicios_Detalle"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function exportConfigCompServMatriz(ctx) {
  const { nota, items, mesesGrafica, calcFn, filtros } = ctx;
  const columnas = [
    { id: "codigo_cups", titulo: "CUPS", tipo: COL_TXT },
    { id: "descripcion", titulo: "Servicio", tipo: COL_TXT },
    { id: "techo_mensual", titulo: "Techo mensual ($)", tipo: COL_NUM },
    ...mesesGrafica.map((m) => ({ id: `m_${m.key}`, titulo: m.corto, tipo: COL_NUM })),
  ];
  const filas = (items || []).map((item) => {
    const { pactado } = calcFn(item);
    const row = {
      codigo_cups: item.codigo_cups,
      descripcion: item.descripcion_nt,
      techo_mensual: pactado,
    };
    mesesGrafica.forEach((m, i) => {
      const mk = String(i + 1).padStart(2, "0");
      const cell = item.meses?.[mk];
      row[`m_${m.key}`] = Number(cell?.ejecutado) || 0;
    });
    return row;
  });
  return {
    tituloReporte: "Matriz Anual por Servicio (Ene - Dic)",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Servicios_Matriz_Anual"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas,
  };
}

export function filtrosDivision(ctx) {
  const {
    nota,
    divAnio,
    divMes,
    divEmpresa,
    divAgrupador,
    divServicio,
    divCupsDebounced,
    subVistaDivision,
    escalaMatrizDivision,
    MESES_PGP_LABELS,
    OPCIONES_EMPRESA_PGP,
  } = ctx;
  const mesNombre = MESES_PGP_LABELS[divMes - 1] || divMes;
  return [
    { etiqueta: "Nota Técnica", valor: nota?.consecutivo || "—" },
    { etiqueta: "Año", valor: String(divAnio) },
    { etiqueta: "Mes análisis", valor: mesNombre },
    { etiqueta: "Empresa", valor: labelEmpresa(divEmpresa, OPCIONES_EMPRESA_PGP) },
    { etiqueta: "Sub-vista", valor: subVistaDivision },
    { etiqueta: "Agrupador", valor: divAgrupador === "ALL" ? "Todos" : divAgrupador },
    { etiqueta: "Servicio", valor: divServicio === "ALL" ? "Todos" : divServicio },
    { etiqueta: "CUPS", valor: divCupsDebounced?.trim() || "Todos" },
    { etiqueta: "Escala matriz", valor: escalaMatrizDivision },
  ];
}

export function exportConfigDivisionAgrupador(ctx) {
  const { nota, filas, filtros } = ctx;
  const columnas = [
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    { id: "techo", titulo: "Techo Mensual ($)", tipo: COL_NUM },
    { id: "quincenal", titulo: "Quincenal (÷2) ($)", tipo: COL_NUM },
    { id: "semanal", titulo: "Semanal (÷4) ($)", tipo: COL_NUM },
    { id: "diario", titulo: "Diario ($)", tipo: COL_NUM },
    { id: "ejecutado", titulo: "Ejecutado Real ($)", tipo: COL_NUM },
    { id: "semanas", titulo: "Semanas consumidas", tipo: COL_NUM },
    { id: "porcentaje", titulo: "% Mes", tipo: COL_PCT },
    { id: "estado", titulo: "Estado", tipo: COL_TXT },
  ];
  return {
    tituloReporte: "División por Agrupador",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Division_Agrupador"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas: filas || [],
  };
}

export function exportConfigDivisionServicios(ctx) {
  const { nota, filas, filtros } = ctx;
  const columnas = [
    { id: "codigo_cups", titulo: "CUPS", tipo: COL_TXT },
    { id: "servicio", titulo: "Servicio", tipo: COL_TXT },
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    { id: "techo", titulo: "Techo Mensual ($)", tipo: COL_NUM },
    { id: "quincenal", titulo: "Quincenal ($)", tipo: COL_NUM },
    { id: "semanal", titulo: "Semanal ($)", tipo: COL_NUM },
    { id: "diario", titulo: "Diario ($)", tipo: COL_NUM },
    { id: "ejecutado", titulo: "Ejecutado ($)", tipo: COL_NUM },
    { id: "estado", titulo: "Estado", tipo: COL_TXT },
  ];
  return {
    tituloReporte: "División por Servicio (CUPS)",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Division_Servicios"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas: filas || [],
  };
}

export function exportConfigDivisionMatriz(ctx) {
  const { nota, filas, filtros, mesesGrafica } = ctx;
  const columnas = [
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    ...mesesGrafica.flatMap((m) => [
      { id: `${m.key}_techo`, titulo: `${m.corto} Techo`, tipo: COL_NUM },
      { id: `${m.key}_ej`, titulo: `${m.corto} Ej:`, tipo: COL_NUM },
    ]),
  ];
  return {
    tituloReporte: "Matriz División Mes a Mes (Ene - Dic)",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Division_Matriz"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas: filas || [],
  };
}

export function filtrosNotaTecnica(ctx) {
  const { nota, filtroTexto, soloConFrecuencia, filtroEstado } = ctx;
  return [
    { etiqueta: "Nota Técnica", valor: nota?.consecutivo || "—" },
    { etiqueta: "Búsqueda", valor: filtroTexto?.trim() || "—" },
    {
      etiqueta: "Solo frecuencia > 0",
      valor: soloConFrecuencia ? "Sí" : "No",
    },
    { etiqueta: "Estado CUPS", valor: filtroEstado },
  ];
}

export function exportConfigNotaTecnicaTabla(ctx) {
  const { nota, filas, filtros } = ctx;
  const columnas = [
    { id: "agrupador", titulo: "Agrupador", tipo: COL_TXT },
    { id: "cups", titulo: "CUPS", tipo: COL_TXT },
    { id: "descripcion", titulo: "Descripción", tipo: COL_TXT },
    { id: "frecuencia_anual", titulo: "Frecuencia anual", tipo: COL_NUM },
    { id: "eventos_anio", titulo: "Eventos año", tipo: COL_NUM },
    { id: "eventos_mes", titulo: "Evento mes", tipo: COL_NUM },
    { id: "costo_medio_evento", titulo: "Costo medio evento ($)", tipo: COL_NUM },
    { id: "costo_total", titulo: "Costo total ($)", tipo: COL_NUM },
    { id: "cxu", titulo: "CxU", tipo: COL_NUM },
    { id: "estado", titulo: "Estado contratación", tipo: COL_TXT },
  ];
  return {
    tituloReporte: "Nota Técnica — Agrupadores y CUPS",
    nombreArchivo: buildNombreArchivoXlsx(["PGP", nota?.consecutivo, "Nota_Tecnica_CUPS"]),
    metaNota: metaNotaExport(nota),
    filtros,
    columnas,
    filas: filas || [],
  };
}

export function ritmoDivisionExport(techo, ejecutado, cupoSemanal) {
  const pctMes = techo > 0 ? (ejecutado / techo) * 100 : ejecutado > 0 ? 100 : 0;
  const semanas = cupoSemanal > 0 ? ejecutado / cupoSemanal : 0;
  return { pctMes, semanas };
}

export function estadoDivisionExport(techo, ejecutado) {
  if (!techo || techo <= 0) return "SIN_TECHO";
  if (ejecutado > techo) return "EXCEDIDO";
  return "EN_RITMO";
}

export function valoresCeldaMatrizExport(escala, divAnio, datosMes, mesNumero, techoFallback = 0) {
  const diasMesCelda =
    datosMes?.dias_mes || new Date(Number(divAnio) || 2026, mesNumero, 0).getDate();
  const divisorEscala =
    escala === "QUINCENAL"
      ? 2
      : escala === "SEMANAL"
        ? 4
        : escala === "DIARIO"
          ? Math.max(Number(diasMesCelda) || 1, 1)
          : 1;
  const techoCelda = (Number(datosMes?.techo_mensual ?? techoFallback) || 0) / divisorEscala;
  const ejecutadoCelda = (Number(datosMes?.ejecutado_real) || 0) / divisorEscala;
  return { techoCelda, ejecutadoCelda };
}