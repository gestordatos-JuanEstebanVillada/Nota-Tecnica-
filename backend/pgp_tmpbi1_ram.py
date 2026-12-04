"""
Caché en RAM (SQLite :memory:) de filas tmpbi1 por año para filtros PGP instantáneos.
Solo SELECT en Oracle al cargar / refrescar.
"""

from __future__ import annotations

import re
import sqlite3
import threading
import time
import unicodedata
from typing import Callable, Optional

_RAM_SCHEMA = """
CREATE TABLE IF NOT EXISTS pgp_tmpbi1_ram (
    anio INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    mes TEXT,
    agrupaempresa TEXT,
    tarifa TEXT,
    codempresa TEXT,
    empresa TEXT,
    fuente TEXT,
    concepto TEXT,
    servicio TEXT,
    codserv TEXT,
    agrupappal TEXT,
    agrupappal_norm TEXT,
    agrupserv1 TEXT,
    identificacion TEXT,
    paciente_id TEXT,
    nombre_paciente TEXT,
    dx1 TEXT,
    dx1nom TEXT,
    total REAL,
    cantidad REAL,
    medico TEXT,
    especialidad TEXT,
    agrupador_cie10 TEXT
);
CREATE INDEX IF NOT EXISTS idx_ram_anio_fecha ON pgp_tmpbi1_ram (anio, fecha);
CREATE INDEX IF NOT EXISTS idx_ram_filtros ON pgp_tmpbi1_ram (anio, codempresa, agrupappal_norm, codserv, dx1);
CREATE INDEX IF NOT EXISTS idx_ram_servicio ON pgp_tmpbi1_ram (anio, servicio);
"""

_INSERT_SQL = """
INSERT INTO pgp_tmpbi1_ram (
    anio, fecha, mes, agrupaempresa, tarifa, codempresa, empresa, fuente, concepto,
    servicio, codserv, agrupappal, agrupappal_norm, agrupserv1, identificacion,
    paciente_id, nombre_paciente, dx1, dx1nom, total, cantidad, medico, especialidad,
    agrupador_cie10
) VALUES (
    :anio, :fecha, :mes, :agrupaempresa, :tarifa, :codempresa, :empresa, :fuente, :concepto,
    :servicio, :codserv, :agrupappal, :agrupappal_norm, :agrupserv1, :identificacion,
    :paciente_id, :nombre_paciente, :dx1, :dx1nom, :total, :cantidad, :medico, :especialidad,
    :agrupador_cie10
)
"""


def normalizar_nombre_agrupador(texto: str) -> str:
    if not texto:
        return ""
    sin_tildes = "".join(
        c
        for c in unicodedata.normalize("NFD", str(texto).upper().strip())
        if unicodedata.category(c) != "Mn"
    )
    sin_puntuacion = re.sub(r"[,;:\-\(\)\/\.]+", " ", sin_tildes)
    return re.sub(r"\s+", " ", sin_puntuacion).strip()


class PgpTmpbi1RamStore:
    def __init__(self) -> None:
        self._conn = sqlite3.connect(":memory:", check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._sql_lock = threading.RLock()
        self._year_locks: dict[int, threading.Lock] = {}
        self._year_loaded: set[int] = set()
        self._year_loaded_ts: dict[int, float] = {}
        with self._sql_lock:
            self._conn.executescript(_RAM_SCHEMA)
            self._conn.commit()

    def _lock_for_year(self, anio: int) -> threading.Lock:
        if anio not in self._year_locks:
            self._year_locks[anio] = threading.Lock()
        return self._year_locks[anio]

    def years_loaded(self) -> set[int]:
        return set(self._year_loaded)

    def ensure_years(
        self,
        oracle_cur,
        years: list[int],
        mapa_cie10: dict,
        *,
        configurar_cursor: Callable,
        col_nombre: Optional[str],
        col_cant: Optional[str],
        col_pac: str,
        medico_disponible: bool,
    ) -> None:
        for anio in sorted(set(years)):
            self._ensure_year(
                oracle_cur,
                anio,
                mapa_cie10,
                configurar_cursor=configurar_cursor,
                col_nombre=col_nombre,
                col_cant=col_cant,
                col_pac=col_pac,
                medico_disponible=medico_disponible,
            )

    def _ensure_year(
        self,
        oracle_cur,
        anio: int,
        mapa_cie10: dict,
        *,
        configurar_cursor: Callable,
        col_nombre: Optional[str],
        col_cant: Optional[str],
        col_pac: str,
        medico_disponible: bool,
        force: bool = False,
    ) -> None:
        if not force and anio in self._year_loaded:
            return
        year_lock = self._lock_for_year(anio)
        with year_lock:
            if not force and anio in self._year_loaded:
                return
            self._load_year_from_oracle(
                oracle_cur,
                anio,
                mapa_cie10,
                configurar_cursor=configurar_cursor,
                col_nombre=col_nombre,
                col_cant=col_cant,
                col_pac=col_pac,
                medico_disponible=medico_disponible,
            )
            self._year_loaded.add(anio)
            self._year_loaded_ts[anio] = time.time()

    def refresh_year_background(
        self,
        oracle_cur,
        anio: int,
        mapa_cie10: dict,
        *,
        configurar_cursor: Callable,
        col_nombre: Optional[str],
        col_cant: Optional[str],
        col_pac: str,
        medico_disponible: bool,
    ) -> None:
        self._ensure_year(
            oracle_cur,
            anio,
            mapa_cie10,
            configurar_cursor=configurar_cursor,
            col_nombre=col_nombre,
            col_cant=col_cant,
            col_pac=col_pac,
            medico_disponible=medico_disponible,
            force=True,
        )

    def _load_year_from_oracle(
        self,
        oracle_cur,
        anio: int,
        mapa_cie10: dict,
        *,
        configurar_cursor: Callable,
        col_nombre: Optional[str],
        col_cant: Optional[str],
        col_pac: str,
        medico_disponible: bool,
    ) -> None:
        f_ini = f"{anio}-01-01"
        f_fin = f"{anio}-12-31"
        col_nombre_sql = f"TRIM(t.{col_nombre})" if col_nombre else "''"
        col_cant_sql = f"NVL(t.{col_cant}, 1)" if col_cant else "1"
        medico_sel = "TRIM(t.medico)" if medico_disponible else "CAST(NULL AS VARCHAR2(4000))"
        esp_sel = "TRIM(t.especialidad)" if medico_disponible else "CAST(NULL AS VARCHAR2(4000))"

        configurar_cursor(oracle_cur)
        oracle_cur.execute(
            f"""
            SELECT /*+ PARALLEL(t, 4) */
                TO_CHAR(TRUNC(t.fecha), 'YYYY-MM-DD') AS fecha,
                TO_CHAR(t.fecha, 'YYYY-MM') AS mes,
                t.agrupaempresa,
                t.tarifa,
                t.codempresa,
                t.empresa,
                t.fuente,
                TRIM(t.concepto) AS concepto,
                TRIM(t.servicio) AS servicio,
                TRIM(t.codserv) AS codserv,
                TRIM(t.agrupappal) AS agrupappal,
                TRIM(t.agrupserv1) AS agrupserv1,
                TRIM(t.identificacion) AS identificacion,
                TRIM(t.{col_pac}) AS paciente_id,
                {col_nombre_sql} AS nombre_paciente,
                TRIM(t.dx1) AS dx1,
                TRIM(t.dx1nom) AS dx1nom,
                NVL(t.total, 0) AS total,
                {col_cant_sql} AS cantidad,
                {medico_sel} AS medico,
                {esp_sel} AS especialidad
            FROM tmpbi1 t
            WHERE t.tarifa = 'DN'
              AND (t.fuente <> 'AC' OR t.fuente IS NULL)
              AND t.codempresa IN ('10243', '10244')
              AND t.fecha >= TO_DATE(:fecha_inicio, 'YYYY-MM-DD')
              AND t.fecha < TO_DATE(:fecha_fin, 'YYYY-MM-DD') + 1
            """,
            {"fecha_inicio": f_ini, "fecha_fin": f_fin},
        )

        dx_to_agr = mapa_cie10.get("dx_to_agrupador", {})
        batch: list[dict] = []
        batch_size = 8000

        with self._sql_lock:
            self._conn.execute("DELETE FROM pgp_tmpbi1_ram WHERE anio = ?", (anio,))
            self._conn.commit()

        while True:
            rows = oracle_cur.fetchmany(batch_size)
            if not rows:
                break
            for row in rows:
                dx1_val = str(row[15] or "").strip()
                dx_up = dx1_val.upper()
                agr_cie = dx_to_agr.get(dx_up, "OTROS") if dx_up else "OTROS"
                agrup_raw = str(row[10] or "").strip()
                batch.append(
                    {
                        "anio": anio,
                        "fecha": row[0],
                        "mes": row[1],
                        "agrupaempresa": row[2],
                        "tarifa": row[3],
                        "codempresa": row[4],
                        "empresa": row[5],
                        "fuente": row[6],
                        "concepto": row[7],
                        "servicio": row[8],
                        "codserv": row[9],
                        "agrupappal": agrup_raw,
                        "agrupappal_norm": normalizar_nombre_agrupador(agrup_raw),
                        "agrupserv1": row[11],
                        "identificacion": row[12],
                        "paciente_id": row[13],
                        "nombre_paciente": str(row[14] or "").strip() if col_nombre else "",
                        "dx1": dx1_val,
                        "dx1nom": str(row[16] or "").strip(),
                        "total": float(row[17] or 0),
                        "cantidad": float(row[18] or 1),
                        "medico": row[19],
                        "especialidad": row[20] if len(row) > 20 else None,
                        "agrupador_cie10": agr_cie,
                    }
                )
            if batch:
                with self._sql_lock:
                    self._conn.executemany(_INSERT_SQL, batch)
                    self._conn.commit()
                batch.clear()

        with self._sql_lock:
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_ram_anio_fecha ON pgp_tmpbi1_ram (anio, fecha)")
            self._conn.execute(
                "CREATE INDEX IF NOT EXISTS idx_ram_filtros ON pgp_tmpbi1_ram "
                "(anio, codempresa, agrupappal_norm, codserv, dx1)"
            )
            self._conn.execute("CREATE INDEX IF NOT EXISTS idx_ram_servicio ON pgp_tmpbi1_ram (anio, servicio)")
            self._conn.commit()

    def _build_where(
        self,
        f_ini: str,
        f_fin: str,
        codempresa: str,
        agrupador: str,
        dx1: str,
        agrupappal: str,
        codserv: str,
        mapa_cie10: dict,
        *,
        aplicar_filtro_agrupappal: bool = True,
        aplicar_filtro_codserv: bool = True,
        servicio: str = "",
        anios: Optional[list[int]] = None,
    ) -> tuple[str, dict, bool]:
        condiciones = [
            "tarifa = 'DN'",
            "(fuente <> 'AC' OR fuente IS NULL)",
            "fecha >= :fecha_inicio",
            "fecha <= :fecha_fin",
        ]
        params: dict = {"fecha_inicio": f_ini, "fecha_fin": f_fin}

        if anios:
            placeholders = ", ".join(f":anio_{i}" for i in range(len(anios)))
            condiciones.append(f"anio IN ({placeholders})")
            for i, a in enumerate(anios):
                params[f"anio_{i}"] = int(a)

        if codempresa in ("10243", "10244"):
            condiciones.append("codempresa = :codempresa")
            params["codempresa"] = codempresa
        else:
            condiciones.append("codempresa IN ('10243', '10244')")

        if (
            aplicar_filtro_agrupappal
            and agrupappal
            and agrupappal.strip()
            and agrupappal.strip().upper() != "ALL"
        ):
            condiciones.append("UPPER(TRIM(agrupappal)) = UPPER(TRIM(:agrupappal))")
            params["agrupappal"] = agrupappal.strip()

        codserv_limpio = (codserv or "").strip()
        if aplicar_filtro_codserv and codserv_limpio:
            condiciones.append("UPPER(TRIM(codserv)) LIKE :codserv_like")
            params["codserv_like"] = f"%{codserv_limpio.upper()}%"

        servicio_limpio = (servicio or "").strip()
        if servicio_limpio:
            condiciones.append("UPPER(TRIM(servicio)) LIKE :filtro_servicio")
            params["filtro_servicio"] = f"%{servicio_limpio.upper()}%"

        dx1 = (dx1 or "").strip()
        if dx1:
            condiciones.append(
                "(UPPER(TRIM(dx1)) LIKE '%' || UPPER(TRIM(:dx1)) || '%' "
                "OR UPPER(TRIM(dx1nom)) LIKE '%' || UPPER(TRIM(:dx1)) || '%')"
            )
            params["dx1"] = dx1
        elif agrupador and agrupador != "ALL":
            if agrupador == "OTROS":
                condiciones.append("agrupador_cie10 = 'OTROS'")
            else:
                agr_to_dxs = mapa_cie10.get("agrupador_to_dxs", {})
                codigos = agr_to_dxs.get(agrupador)
                if codigos is None:
                    agr_up = agrupador.strip().upper()
                    for nombre, cods in agr_to_dxs.items():
                        if nombre.strip().upper() == agr_up:
                            codigos = cods
                            break
                if not codigos:
                    return "1=0", params, True
                if len(codigos) <= 950:
                    binds = []
                    for i, cod in enumerate(codigos):
                        pname = f"dx_{i}"
                        binds.append(f":{pname}")
                        params[pname] = cod
                    condiciones.append(f"UPPER(TRIM(dx1)) IN ({', '.join(binds)})")
                else:
                    condiciones.append("UPPER(TRIM(agrupador_cie10)) = UPPER(TRIM(:agrupador))")
                    params["agrupador"] = agrupador.strip()

        return " AND ".join(condiciones), params, False

    def _years_for_range(self, f_ini: str, f_fin: str) -> list[int]:
        try:
            y1 = int(str(f_ini)[:4])
            y2 = int(str(f_fin)[:4])
        except (TypeError, ValueError):
            return []
        return list(range(min(y1, y2), max(y1, y2) + 1))

    def ready_for_range(self, f_ini: str, f_fin: str) -> bool:
        years = self._years_for_range(f_ini, f_fin)
        return bool(years) and all(y in self._year_loaded for y in years)

    def _execute(self, sql: str, params: dict):
        with self._sql_lock:
            cur = self._conn.execute(sql, params)
            return cur.fetchall()

    def query_resumen(
        self,
        mapa_cie10: dict,
        f_ini: str,
        f_fin: str,
        codempresa: str,
        agrupador: str,
        dx1: str,
        agrupappal: str,
        codserv: str,
        servicio: str,
        pivot_fn,
    ) -> tuple[list, int]:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, mapa_cie10,
            servicio=servicio, anios=years,
        )
        if vacio:
            return [], 0
        rows_mensuales = []
        sql_mes = f"""
            SELECT agrupaempresa, tarifa, codempresa, empresa,
                   CAST(substr(fecha, 6, 2) AS INTEGER) AS num_mes,
                   COUNT(DISTINCT identificacion) AS pacientes_unicos,
                   SUM(total) AS valor_total
            FROM pgp_tmpbi1_ram
            WHERE {where_sql}
            GROUP BY agrupaempresa, tarifa, codempresa, empresa,
                     CAST(substr(fecha, 6, 2) AS INTEGER)
        """
        for r in self._execute(sql_mes, params):
            rows_mensuales.append((r[0], r[1], r[2], r[3], r[4], r[5], r[6]))
        sql_pac = f"""
            SELECT COUNT(DISTINCT identificacion) FROM pgp_tmpbi1_ram WHERE {where_sql}
        """
        pac_rows = self._execute(sql_pac, params)
        pacientes_unicos_rango = int(pac_rows[0][0] or 0) if pac_rows else 0
        return pivot_fn(rows_mensuales), pacientes_unicos_rango

    def query_ranking_agrupappal(
        self, mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio
    ) -> list:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, mapa_cie10,
            servicio=servicio, anios=years,
        )
        if vacio:
            return []
        sql = f"""
            SELECT COALESCE(NULLIF(TRIM(agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL'),
                   SUM(total), COUNT(DISTINCT identificacion), COUNT(*)
            FROM pgp_tmpbi1_ram WHERE {where_sql}
            GROUP BY COALESCE(NULLIF(TRIM(agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL')
            ORDER BY 2 DESC
        """
        return [
            {"agrupappal": r[0], "nombre": r[0], "total": float(r[1] or 0),
             "pacientes": int(r[2] or 0), "registros": int(r[3] or 0)}
            for r in self._execute(sql, params)
        ]

    def query_por_agrupador(
        self, mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio
    ) -> list:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, mapa_cie10,
            servicio=servicio, anios=years,
        )
        if vacio:
            return []
        sql = f"""
            SELECT codempresa, UPPER(TRIM(dx1)), COUNT(*), SUM(total)
            FROM pgp_tmpbi1_ram WHERE {where_sql}
            GROUP BY codempresa, UPPER(TRIM(dx1))
        """
        dx_to_agr = mapa_cie10.get("dx_to_agrupador", {})
        acumulado_agr: dict[str, dict] = {}
        gran_total_valor = 0.0
        for codempresa, dx1_cod, registros, valor_total in self._execute(sql, params):
            agr = dx_to_agr.get(dx1_cod, "OTROS") if dx1_cod else "OTROS"
            val = float(valor_total or 0)
            regs = int(registros or 0)
            cod = str(codempresa or "")
            gran_total_valor += val
            if agr not in acumulado_agr:
                acumulado_agr[agr] = {
                    "agrupador": agr, "valorTotal": 0.0, "valor10243": 0.0,
                    "valor10244": 0.0, "registros": 0,
                }
            acumulado_agr[agr]["valorTotal"] += val
            acumulado_agr[agr]["registros"] += regs
            if cod == "10243":
                acumulado_agr[agr]["valor10243"] += val
            elif cod == "10244":
                acumulado_agr[agr]["valor10244"] += val
        por_agrupador = sorted(acumulado_agr.values(), key=lambda x: x["valorTotal"], reverse=True)
        for idx, item in enumerate(por_agrupador, start=1):
            item["ranking"] = idx
            item["porcentaje"] = (
                round((item["valorTotal"] / gran_total_valor) * 100, 2) if gran_total_valor > 0 else 0.0
            )
        return por_agrupador

    def query_detalle(
        self, mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv,
        orden_total: str, servicio: str,
    ) -> list:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, mapa_cie10,
            servicio=servicio, anios=years,
        )
        if vacio:
            return []
        orden_limpio = (orden_total or "default").strip().lower()
        if orden_limpio == "desc":
            order_by = "total DESC, fecha DESC, identificacion ASC"
        elif orden_limpio == "asc":
            order_by = "total ASC, fecha ASC, identificacion ASC"
        else:
            order_by = "fecha ASC, codempresa ASC, identificacion ASC"
        sql = f"""
            SELECT fecha, mes, agrupaempresa, tarifa, codempresa,
                CASE codempresa
                    WHEN '10243' THEN 'EPS SANITAS CONTRIBUTIVO'
                    WHEN '10244' THEN 'EPS SANITAS SUBSIDIADO'
                    ELSE empresa
                END,
                fuente, concepto, servicio, codserv, agrupappal, agrupserv1,
                identificacion, nombre_paciente, dx1, dx1nom, total
            FROM pgp_tmpbi1_ram WHERE {where_sql} ORDER BY {order_by}
        """
        dx_to_agr = mapa_cie10.get("dx_to_agrupador", {})
        registros = []
        for r in self._execute(sql, params):
            dx1_val = str(r[14] or "").strip()
            agrupador_row = dx_to_agr.get(dx1_val.upper(), "OTROS")
            registros.append({
                "fecha": r[0], "mes": r[1], "agrupaempresa": r[2], "tarifa": r[3],
                "codempresa": r[4], "empresa": r[5], "fuente": r[6] or "",
                "concepto": str(r[7] or "").strip(), "servicio": str(r[8] or "").strip(),
                "codserv": str(r[9] or "").strip(), "agrupappal": str(r[10] or "").strip(),
                "agrupserv1": str(r[11] or "").strip(), "agrupaserv1": str(r[11] or "").strip(),
                "identificacion": str(r[12] or ""), "nombres": str(r[13] or "").strip(),
                "agrupador": agrupador_row, "dx1": dx1_val,
                "dx1nom": str(r[15] or "").strip(), "total": float(r[16] or 0),
            })
        return registros

    def query_medicamentos(
        self, mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio,
        col_cant: Optional[str],
    ) -> list:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, mapa_cie10,
            servicio=servicio, anios=years,
        )
        if vacio:
            return []
        cantidad_sql = "SUM(cantidad)" if col_cant else "COUNT(*)"
        where_concepto = f"{where_sql} AND UPPER(TRIM(concepto)) = 'MEDICAMENTO ONCOLOGICO'"
        sql = f"""
            SELECT COALESCE(NULLIF(TRIM(codserv), ''), 'SIN_CODIGO'),
                   COALESCE(UPPER(TRIM(servicio)), 'SIN DESCRIPCIÓN'),
                   {cantidad_sql}, COUNT(*), COUNT(DISTINCT TRIM(paciente_id)), SUM(total)
            FROM pgp_tmpbi1_ram WHERE {where_concepto}
            GROUP BY COALESCE(NULLIF(TRIM(codserv), ''), 'SIN_CODIGO'),
                     COALESCE(UPPER(TRIM(servicio)), 'SIN DESCRIPCIÓN')
            ORDER BY 3 DESC, 6 DESC
        """
        return [{
            "codserv": str(r[0] or "SIN_CODIGO"),
            "servicio": str(r[1] or "SIN DESCRIPCIÓN"),
            "cantidad_consumida": float(r[2] or 0),
            "registros": int(r[3] or 0),
            "pacientes_unicos": int(r[4] or 0),
            "valor_total": float(r[5] or 0),
        } for r in self._execute(sql, params)]

    def query_medicos(
        self, mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio,
        medico_disponible: bool,
    ) -> list:
        if not medico_disponible:
            return []
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, mapa_cie10,
            servicio=servicio, anios=years,
        )
        if vacio:
            return []
        where_med = f"{where_sql} AND TRIM(medico) IS NOT NULL AND TRIM(medico) <> ''"
        sql = f"""
            SELECT COALESCE(UPPER(TRIM(medico)), 'SIN MÉDICO ASIGNADO'),
                   COALESCE(UPPER(TRIM(especialidad)), 'SIN ESPECIALIDAD'),
                   COUNT(*), COUNT(DISTINCT TRIM(paciente_id)), SUM(total)
            FROM pgp_tmpbi1_ram WHERE {where_med}
            GROUP BY COALESCE(UPPER(TRIM(medico)), 'SIN MÉDICO ASIGNADO'),
                     COALESCE(UPPER(TRIM(especialidad)), 'SIN ESPECIALIDAD')
            ORDER BY 3 DESC, 5 DESC
        """
        return [{
            "medico": str(r[0] or "SIN MÉDICO ASIGNADO"),
            "especialidad": str(r[1] or "SIN ESPECIALIDAD"),
            "cantidad_atenciones": int(r[2] or 0),
            "pacientes_unicos": int(r[3] or 0),
            "valor_total": float(r[4] or 0),
        } for r in self._execute(sql, params)]

    def query_servicios_sugerencias(
        self, mapa_cie10, f_ini, f_fin, codempresa: str, q: str,
    ) -> list:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, "ALL", "", "ALL", "", mapa_cie10,
            aplicar_filtro_agrupappal=False, aplicar_filtro_codserv=False,
            anios=years,
        )
        q_limpio = (q or "").strip().upper()
        if vacio or not q_limpio:
            return []
        params["filtro_q"] = f"%{q_limpio}%"
        sql = f"""
            SELECT servicio, codserv, registros FROM (
                SELECT COALESCE(UPPER(TRIM(servicio)), '') AS servicio,
                       MIN(TRIM(codserv)) AS codserv,
                       COUNT(*) AS registros
                FROM pgp_tmpbi1_ram
                WHERE {where_sql} AND UPPER(TRIM(servicio)) LIKE :filtro_q
                GROUP BY COALESCE(UPPER(TRIM(servicio)), '')
                ORDER BY COUNT(*) DESC, servicio ASC
                LIMIT 25
            )
        """
        items = []
        for row in self._execute(sql, params):
            serv = str(row[0] or "").strip()
            if serv:
                items.append({
                    "servicio": serv,
                    "codserv": str(row[1] or "").strip() or None,
                    "registros": int(row[2] or 0),
                })
        return items

    def query_agrupappales_con_datos(
        self, mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio,
    ) -> list[str]:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, mapa_cie10,
            aplicar_filtro_agrupappal=False, servicio=servicio, anios=years,
        )
        if vacio:
            return []
        sql = f"""
            SELECT DISTINCT TRIM(agrupappal) AS val FROM pgp_tmpbi1_ram
            WHERE {where_sql} AND agrupappal IS NOT NULL AND TRIM(agrupappal) <> ''
            ORDER BY val ASC
        """
        return [row[0] for row in self._execute(sql, params) if row and row[0]]

    def query_servicios_con_datos(
        self, mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv,
    ) -> list[str]:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, mapa_cie10,
            servicio="", anios=years,
        )
        if vacio:
            return []
        sql = f"""
            SELECT DISTINCT TRIM(servicio) AS val FROM pgp_tmpbi1_ram
            WHERE {where_sql} AND servicio IS NOT NULL AND TRIM(servicio) <> ''
            ORDER BY val ASC
        """
        return [row[0] for row in self._execute(sql, params) if row and row[0]]

    def query_catalogo_cups_servicios(
        self, mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal,
    ) -> list[dict]:
        years = self._years_for_range(f_ini, f_fin)
        where_sql, params, vacio = self._build_where(
            f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, "", mapa_cie10,
            aplicar_filtro_codserv=False, servicio="", anios=years,
        )
        if vacio:
            return []
        sql = f"""
            SELECT DISTINCT TRIM(codserv) AS cod, TRIM(servicio) AS srv FROM pgp_tmpbi1_ram
            WHERE {where_sql}
              AND codserv IS NOT NULL AND TRIM(codserv) <> ''
              AND servicio IS NOT NULL AND TRIM(servicio) <> ''
            ORDER BY cod ASC, srv ASC
        """
        catalogo = []
        vistos: set[tuple[str, str]] = set()
        for row in self._execute(sql, params):
            if not row or not row[0] or not row[1]:
                continue
            cod = str(row[0]).strip()
            srv = str(row[1]).strip()
            if not cod or not srv:
                continue
            par = (cod, srv)
            if par in vistos:
                continue
            vistos.add(par)
            catalogo.append({"codserv": cod, "servicio": srv})
        return catalogo

    def query_comparativo_filas(self, f_ini, f_fin, codempresa: str) -> list:
        years = self._years_for_range(f_ini, f_fin)
        condiciones = [
            "tarifa = 'DN'", "(fuente <> 'AC' OR fuente IS NULL)",
            "fecha >= :fecha_inicio", "fecha <= :fecha_fin",
        ]
        params = {"fecha_inicio": f_ini, "fecha_fin": f_fin}
        if years:
            ph = ", ".join(f":anio_{i}" for i in range(len(years)))
            condiciones.append(f"anio IN ({ph})")
            for i, a in enumerate(years):
                params[f"anio_{i}"] = int(a)
        if codempresa in ("10243", "10244"):
            condiciones.append("codempresa = :codempresa")
            params["codempresa"] = codempresa
        else:
            condiciones.append("codempresa IN ('10243', '10244')")
        where_sql = " AND ".join(condiciones)
        sql = f"""
            SELECT COALESCE(NULLIF(TRIM(agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL'),
                   mes, SUM(total), COUNT(DISTINCT identificacion), COUNT(*)
            FROM pgp_tmpbi1_ram WHERE {where_sql}
            GROUP BY COALESCE(NULLIF(TRIM(agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL'), mes
            ORDER BY 1, 2
        """
        return self._execute(sql, params)

    def query_comparativo_servicios_filas(self, f_ini, f_fin, codempresa: str, col_cant: Optional[str]):
        years = self._years_for_range(f_ini, f_fin)
        condiciones = [
            "tarifa = 'DN'", "(fuente <> 'AC' OR fuente IS NULL)",
            "fecha >= :fecha_inicio", "fecha <= :fecha_fin",
            "codserv IS NOT NULL", "TRIM(codserv) <> ''",
        ]
        params = {"fecha_inicio": f_ini, "fecha_fin": f_fin}
        if years:
            ph = ", ".join(f":anio_{i}" for i in range(len(years)))
            condiciones.append(f"anio IN ({ph})")
            for i, a in enumerate(years):
                params[f"anio_{i}"] = int(a)
        if codempresa in ("10243", "10244"):
            condiciones.append("codempresa = :codempresa")
            params["codempresa"] = codempresa
        else:
            condiciones.append("codempresa IN ('10243', '10244')")
        where_sql = " AND ".join(condiciones)
        cantidad_sql = "SUM(cantidad)" if col_cant else "COUNT(*)"
        sql = f"""
            SELECT UPPER(TRIM(codserv)), MAX(UPPER(TRIM(servicio))),
                   CAST(substr(fecha, 6, 2) AS INTEGER),
                   {cantidad_sql}, COUNT(*), COUNT(DISTINCT TRIM(paciente_id)), SUM(total)
            FROM pgp_tmpbi1_ram WHERE {where_sql}
            GROUP BY UPPER(TRIM(codserv)), CAST(substr(fecha, 6, 2) AS INTEGER)
            ORDER BY 1, 3
        """
        return self._execute(sql, params)


_STORE: Optional[PgpTmpbi1RamStore] = None


def get_pgp_ram_store() -> PgpTmpbi1RamStore:
    global _STORE
    if _STORE is None:
        _STORE = PgpTmpbi1RamStore()
    return _STORE