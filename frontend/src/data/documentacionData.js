/** Mapa de enlaces profundos hacia la aplicación (App.jsx + data-tour). */
export const DESTINOS_APP = {
  HEADER_CONTRATOS: {
    dataTour: "selector-contrato",
    tour: "HEADER",
    vista: null,
  },
  NOTA_TECNICA_KPIS: {
    dataTour: "kpis-nota-tecnica",
    tour: "NOTA_TECNICA",
    vista: "NOTA_TECNICA",
  },
  NOTA_TECNICA_JERARQUIA: {
    dataTour: "controles-jerarquia",
    tour: "NOTA_TECNICA",
    vista: "NOTA_TECNICA",
  },
  NOTA_TECNICA_CUPS: {
    dataTour: "btn-agregar-cups",
    tour: "NOTA_TECNICA",
    vista: "NOTA_TECNICA",
    expandFirst: true,
  },
  PACIENTES_PGP_FILTROS: {
    dataTour: "filtros-excluyentes-pgp",
    tour: "PACIENTES_PGP",
    vista: "PACIENTES_PGP",
  },
  PACIENTES_PGP_GRAFICAS: {
    dataTour: "graficas-mensuales-pgp",
    tour: "PACIENTES_PGP",
    vista: "PACIENTES_PGP",
    subVista: "MENSUAL",
  },
  PACIENTES_PGP_CONSOLIDADO: {
    dataTour: "tabla-consolidado-mensual-pgp",
    tour: "PACIENTES_PGP",
    vista: "PACIENTES_PGP",
    subVista: "MENSUAL",
  },
  PACIENTES_PGP_DETALLE: {
    dataTour: "tabla-detalle-pacientes-pgp",
    tour: "PACIENTES_PGP",
    vista: "PACIENTES_PGP",
    subVista: "DETALLE",
  },
  GUIA_INTERACTIVA: {
    dataTour: "guia-interactiva-switch",
    tour: "SIDEBAR",
    vista: null,
  },
  COMPARATIVO_PGP: {
    dataTour: "comp-filtros-bar",
    tour: "COMPARATIVO_PGP",
    vista: "COMPARATIVO_PGP",
  },
  COMPARATIVO_SERVICIOS: {
    dataTour: "comp-srv-filtros-bar",
    tour: "COMPARATIVO_SERVICIOS",
    vista: "COMPARATIVO_SERVICIOS",
  },
  DIVISION_MENSUAL: {
    dataTour: "div-filtros-bar",
    tour: "DIVISION_MENSUAL_DIA",
    vista: "DIVISION_MENSUAL_DIA",
  },
};

const bloque = (tipo, payload) => ({ tipo, ...payload });

export const manualUsuarioCapitulos = [
  {
    id: "mu-1-intro",
    numero: 1,
    titulo: "Introducción y acceso al sistema",
    icono: "🔐",
    tiempoLectura: "~3 min",
    destino: null,
    secciones: [
      {
        id: "mu-1-que-es",
        titulo: "¿Qué es Nota Técnica PGP?",
        bloques: [
          bloque("parrafo", {
            html: "La plataforma <b>Nota Técnica PGP</b> de la <b>Fundación La Liga Ama Salvar Vidas</b> permite cargar, editar y auditar contratos por capitación (PGP): presupuesto por agrupadores y CUPS, cotizaciones nuevas, y cruce con ejecución real en Oracle (Sanitas 10243/10244).",
          }),
          bloque("callout", {
            variante: "regla",
            titulo: "Regla de negocio",
            html: "Los procedimientos en estado <b>COTIZACIONES</b> no suman a los KPIs contractuales en firme hasta pasar a <b>OK</b>.",
          }),
        ],
      },
      {
        id: "mu-1-login",
        titulo: "Autenticación y roles",
        bloques: [
          bloque("pasos", {
            items: [
              "Ingrese usuario y contraseña institucionales en la pantalla de login.",
              "El backend valida contra la tabla Oracle <code>INTRANET_USUARIOS</code> (solo lectura).",
              "Recibe un token JWT (12 h) usado en el encabezado <code>Authorization: Bearer</code>.",
            ],
          }),
          bloque("callout", {
            variante: "seguridad",
            titulo: "Roles",
            html: "<b>ADMINISTRADOR</b>: <code>PORTAL_ROL</code>, <code>ID_CLASE = 1</code> o <code>ID = 0</code>. <b>USUARIO</b>: resto de cuentas activas (<code>ESTADO = 1</code>).",
          }),
        ],
      },
    ],
  },
  {
    id: "mu-2-contratos",
    numero: 2,
    titulo: "Gestión de contratos y pestañas EPS",
    icono: "📁",
    tiempoLectura: "~4 min",
    destino: "HEADER_CONTRATOS",
    secciones: [
      {
        id: "mu-2-selector",
        titulo: "Selector y pestañas",
        bloques: [
          bloque("pasos", {
            items: [
              "<badge>Selector</badge> Elija la Nota Técnica activa (consecutivo, contratante, especialidad).",
              "<badge>+ Nueva Pestaña</badge> Limpia la vista para crear otro contrato sin borrar los existentes.",
              "<badge>Importar Excel</badge> Carga la plantilla oficial <code>.xlsx</code> a tablas <code>NT_*</code>.",
              "<badge>Guardar Cambios</badge> Persiste población, frecuencias, tarifas y estados en Oracle.",
            ],
          }),
          bloque("callout", {
            variante: "consejo",
            titulo: "Consejo",
            html: "Con una nota ya cargada, la importación queda bloqueada hasta usar <b>+ Nueva Pestaña</b>.",
          }),
        ],
        destino: "HEADER_CONTRATOS",
      },
    ],
  },
  {
    id: "mu-3-kpis",
    numero: 3,
    titulo: "KPIs globales del contrato",
    icono: "📊",
    tiempoLectura: "~3 min",
    destino: "NOTA_TECNICA_KPIS",
    secciones: [
      {
        id: "mu-3-indicadores",
        titulo: "Panel NOTA TÉCNICA",
        bloques: [
          bloque("parrafo", {
            html: "<b>VALOR TOTAL DEL MES</b>: suma de costos mensuales de filas base (sin cotizaciones nuevas). <b>CXU</b>: costo por usuario (valor mes / población). <b>CONTRIBUTIVO / SUBSIDIADO</b>: reparto por <code>pct_contributivo</code> y <code>pct_subsidiado</code> de la cabecera.",
          }),
          bloque("callout", {
            variante: "regla",
            titulo: "Fórmulas en cliente",
            html: "Eventos año = frecuencia × población; eventos mes = eventos año / 12; costo total = eventos mes × costo medio evento; CXU fila = costo total / población.",
          }),
        ],
        destino: "NOTA_TECNICA_KPIS",
      },
    ],
  },
  {
    id: "mu-4-jerarquia",
    numero: 4,
    titulo: "Agrupadores y niveles 1 / 2",
    icono: "🗂️",
    tiempoLectura: "~2 min",
    destino: "NOTA_TECNICA_JERARQUIA",
    secciones: [
      {
        id: "mu-4-niveles",
        titulo: "Esquema tipo Excel",
        bloques: [
          bloque("pasos", {
            items: [
              "Botón <badge>1</badge>: colapsa todos los agrupadores (solo subtotales).",
              "Botón <badge>2</badge>: expande todos los CUPS.",
              "Botón <badge>+ / −</badge> por fila: control individual del agrupador.",
            ],
          }),
        ],
        destino: "NOTA_TECNICA_JERARQUIA",
      },
    ],
  },
  {
    id: "mu-5-cups",
    numero: 5,
    titulo: "Nuevos CUPS y cotizaciones",
    icono: "➕",
    tiempoLectura: "~4 min",
    destino: "NOTA_TECNICA_CUPS",
    secciones: [
      {
        id: "mu-5-flujo",
        titulo: "Flujo COTIZACIONES ↔ OK",
        bloques: [
          bloque("pasos", {
            items: [
              "Dentro de un agrupador, pulse <badge>+ CUPS</badge> y complete código, descripción, frecuencia y costo.",
              "El ítem nace como <badge>COTIZACIONES</badge> (editable en línea).",
              "Al aprobar, cambie a <badge>OK ✓</badge>; desde entonces cuenta en KPIs globales al guardar.",
            ],
          }),
          bloque("callout", {
            variante: "regla",
            titulo: "API",
            html: "Creación: <code>POST /api/agrupadores/{id}/cups</code>. Estado: <code>PATCH /api/detalle-cups/{id}/estado</code>.",
          }),
        ],
        destino: "NOTA_TECNICA_CUPS",
      },
    ],
  },
  {
    id: "mu-6-observaciones",
    numero: 6,
    titulo: "Observaciones y eliminación segura",
    icono: "💬",
    tiempoLectura: "~2 min",
    destino: "NOTA_TECNICA_CUPS",
    secciones: [
      {
        id: "mu-6-obs",
        titulo: "Documentar y borrar",
        bloques: [
          bloque("parrafo", {
            html: "Use <badge>Obs.</badge> para registrar justificaciones (máx. 4000 caracteres en <code>NT_DETALLE_CUPS.OBSERVACION</code>). Solo los CUPS nuevos pueden eliminarse con la papelera (<code>DELETE</code> lógico en API).",
          }),
        ],
        destino: "NOTA_TECNICA_CUPS",
      },
    ],
  },
  {
    id: "mu-7-pgp-filtros",
    numero: 7,
    titulo: "Pacientes PGP y filtros",
    icono: "🔎",
    tiempoLectura: "~5 min",
    destino: "PACIENTES_PGP_FILTROS",
    secciones: [
      {
        id: "mu-7-filtros",
        titulo: "Filtros reactivos y vínculo CUPS ↔ Servicio",
        bloques: [
          bloque("pasos", {
            items: [
              "<b>Fecha inicio / fin</b> y <b>Empresa / Régimen</b> aplican al instante al consolidado y detalle.",
              "Desplegable <b>Servicio (tmpbi1)</b>: al elegir un servicio se autocompleta su <b>Código CUPS</b> cuando es único.",
              "Al digitar un <b>Código CUPS</b> específico se selecciona automáticamente el servicio asociado (vínculo bidireccional).",
              "<b>Agrupador Principal</b> (<code>agrupappal</code>) o <b>CIE-10 (dx1)</b> — exclusión mutua. Use <badge>Limpiar</badge> para restablecer.",
              "Los textos con debounce (300 ms) evitan consultas excesivas; <badge>Filtrar</badge> sigue disponible para forzar recarga.",
            ],
          }),
          bloque("callout", {
            variante: "consejo",
            titulo: "KPIs en vivo",
            html: "<b>Pacientes atendidos</b>, <b>Pacientes activos</b> en el rango y <b>Valor total PGP</b> se recalculan en cuanto cambian los filtros aplicados.",
          }),
          bloque("callout", {
            variante: "regla",
            titulo: "Solo lectura BI",
            html: "Consultas PGP son <b>SELECT</b> sobre <code>tmpbi1</code>, <code>india</code>, <code>hiloc</code> (tarifa DN, sin fuente AC).",
          }),
        ],
        destino: "PACIENTES_PGP_FILTROS",
      },
    ],
  },
  {
    id: "mu-8-graficas",
    numero: 8,
    titulo: "Gráficas interactivas",
    icono: "📈",
    tiempoLectura: "~3 min",
    destino: "PACIENTES_PGP_GRAFICAS",
    secciones: [
      {
        id: "mu-8-charts",
        titulo: "Recharts mensual y ranking",
        bloques: [
          bloque("parrafo", {
            html: "Barras de <b>Pacientes Atendidos</b> y área de <b>Valor Total PGP ($)</b> por mes. Ranking por <b>Agrupador Principal (<code>agrupappal</code>)</b>. En <b>Comparativo y Alertas PGP</b> se cruza el techo mensual de la Nota Técnica (sin <code>COTIZACIONES</code>) contra la ejecución real por <code>agrupappal</code>.",
          }),
        ],
        destino: "PACIENTES_PGP_GRAFICAS",
      },
    ],
  },
  {
    id: "mu-9-subvistas",
    numero: 9,
    titulo: "Consolidado vs. detalle paciente",
    icono: "📅",
    tiempoLectura: "~4 min",
    destino: "PACIENTES_PGP_CONSOLIDADO",
    secciones: [
      {
        id: "mu-9-matriz",
        titulo: "Matriz Ene–Dic y detalle",
        bloques: [
          bloque("parrafo", {
            html: "<b>Consolidado</b>: filas Pacientes/Total por empresa y meses; pies <b>TOTAL CONSOLIDADO · Todas las Empresas</b> y <b>· Valor ($)</b>. <b>Detalle</b>: atención individual paginada (50 por página) con dx1, agrupador y valor.",
          }),
        ],
        destino: "PACIENTES_PGP_CONSOLIDADO",
        destinoSecundario: "PACIENTES_PGP_DETALLE",
      },
    ],
  },
  {
    id: "mu-10-nav",
    numero: 10,
    titulo: "Navegación, sesiones y roles",
    icono: "🧭",
    tiempoLectura: "~4 min",
    destino: "GUIA_INTERACTIVA",
    secciones: [
      {
        id: "mu-10-sidebar",
        titulo: "Menú lateral y aislamiento por pestaña",
        bloques: [
          bloque("parrafo", {
            html: "El <b>menú lateral colapsable</b> concentra contrato activo, importación Excel, guardado y todas las vistas de auditoría PGP. Cada pestaña del navegador mantiene su propia sesión en <code>sessionStorage</code> (nota seleccionada, filtros y vista activa).",
          }),
          bloque("callout", {
            variante: "seguridad",
            titulo: "Administrador vs. Lector",
            html: "<b>Administrador</b>: gestión de usuarios y control de accesos. <b>Lector</b>: consulta y auditoría sin módulo de usuarios.",
          }),
        ],
      },
    ],
  },
  {
    id: "mu-11-progresiva",
    numero: 11,
    titulo: "Tarjetas y gráficas con pulso (divulgación progresiva)",
    icono: "✨",
    tiempoLectura: "~3 min",
    destino: null,
    secciones: [
      {
        id: "mu-11-kpis",
        titulo: "Mostrar tarjetas / Mostrar gráfica(s)",
        bloques: [
          bloque("parrafo", {
            html: "En <b>Comparativo</b>, <b>Servicios Específicos</b>, <b>Datos y Pacientes</b> y <b>División Mensual / Día</b>, las tarjetas KPI y gráficas inician <b>cerradas</b> para priorizar tablas de auditoría. Los botones con animación magenta <span class=\"text-[#D81B60] font-bold\">Mostrar tarjetas</span> / <span class=\"text-[#D81B60] font-bold\">Mostrar gráfica(s)</span> las despliegan cuando las necesite.",
          }),
        ],
      },
    ],
  },
  {
    id: "mu-12-comparativo",
    numero: 12,
    titulo: "Comparativo y Alertas PGP",
    icono: "⚖️",
    tiempoLectura: "~5 min",
    destino: "COMPARATIVO_PGP",
    secciones: [
      {
        id: "mu-12-auditoria",
        titulo: "Desviaciones y alertas",
        bloques: [
          bloque("pasos", {
            items: [
              "Compare techo mensual pactado (Nota Técnica, sin <badge>COTIZACIONES</badge>) vs. ejecutado real en <code>tmpbi1</code> por agrupador.",
              "Filtre por año, mes, empresa y <b>Agrupador</b> (desplegable buscable con flecha animada).",
              "Abra <badge>Ver Alertas PGP</badge> para críticas y preventivas; use <badge>Auditar ↗</badge> para saltar a pacientes.",
            ],
          }),
        ],
      },
    ],
  },
  {
    id: "mu-13-servicios",
    numero: 13,
    titulo: "Servicios Específicos (CUPS)",
    icono: "🧪",
    tiempoLectura: "~5 min",
    destino: "COMPARATIVO_SERVICIOS",
    secciones: [
      {
        id: "mu-13-cruce",
        titulo: "NT_DETALLE_CUPS vs. tmpbi1",
        bloques: [
          bloque("parrafo", {
            html: "Solo se listan CUPS contratados en la Nota Técnica cruzados con facturación real. Barra de filtros en <b>una línea</b>: año, mes, empresa, estado (<badge>CRÍTICA</badge>, <badge>PREVENTIVA</badge>, <badge>OK</badge>, <badge>SIN CONSUMO</badge>) y búsqueda CUPS/servicio; los datos se recalculan al cambiar cualquier filtro.",
          }),
          bloque("callout", {
            variante: "consejo",
            titulo: "Tabla paginada",
            html: "Ordene por <b>Ejecutado ($)</b> con clic en encabezados. Gráfica <b>Top 15</b> colapsable sobre la tabla.",
          }),
        ],
      },
    ],
  },
  {
    id: "mu-14-division",
    numero: 14,
    titulo: "División Mensual / Día",
    icono: "📆",
    tiempoLectura: "~6 min",
    destino: "DIVISION_MENSUAL",
    secciones: [
      {
        id: "mu-14-formulas",
        titulo: "Prorrateo presupuestal",
        bloques: [
          bloque("pasos", {
            items: [
              "<b>Quincenal</b>: Techo mensual ÷ 2",
              "<b>Semanal</b>: Techo mensual ÷ 4",
              "<b>Diario</b>: Techo mensual ÷ días exactos del mes (28/29, 30 o 31)",
            ],
          }),
          bloque("callout", {
            variante: "regla",
            titulo: "Tres vistas y filtros contextuales",
            html: "<b>1. Agrupador</b> y <b>3. Matriz Ene–Dic</b> muestran solo filtro <b>Agrupador</b>. <b>2. Servicio (CUPS)</b> muestra <b>Servicio</b> y <b>Código CUPS</b>. En la matriz anual, la escala divide techo y <b>Ej:</b> (ejecutado real); el techo pactado mensual de la NT es el mismo monto contractual por mes y <b>Ej:</b> varía según lo facturado en cada mes.",
          }),
        ],
      },
    ],
  },
  {
    id: "mu-15-guia",
    numero: 15,
    titulo: "Guía interactiva (Driver.js)",
    icono: "🎯",
    tiempoLectura: "~2 min",
    destino: "GUIA_INTERACTIVA",
    secciones: [
      {
        id: "mu-15-tour",
        titulo: "Activar recorridos",
        bloques: [
          bloque("pasos", {
            items: [
              "Encienda el switch <b>Guía interactiva</b> en el menú lateral: inicia el tour de la <b>vista actual</b> y expande el menú si estaba colapsado.",
              "Al cerrar o finalizar, la guía se apaga sola; vuelva a activarla cuando quiera.",
              "Desde el menú desplegable elija recorridos por módulo (Nota Técnica, Pacientes, Comparativo, Servicios, División). Los pasos sin elemento visible se omiten automáticamente.",
            ],
          }),
        ],
      },
    ],
  },
];

export const documentacionTecnicaCapitulos = [
  {
    id: "dt-1-stack",
    numero: 1,
    titulo: "Arquitectura y stack",
    icono: "🏗️",
    tiempoLectura: "~4 min",
    secciones: [
      {
        id: "dt-1-componentes",
        titulo: "Componentes",
        bloques: [
          bloque("diagrama", {}),
          bloque("parrafo", {
            html: "<b>Frontend</b>: React 18.3, Vite 5.4, Tailwind 3.4, Recharts 3.11, Driver.js 1.14. <b>Backend</b>: FastAPI 0.115, Uvicorn 0.30, python-oracledb 2.4, openpyxl 3.1, PyJWT 2.9.",
          }),
        ],
      },
    ],
  },
  {
    id: "dt-2-auth",
    numero: 2,
    titulo: "Autenticación y sesiones",
    icono: "🔑",
    tiempoLectura: "~3 min",
    secciones: [
      {
        id: "dt-2-jwt",
        titulo: "Login y JWT",
        bloques: [
          bloque("endpoint", {
            metodo: "POST",
            ruta: "/api/auth/login",
            body: '{ "usuario": "string", "password": "string" }',
            respuesta:
              '{ "access_token": "...", "token_type": "bearer", "user": { "id", "usuario", "nombre", "rol" } }',
          }),
          bloque("callout", {
            variante: "seguridad",
            titulo: "Hashes soportados",
            html: "SHA-1 (40 hex, estándar intranet), bcrypt, SHA-256 o texto legado en <code>CONTRASENA</code>.",
          }),
        ],
      },
    ],
  },
  {
    id: "dt-3-nt",
    numero: 3,
    titulo: "Modelo NT_* y JSON",
    icono: "🗄️",
    tiempoLectura: "~5 min",
    secciones: [
      {
        id: "dt-3-tablas",
        titulo: "Persistencia Nota Técnica",
        bloques: [
          bloque("parrafo", {
            html: "<code>NT_CABECERA</code> (población, % régimen, <code>CLAUSULAS_JSON</code> CLOB). <code>NT_AGRUPADORES</code> / <code>NT_DETALLE_CUPS</code> (CUPS, frecuencias, <code>OBSERVACION VARCHAR2(4000)</code>, <code>ESTADO_CONTRATACION</code>).",
          }),
          bloque("codigo", {
            lenguaje: "json",
            titulo: "CLAUSULAS_JSON",
            contenido:
              '{\n  "clausulas": [ ... ],\n  "contratacion_estados": { "12345": "OK" }\n}',
          }),
        ],
      },
    ],
  },
  {
    id: "dt-4-pgp-read",
    numero: 4,
    titulo: "Lectura tmpbi1 / india / hiloc",
    icono: "🔬",
    tiempoLectura: "~5 min",
    secciones: [
      {
        id: "dt-4-agrupador",
        titulo: "Agrupador diagnóstico",
        bloques: [
          bloque("codigo", {
            lenguaje: "sql",
            titulo: "Mapa CIE-10 → locnom",
            contenido:
              "SELECT UPPER(TRIM(i.diacod)), MIN(TRIM(h.locnom))\nFROM india i\nJOIN hiloc h ON i.diasub = h.loccod\nWHERE i.diacod IS NOT NULL AND h.locnom IS NOT NULL\nGROUP BY UPPER(TRIM(i.diacod))",
          }),
          bloque("callout", {
            variante: "seguridad",
            titulo: "Política",
            html: "PGP: únicamente <b>SELECT</b>. Sin DDL/DML en vistas clínicas. Fallback <code>OTROS</code> si <code>dx1</code> no cruza.",
          }),
        ],
      },
    ],
  },
  {
    id: "dt-5-perf",
    numero: 5,
    titulo: "Rendimiento y caché",
    icono: "⚡",
    tiempoLectura: "~4 min",
    secciones: [
      {
        id: "dt-5-cache",
        titulo: "Optimizaciones",
        bloques: [
          bloque("pasos", {
            items: [
              "Fechas SARGables: <code>t.fecha >= TO_DATE(...) AND t.fecha < TO_DATE(...)+1</code> (sin TRUNC en WHERE).",
              "Caché CIE-10 TTL 6 h (<code>obtener_mapa_cie10</code>).",
              "Resumen PGP: <code>GROUPING SETS</code> + pivote Python.",
              "Caché respuesta PGP 60 s; <code>arraysize=5000</code>; frontend <code>AbortController</code>.",
            ],
          }),
        ],
      },
    ],
  },
  {
    id: "dt-6-api",
    numero: 6,
    titulo: "Catálogo REST FastAPI",
    icono: "🔌",
    tiempoLectura: "~8 min",
    secciones: [
      {
        id: "dt-6-endpoints",
        titulo: "Endpoints",
        bloques: [
          bloque("endpoint", {
            metodo: "GET",
            ruta: "/api/health",
            respuesta: '{ "status": "ok", "oracle": { ... } }',
          }),
          bloque("endpoint", {
            metodo: "GET",
            ruta: "/api/notas-tecnicas",
            auth: true,
          }),
          bloque("endpoint", {
            metodo: "POST",
            ruta: "/api/notas-tecnicas/importar",
            auth: true,
            body: "multipart file (.xlsx)",
          }),
          bloque("endpoint", {
            metodo: "GET",
            ruta: "/api/notas-tecnicas/{id_nota}",
            auth: true,
          }),
          bloque("endpoint", {
            metodo: "PUT",
            ruta: "/api/notas-tecnicas/{id_nota}",
            auth: true,
            body: '{ "poblacion", "detalles": [{ "id_detalle", "frecuencia_anual", "costo_medio_evento", ... }] }',
          }),
          bloque("endpoint", {
            metodo: "POST",
            ruta: "/api/notas-tecnicas/{id_nota}/agrupadores",
            auth: true,
          }),
          bloque("endpoint", {
            metodo: "POST",
            ruta: "/api/agrupadores/{id_agrupador}/cups",
            auth: true,
          }),
          bloque("endpoint", {
            metodo: "PATCH",
            ruta: "/api/detalle-cups/{id_detalle}/observacion",
            auth: true,
          }),
          bloque("endpoint", {
            metodo: "PATCH",
            ruta: "/api/detalle-cups/{id_detalle}/estado",
            auth: true,
          }),
          bloque("endpoint", {
            metodo: "DELETE",
            ruta: "/api/detalle-cups/{id_detalle}",
            auth: true,
          }),
          bloque("endpoint", {
            metodo: "GET",
            ruta: "/api/notas-tecnicas/{id_nota}/pgp-resumen-mensual",
            auth: true,
            query:
              "fecha_inicio, fecha_fin, codempresa, agrupappal, codserv, agrupador, dx1 → data, ranking_agrupappal, agrupadores, pacientes_unicos_rango",
          }),
          bloque("endpoint", {
            metodo: "GET",
            ruta: "/api/notas-tecnicas/{id_nota}/pgp-detalle-pacientes",
            auth: true,
            query: "mismos filtros que resumen",
          }),
          bloque("endpoint", {
            metodo: "GET",
            ruta: "/api/notas-tecnicas/{id_nota}/exportar",
            auth: true,
            respuesta: "stream application/vnd... (Excel)",
          }),
        ],
      },
    ],
  },
  {
    id: "dt-7-fe",
    numero: 7,
    titulo: "Frontend y estado",
    icono: "⚛️",
    tiempoLectura: "~4 min",
    secciones: [
      {
        id: "dt-7-app",
        titulo: "App.jsx",
        bloques: [
          bloque("parrafo", {
            html: "Monolito React: cálculos KPI en <code>useMemo(calculos)</code>, carga PGP paralela <code>Promise.allSettled</code>, tooltips Recharts, tours en <code>guiaInteractiva.js</code>, documentación en <code>/documentacion</code>.",
          }),
        ],
      },
    ],
  },
  {
    id: "dt-8-deploy",
    numero: 8,
    titulo: "Despliegue y variables",
    icono: "🚀",
    tiempoLectura: "~3 min",
    secciones: [
      {
        id: "dt-8-env",
        titulo: "Entorno",
        bloques: [
          bloque("codigo", {
            lenguaje: "env",
            titulo: "Backend (.env)",
            contenido:
              "SCSE_DB_USER / SCSE_DB_PASSWD\nSCSE_DB_IP / SCSE_DB_PORT / SCSE_DB_DATABASE\nJWT_SECRET\n\nFrontend: VITE_API_URL=http://localhost:8000/api",
          }),
          bloque("parrafo", {
            html: "Dev: Uvicorn :8000 + Vite :5173. Docker: puertos 4296 (API) y 3924 (web). Ver <code>INICIAR_SERVIDORES.txt</code>.",
          }),
        ],
      },
    ],
  },
];

export function buildSearchIndex() {
  const items = [];
  const pushCap = (cap, modo) => {
    cap.secciones.forEach((sec) => {
      const texto = sec.bloques
        .map((b) => {
          if (b.html) return b.html.replace(/<[^>]+>/g, " ");
          if (b.contenido) return b.contenido;
          if (b.items) return b.items.join(" ");
          if (b.ruta) return `${b.metodo} ${b.ruta}`;
          return "";
        })
        .join(" ");
      items.push({
        id: `${modo}-${cap.id}-${sec.id}`,
        capituloId: cap.id,
        seccionId: sec.id,
        modo,
        titulo: `${cap.titulo} · ${sec.titulo}`,
        preview: texto.slice(0, 140),
        destino: sec.destino || cap.destino,
      });
    });
  };
  manualUsuarioCapitulos.forEach((c) => pushCap(c, "manual"));
  documentacionTecnicaCapitulos.forEach((c) => pushCap(c, "tecnica"));
  return items;
}