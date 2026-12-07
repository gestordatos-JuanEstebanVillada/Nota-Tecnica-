import { useMemo } from "react";
import {
  exportConfigAlertasPgp,
  exportConfigComparativoDetalle,
  exportConfigComparativoGrafica,
  exportConfigComparativoMatriz,
  exportConfigCompServDetalle,
  exportConfigCompServGrafica,
  exportConfigCompServMatriz,
  exportConfigConsolidadoMensual,
  exportConfigDetallePacientes,
  filasExportDesdeDetallePacientes,
  exportConfigDivisionAgrupador,
  exportConfigDivisionMatriz,
  exportConfigDivisionServicios,
  exportConfigGraficaPacientesMes,
  exportConfigGraficaValorMes,
  exportConfigMedOncologicos,
  exportConfigMedicos,
  exportConfigNotaTecnicaTabla,
  exportConfigRankingAgrupappal,
  estadoDivisionExport,
  filtrosCompServ,
  filtrosComparativo,
  filtrosDivision,
  filtrosNotaTecnica,
  filtrosPacientesPgp,
  ritmoDivisionExport,
  valoresCeldaMatrizExport,
} from "../utils/exportBuildersApp";

export function useExportacionesApp(deps) {
  const {
    nota,
    calculos,
    MESES_GRAFICA,
    OPCIONES_EMPRESA_PGP,
    OPCIONES_COMP_ESTADO,
    COMP_SERV_ESTADO_OPTS,
    COMP_MESES_OPTS,
    MESES_PGP_LABELS,
    MESES_PGP,
    pgpFiltrosAplicados,
    resumenPgp,
    totalesVerticalesPgp,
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
  } = deps;

  const filtrosExportPgp = useMemo(
    () =>
      filtrosPacientesPgp({
        nota,
        pgpFechaInicio: pgpFiltrosAplicados.fechaInicio,
        pgpFechaFin: pgpFiltrosAplicados.fechaFin,
        pgpCodEmpresa: pgpFiltrosAplicados.codEmpresa,
        pgpAgrupappal: pgpFiltrosAplicados.agrupappal,
        pgpAgrupador: pgpFiltrosAplicados.agrupador,
        pgpServicio: pgpFiltrosAplicados.servicio,
        pgpCodservInput: pgpFiltrosAplicados.codserv,
        pgpDx1Input: pgpFiltrosAplicados.dx1,
        OPCIONES_EMPRESA_PGP,
      }),
    [nota, pgpFiltrosAplicados]
  );

  const exportConsolidadoMensual = useMemo(() => {
    const cfg = exportConfigConsolidadoMensual({
      nota,
      resumenPgp,
      totalesVerticales: totalesVerticalesPgp,
      mesesClaves: MESES_PGP,
      mesesTitulos: MESES_PGP_LABELS,
      filtros: filtrosExportPgp,
    });
    return {
      ...cfg,
      totalFilasReferencia: cfg.filas?.length ?? 0,
    };
  }, [nota, resumenPgp, totalesVerticalesPgp, MESES_PGP, MESES_PGP_LABELS, filtrosExportPgp]);

  const exportGraficaPacientesMes = useMemo(
    () =>
      exportConfigGraficaPacientesMes({
        nota,
        datosGraficasMensuales: datosGraficasMensualesPgp,
        filtros: filtrosExportPgp,
      }),
    [nota, datosGraficasMensualesPgp, filtrosExportPgp]
  );

  const exportGraficaValorMes = useMemo(
    () =>
      exportConfigGraficaValorMes({
        nota,
        datosGraficasMensuales: datosGraficasMensualesPgp,
        techoMensual: techoMensualGraficaPgp,
        filtros: filtrosExportPgp,
      }),
    [nota, datosGraficasMensualesPgp, techoMensualGraficaPgp, filtrosExportPgp]
  );

  const exportRankingAgrupappal = useMemo(
    () =>
      exportConfigRankingAgrupappal({
        nota,
        rankingChart: rankingAgrupappalChart,
        filtros: filtrosExportPgp,
      }),
    [nota, rankingAgrupappalChart, filtrosExportPgp]
  );

  const exportMedOncologicos = useMemo(
    () =>
      exportConfigMedOncologicos({
        nota,
        items: medOncologicosFiltrados,
        filtros: [
          ...filtrosExportPgp,
          {
            etiqueta: "Métrica ranking",
            valor: metricaMedOncologicos === "valor" ? "Valor ($)" : "Cantidad",
          },
          ...(deps.busquedaMedOncologico?.trim()
            ? [{ etiqueta: "Búsqueda", valor: deps.busquedaMedOncologico.trim() }]
            : []),
        ],
      }),
    [nota, medOncologicosFiltrados, filtrosExportPgp, metricaMedOncologicos, deps.busquedaMedOncologico]
  );

  const exportMedicos = useMemo(
    () =>
      exportConfigMedicos({
        nota,
        items: medicosFiltrados,
        metrica: metricaMedicos,
        filtros: [
          ...filtrosExportPgp,
          {
            etiqueta: "Métrica ranking",
            valor: metricaMedicos === "valor" ? "Valor ($)" : "Atenciones",
          },
          ...(deps.busquedaMedico?.trim()
            ? [{ etiqueta: "Búsqueda", valor: deps.busquedaMedico.trim() }]
            : []),
        ],
      }),
    [nota, medicosFiltrados, metricaMedicos, filtrosExportPgp, deps.busquedaMedico]
  );

  const filtrosExportDetallePacientes = useMemo(
    () => [
      ...filtrosExportPgp,
      ...(busquedaPaciente?.trim()
        ? [{ etiqueta: "Búsqueda tabla", valor: busquedaPaciente.trim() }]
        : []),
    ],
    [filtrosExportPgp, busquedaPaciente]
  );

  const exportDetallePacientes = useMemo(() => {
    const base = exportConfigDetallePacientes({
      nota,
      detallePacientesFiltrados,
      filtros: filtrosExportDetallePacientes,
      obtenerMonto: obtenerMontoNumericoDetallePgp,
    });
    return {
      ...base,
      filas: filasExportDesdeDetallePacientes(
        detallePacientesFiltrados,
        obtenerMontoNumericoDetallePgp
      ),
      totalFilasReferencia: detallePacientesFiltrados?.length ?? 0,
    };
  }, [
    nota,
    detallePacientesFiltrados,
    filtrosExportDetallePacientes,
    obtenerMontoNumericoDetallePgp,
  ]);

  const filtrosExportNota = useMemo(
    () => filtrosNotaTecnica({ nota, filtroTexto, soloConFrecuencia, filtroEstado }),
    [nota, filtroTexto, soloConFrecuencia, filtroEstado]
  );

  const filasExportNotaTecnica = useMemo(() => {
    if (!calculos?.agrupadores) return [];
    const query = filtroTexto.trim().toLowerCase();
    const filas = [];
    for (const agr of calculos.agrupadores) {
      const detallesFiltrados = agr.detalles.filter((d) => {
        if (soloConFrecuencia && d.frecuencia_anual <= 0) return false;
        if (
          filtroEstado === "COTIZACIONES" &&
          !(d.estado_contratacion === "COTIZACIONES" || d.estado_contratacion === "CONTRATACION")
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
        continue;
      }
      for (const d of detallesFiltrados) {
        filas.push({
          agrupador: agr.nombre_agrupador,
          cups: d.codigo_cups,
          descripcion: d.descripcion,
          frecuencia_anual: Number(d.frecuencia_anual) || 0,
          eventos_anio: Number(d.eventosAnio) || 0,
          eventos_mes: Number(d.eventoMes) || 0,
          costo_medio_evento: Number(d.costo_medio_evento) || 0,
          costo_total: Number(d.costoTotal) || 0,
          cxu: Number(d.cxu) || 0,
          estado: d.estado_contratacion || "",
        });
      }
    }
    return filas;
  }, [calculos, filtroTexto, soloConFrecuencia, filtroEstado]);

  const exportNotaTecnicaTabla = useMemo(
    () =>
      exportConfigNotaTecnicaTabla({
        nota,
        filas: filasExportNotaTecnica,
        filtros: filtrosExportNota,
      }),
    [nota, filasExportNotaTecnica, filtrosExportNota]
  );

  const filtrosExportComparativo = useMemo(
    () =>
      filtrosComparativo({
        nota,
        compAnio,
        compMesFiltro,
        compCodEmpresa,
        compFiltroEstado,
        compBusqueda,
        COMP_MESES_OPTS,
        OPCIONES_EMPRESA_PGP,
        OPCIONES_COMP_ESTADO,
      }),
    [
      nota,
      compAnio,
      compMesFiltro,
      compCodEmpresa,
      compFiltroEstado,
      compBusqueda,
    ]
  );

  const exportComparativoGrafica = useMemo(
    () =>
      exportConfigComparativoGrafica({
        nota,
        datosGrafica: datosGraficaComparativo,
        filtros: filtrosExportComparativo,
      }),
    [nota, datosGraficaComparativo, filtrosExportComparativo]
  );

  const exportComparativoDetalle = useMemo(
    () =>
      exportConfigComparativoDetalle({
        nota,
        items: itemsComparativoVisibles,
        calcFn: calcCompValoresItem,
        filtros: filtrosExportComparativo,
      }),
    [nota, itemsComparativoVisibles, filtrosExportComparativo, compMesFiltro]
  );

  const exportComparativoMatriz = useMemo(
    () =>
      exportConfigComparativoMatriz({
        nota,
        items: itemsComparativoVisibles,
        mesesGrafica: MESES_GRAFICA,
        filtros: filtrosExportComparativo,
      }),
    [nota, itemsComparativoVisibles, filtrosExportComparativo]
  );

  const exportAlertasPgp = useMemo(
    () =>
      exportConfigAlertasPgp({
        nota,
        alertas: alertasDrawerLista,
        filtros: [
          ...filtrosExportComparativo,
          { etiqueta: "Alcance", valor: drawerAlertasAlcance },
          { etiqueta: "Severidad", valor: drawerAlertasSeveridad },
          ...(drawerAlertasBusqueda?.trim()
            ? [{ etiqueta: "Búsqueda", valor: drawerAlertasBusqueda.trim() }]
            : []),
        ],
      }),
    [
      nota,
      alertasDrawerLista,
      filtrosExportComparativo,
      drawerAlertasAlcance,
      drawerAlertasSeveridad,
      drawerAlertasBusqueda,
    ]
  );

  const filtrosExportCompServ = useMemo(
    () =>
      filtrosCompServ({
        nota,
        compSrvAnio,
        compSrvMesFiltro,
        compSrvCodEmpresa,
        compSrvFiltroEstado,
        compSrvBusqueda,
        COMP_MESES_OPTS,
        OPCIONES_EMPRESA_PGP,
        COMP_SERV_ESTADO_OPTS,
      }),
    [
      nota,
      compSrvAnio,
      compSrvMesFiltro,
      compSrvCodEmpresa,
      compSrvFiltroEstado,
      compSrvBusqueda,
    ]
  );

  const exportCompServGrafica = useMemo(
    () =>
      exportConfigCompServGrafica({
        nota,
        datosGrafica: datosGraficaCompServ,
        filtros: filtrosExportCompServ,
      }),
    [nota, datosGraficaCompServ, filtrosExportCompServ]
  );

  const exportCompServDetalle = useMemo(() => {
    const cfg = exportConfigCompServDetalle({
      nota,
      items: serviciosComparativoFiltrados,
      calcFn: calcCompSrvValoresItem,
      estadoFn: obtenerEstadoFilaCompServ,
      filtros: filtrosExportCompServ,
    });
    return {
      ...cfg,
      totalFilasReferencia: serviciosComparativoFiltrados?.length ?? 0,
    };
  }, [nota, serviciosComparativoFiltrados, filtrosExportCompServ, compSrvMesFiltro]);

  const exportCompServMatriz = useMemo(() => {
    const cfg = exportConfigCompServMatriz({
      nota,
      items: serviciosComparativoFiltrados,
      mesesGrafica: MESES_GRAFICA,
      calcFn: calcCompSrvValoresItem,
      filtros: filtrosExportCompServ,
    });
    return {
      ...cfg,
      totalFilasReferencia: serviciosComparativoFiltrados?.length ?? 0,
    };
  }, [nota, serviciosComparativoFiltrados, filtrosExportCompServ, compSrvMesFiltro]);

  const filtrosExportDivision = useMemo(
    () =>
      filtrosDivision({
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
      }),
    [
      nota,
      divAnio,
      divMes,
      divEmpresa,
      divAgrupador,
      divServicio,
      divCupsDebounced,
      subVistaDivision,
      escalaMatrizDivision,
    ]
  );

  const filasExportDivisionAgr = useMemo(() => {
    const filas = agrupadoresDivisionFiltrados.map((row) => {
      const { pctMes, semanas } = ritmoDivisionExport(
        row.techo_mensual,
        row.ejecutado_real,
        row.cupo_semanal
      );
      return {
        agrupador: row.agrupador,
        techo: row.techo_mensual,
        quincenal: row.cupo_quincenal,
        semanal: row.cupo_semanal,
        diario: row.cupo_diario,
        ejecutado: row.ejecutado_real,
        semanas,
        porcentaje: pctMes,
        estado: estadoDivisionExport(row.techo_mensual, row.ejecutado_real),
      };
    });
    if (filas.length === 0) return filas;
    const tot = agrupadoresDivisionFiltrados.reduce(
      (acc, r) => ({
        techo: acc.techo + r.techo_mensual,
        quinc: acc.quinc + r.cupo_quincenal,
        sem: acc.sem + r.cupo_semanal,
        dia: acc.dia + r.cupo_diario,
        ej: acc.ej + r.ejecutado_real,
      }),
      { techo: 0, quinc: 0, sem: 0, dia: 0, ej: 0 }
    );
    const { pctMes, semanas } = ritmoDivisionExport(tot.techo, tot.ej, tot.sem);
    filas.push({
      agrupador: "TOTAL GENERAL",
      techo: tot.techo,
      quincenal: tot.quinc,
      semanal: tot.sem,
      diario: tot.dia,
      ejecutado: tot.ej,
      semanas,
      porcentaje: pctMes,
      estado: estadoDivisionExport(tot.techo, tot.ej),
    });
    return filas;
  }, [agrupadoresDivisionFiltrados]);

  const exportDivisionAgrupador = useMemo(
    () =>
      exportConfigDivisionAgrupador({
        nota,
        filas: filasExportDivisionAgr,
        filtros: filtrosExportDivision,
      }),
    [nota, filasExportDivisionAgr, filtrosExportDivision]
  );

  const filasExportDivisionServicios = useMemo(
    () =>
      serviciosDivisionFiltrados.map((row) => ({
        codigo_cups: row.codigo_cups,
        servicio: row.servicio_nt || row.servicio_tmpbi1,
        agrupador: row.agrupador,
        techo: row.techo_mensual,
        quincenal: row.cupo_quincenal,
        semanal: row.cupo_semanal,
        diario: row.cupo_diario,
        ejecutado: row.ejecutado_real,
        estado: estadoDivisionExport(row.techo_mensual, row.ejecutado_real),
      })),
    [serviciosDivisionFiltrados]
  );

  const exportDivisionServicios = useMemo(() => {
    const cfg = exportConfigDivisionServicios({
      nota,
      filas: filasExportDivisionServicios,
      filtros: filtrosExportDivision,
    });
    return {
      ...cfg,
      totalFilasReferencia: serviciosDivisionFiltrados?.length ?? 0,
    };
  }, [nota, filasExportDivisionServicios, filtrosExportDivision, serviciosDivisionFiltrados]);

  const filasExportDivisionMatriz = useMemo(
    () =>
      agrupadoresDivisionFiltrados.map((row) => {
        const out = { agrupador: row.agrupador };
        MESES_GRAFICA.forEach((m, idx) => {
          const numMes = idx + 1;
          const mc = row.meses?.[String(numMes)] || {};
          const { techoCelda, ejecutadoCelda } = valoresCeldaMatrizExport(
            escalaMatrizDivision,
            divAnio,
            mc,
            numMes,
            row.techo_mensual
          );
          out[`${m.key}_techo`] = techoCelda;
          out[`${m.key}_ej`] = ejecutadoCelda;
        });
        return out;
      }),
    [agrupadoresDivisionFiltrados, escalaMatrizDivision, divAnio, MESES_GRAFICA]
  );

  const exportDivisionMatriz = useMemo(
    () =>
      exportConfigDivisionMatriz({
        nota,
        filas: filasExportDivisionMatriz,
        mesesGrafica: MESES_GRAFICA,
        filtros: filtrosExportDivision,
      }),
    [nota, filasExportDivisionMatriz, filtrosExportDivision]
  );

  return {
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
  };
}