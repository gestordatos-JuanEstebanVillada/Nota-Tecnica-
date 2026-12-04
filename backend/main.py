import calendar
import io
import json
import re
import threading
import time
import traceback
import unicodedata
from datetime import date
from typing import List, Optional
import oracledb
from fastapi import FastAPI, UploadFile, File, Depends, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from database import get_connection, init_oracle_pool, oracle_config_status, asegurar_columna_observacion
from pgp_tmpbi1_ram import get_pgp_ram_store
from auth import router as auth_router, get_current_user
from users import router as usuarios_router
from excel_service import parsear_excel_nota_tecnica, generar_excel_nota_tecnica

app = FastAPI(title="API Nota Técnica PGP - Liga Contra el Cáncer")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(GZipMiddleware, minimum_size=1000)

app.include_router(auth_router)
app.include_router(usuarios_router)


def _pgp_ram_refresh_worker() -> None:
    """Precarga y refresca tmpbi1 en RAM (año actual) cada 15 minutos."""
    while True:
        try:
            init_oracle_pool()
            conn = get_connection()
            cur = conn.cursor()
            try:
                mapa = obtener_mapa_cie10(cur)
                anio = date.today().year
                store = get_pgp_ram_store()
                col_nombre = _resolver_col_nombre_tmpbi1(cur)
                col_cant = _resolver_col_cant_tmpbi1(cur)
                col_pac = _resolver_col_paciente_tmpbi1(cur)
                med_ok = _tmpbi1_medico_especialidad_disponible(cur)
                store.refresh_year_background(
                    cur,
                    anio,
                    mapa,
                    configurar_cursor=_configurar_cursor_pgp,
                    col_nombre=col_nombre,
                    col_cant=col_cant,
                    col_pac=col_pac,
                    medico_disponible=med_ok,
                )
                _pgp_warm_query_cache_todas_vistas(cur, anio)
            finally:
                cur.close()
                conn.close()
        except Exception as exc:
            print(f"Advertencia refresco caché PGP RAM: {exc}")
        time.sleep(15 * 60)


@app.on_event("startup")
def on_startup():
    try:
        init_oracle_pool()
    except Exception as e:
        print("Advertencia al inicializar pool Oracle:", e)
    try:
        asegurar_columna_observacion()
    except Exception as e:
        print("Advertencia al verificar columna OBSERVACION:", e)
    threading.Thread(target=_pgp_ram_refresh_worker, daemon=True, name="pgp-ram-refresh").start()


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    if isinstance(exc, HTTPException):
        detail = exc.detail
        if not isinstance(detail, (str, type(None))):
            detail = str(detail)
        return JSONResponse(status_code=exc.status_code, content={"detail": detail})
    traceback.print_exc()
    return JSONResponse(status_code=500, content={"detail": str(exc)})


@app.get("/api/health")
def health_check():
    cfg = oracle_config_status()
    return {"status": "ok", "oracle": cfg}


class DetalleUpdate(BaseModel):
    id_detalle: int
    codigo_cups: Optional[str] = None
    descripcion: Optional[str] = None
    frecuencia_anual: float
    costo_medio_evento: float


class NotaUpdatePayload(BaseModel):
    poblacion: int
    detalles: List[DetalleUpdate]


class NuevoAgrupadorPayload(BaseModel):
    nombre_agrupador: str


class NuevoCupsPayload(BaseModel):
    codigo_cups: str
    descripcion: str
    frecuencia_anual: float = 0.0
    costo_medio_evento: float = 0.0
    observacion: Optional[str] = ""


class EstadoContratacionPayload(BaseModel):
    estado_contratacion: str


class ObservacionPayload(BaseModel):
    observacion: str = ""


def parsear_clausulas_y_estados(clausulas_raw) -> tuple[list, dict]:
    if not clausulas_raw:
        return [], {}
    texto = clausulas_raw.read() if hasattr(clausulas_raw, "read") else str(clausulas_raw)
    if not texto.strip():
        return [], {}
    try:
        data = json.loads(texto)
        if isinstance(data, dict):
            return data.get("clausulas", []), data.get("contratacion_estados", {})
        if isinstance(data, list):
            return data, {}
    except Exception:
        pass
    return [], {}


def guardar_clausulas_y_estados(conn, cur, id_nota: int, clausulas: list, estados: dict):
    payload_str = json.dumps(
        {"clausulas": clausulas, "contratacion_estados": estados},
        ensure_ascii=False,
    )
    clob_obj = conn.createlob(oracledb.DB_TYPE_CLOB)
    clob_obj.write(payload_str)
    cur.execute(
        "UPDATE NT_CABECERA SET CLAUSULAS_JSON = :clob_data WHERE ID_NOTA = :id_nota",
        {"clob_data": clob_obj, "id_nota": id_nota},
    )


@app.get("/api/notas-tecnicas")
def listar_notas(user=Depends(get_current_user)):
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute("""
            SELECT ID_NOTA, CONSECUTIVO, CONTRATANTE, ESPECIALIDAD, POBLACION, TO_CHAR(VIGENCIA, 'YYYY-MM-DD')
            FROM NT_CABECERA
            ORDER BY ID_NOTA DESC
        """)
        return [
            {
                "id_nota": int(r[0]),
                "consecutivo": r[1],
                "contratante": r[2],
                "especialidad": r[3],
                "poblacion": int(r[4]),
                "vigencia": r[5],
            }
            for r in cur.fetchall()
        ]
    finally:
        cur.close()
        conn.close()


@app.post("/api/notas-tecnicas/importar")
async def importar_excel(file: UploadFile = File(...), user=Depends(get_current_user)):
    conn = None
    cur = None
    try:
        content = await file.read()
        parsed = parsear_excel_nota_tecnica(content)
        cab = parsed["cabecera"]

        if not parsed["agrupadores"]:
            raise HTTPException(
                status_code=400,
                detail="No se encontraron agrupadores en el archivo Excel.",
            )

        conn = get_connection()
        cur = conn.cursor()

        clob_clausulas = conn.createlob(oracledb.DB_TYPE_CLOB)
        if cab.get("clausulas_json"):
            clob_clausulas.write(cab["clausulas_json"])

        id_nota_var = cur.var(int)
        cur.execute(
            """
            INSERT INTO NT_CABECERA (
                TITULO_ANEXO, CONTRATANTE, CONTRATISTA, NIT_PRESTADOR,
                REGIONAL, DEPARTAMENTO, MUNICIPIOS, REGIMEN, AMBITO,
                GRUPO_ETAREO, ESPECIALIDAD, VIGENCIA, CONSECUTIVO,
                POBLACION, PCT_CONTRIBUTIVO, PCT_SUBSIDIADO,
                CLAUSULAS_JSON, USUARIO_CREACION
            ) VALUES (
                :titulo_anexo, :contratante, :contratista, :nit_prestador,
                :regional, :departamento, :municipios, :regimen, :ambito,
                :grupo_etareo, :especialidad, TO_DATE(:vigencia, 'YYYY-MM-DD'), :consecutivo,
                :poblacion, :pct_contributivo, :pct_subsidiado,
                :clausulas_json, :usuario_creacion
            ) RETURNING ID_NOTA INTO :id_nota
            """,
            {
                "titulo_anexo": cab["titulo_anexo"],
                "contratante": cab["contratante"],
                "contratista": cab["contratista"],
                "nit_prestador": cab["nit_prestador"],
                "regional": cab["regional"],
                "departamento": cab["departamento"],
                "municipios": cab["municipios"],
                "regimen": cab["regimen"],
                "ambito": cab["ambito"],
                "grupo_etareo": cab["grupo_etareo"],
                "especialidad": cab["especialidad"],
                "vigencia": cab["vigencia"],
                "consecutivo": cab["consecutivo"],
                "poblacion": cab["poblacion"],
                "pct_contributivo": cab["pct_contributivo"],
                "pct_subsidiado": cab["pct_subsidiado"],
                "clausulas_json": clob_clausulas,
                "usuario_creacion": user["usuario"],
                "id_nota": id_nota_var,
            },
        )

        id_nota = int(id_nota_var.getvalue()[0])

        for agr in parsed["agrupadores"]:
            id_agr_var = cur.var(int)
            cur.execute(
                """
                INSERT INTO NT_AGRUPADORES (ID_NOTA, ORDEN, NOMBRE_AGRUPADOR)
                VALUES (:id_nota, :orden, :nombre_agrupador)
                RETURNING ID_AGRUPADOR INTO :id_agrupador
                """,
                {
                    "id_nota": id_nota,
                    "orden": agr["orden"],
                    "nombre_agrupador": agr["nombre_agrupador"],
                    "id_agrupador": id_agr_var,
                },
            )
            id_agr = int(id_agr_var.getvalue()[0])

            if agr["detalles"]:
                cur.executemany(
                    """
                    INSERT INTO NT_DETALLE_CUPS (
                        ID_AGRUPADOR, ORDEN, CODIGO_CUPS, DESCRIPCION,
                        FRECUENCIA_ANUAL, COSTO_MEDIO_EVENTO
                    ) VALUES (
                        :id_agrupador, :orden, :codigo_cups, :descripcion,
                        :frecuencia_anual, :costo_medio_evento
                    )
                    """,
                    [
                        {
                            "id_agrupador": id_agr,
                            "orden": d["orden"],
                            "codigo_cups": d["codigo_cups"],
                            "descripcion": d["descripcion"],
                            "frecuencia_anual": round(float(d["frecuencia_anual"]), 12),
                            "costo_medio_evento": round(float(d["costo_medio_evento"]), 4),
                        }
                        for d in agr["detalles"]
                    ],
                )

        conn.commit()
        return {
            "id_nota": id_nota,
            "mensaje": f"Excel importado exitosamente ({len(parsed['agrupadores'])} agrupadores cargados)",
        }
    except HTTPException:
        if conn:
            conn.rollback()
        raise
    except Exception as e:
        if conn:
            conn.rollback()
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error Oracle/Backend al importar Excel: {str(e)}")
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()


def obtener_nota_completa(id_nota: int):
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            SELECT ID_NOTA, TITULO_ANEXO, CONTRATANTE, CONTRATISTA, NIT_PRESTADOR,
                   REGIONAL, DEPARTAMENTO, MUNICIPIOS, REGIMEN, AMBITO,
                   GRUPO_ETAREO, ESPECIALIDAD, TO_CHAR(VIGENCIA, 'YYYY-MM-DD'),
                   CONSECUTIVO, POBLACION, PCT_CONTRIBUTIVO, PCT_SUBSIDIADO, CLAUSULAS_JSON
            FROM NT_CABECERA WHERE ID_NOTA = :id_nota
            """,
            {"id_nota": id_nota},
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Nota técnica no encontrada")

        clausulas_list, contratacion_estados = parsear_clausulas_y_estados(row[17])

        nota = {
            "id_nota": int(row[0]),
            "titulo_anexo": row[1],
            "contratante": row[2],
            "contratista": row[3],
            "nit_prestador": row[4],
            "regional": row[5],
            "departamento": row[6],
            "municipios": row[7],
            "regimen": row[8],
            "ambito": row[9],
            "grupo_etareo": row[10],
            "especialidad": row[11],
            "vigencia": row[12],
            "consecutivo": row[13],
            "poblacion": int(row[14]),
            "pct_contributivo": float(row[15]),
            "pct_subsidiado": float(row[16]),
            "clausulas_json": json.dumps(clausulas_list, ensure_ascii=False),
            "agrupadores": [],
        }

        cur.execute(
            """
            SELECT ID_AGRUPADOR, ORDEN, NOMBRE_AGRUPADOR
            FROM NT_AGRUPADORES
            WHERE ID_NOTA = :id_nota
            ORDER BY ORDEN ASC
            """,
            {"id_nota": id_nota},
        )

        for agr_row in cur.fetchall():
            id_agr = int(agr_row[0])
            cur.execute(
                """
                SELECT ID_DETALLE, ORDEN, CODIGO_CUPS, DESCRIPCION,
                       FRECUENCIA_ANUAL, COSTO_MEDIO_EVENTO, OBSERVACION
                FROM NT_DETALLE_CUPS
                WHERE ID_AGRUPADOR = :id_agrupador
                ORDER BY ORDEN ASC
                """,
                {"id_agrupador": id_agr},
            )
            detalles = []
            for d in cur.fetchall():
                id_det = int(d[0])
                estado_raw = contratacion_estados.get(str(id_det))
                estado_norm = "COTIZACIONES" if estado_raw == "CONTRATACION" else estado_raw
                detalles.append({
                    "id_detalle": id_det,
                    "orden": int(d[1]),
                    "codigo_cups": d[2],
                    "descripcion": d[3],
                    "frecuencia_anual": float(d[4]),
                    "costo_medio_evento": float(d[5]),
                    "observacion": str(d[6] or ""),
                    "estado_contratacion": estado_norm,
                })
            nota["agrupadores"].append({
                "id_agrupador": id_agr,
                "orden": int(agr_row[1]),
                "nombre_agrupador": agr_row[2],
                "detalles": detalles,
            })
        return nota
    finally:
        cur.close()
        conn.close()


@app.get("/api/notas-tecnicas/{id_nota}")
def detalle_nota(id_nota: int, user=Depends(get_current_user)):
    return obtener_nota_completa(id_nota)


@app.put("/api/notas-tecnicas/{id_nota}")
def actualizar_nota(id_nota: int, payload: NotaUpdatePayload, user=Depends(get_current_user)):
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute("SELECT CLAUSULAS_JSON FROM NT_CABECERA WHERE ID_NOTA = :id_nota", {"id_nota": id_nota})
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Nota técnica no encontrada")
        _, contratacion_estados = parsear_clausulas_y_estados(row[0])

        cur.execute(
            "UPDATE NT_CABECERA SET POBLACION = :poblacion WHERE ID_NOTA = :id_nota",
            {"poblacion": payload.poblacion, "id_nota": id_nota},
        )

        cur.executemany(
            """
            UPDATE NT_DETALLE_CUPS
            SET FRECUENCIA_ANUAL = :frecuencia_anual,
                COSTO_MEDIO_EVENTO = :costo_medio_evento
            WHERE ID_DETALLE = :id_detalle
            """,
            [
                {
                    "frecuencia_anual": round(float(d.frecuencia_anual), 12),
                    "costo_medio_evento": round(float(d.costo_medio_evento), 4),
                    "id_detalle": d.id_detalle,
                }
                for d in payload.detalles
            ],
        )

        nuevos_editables = [
            {
                "codigo_cups": (d.codigo_cups or "").strip()[:30],
                "descripcion": (d.descripcion or "").strip().upper()[:500],
                "id_detalle": d.id_detalle,
            }
            for d in payload.detalles
            if str(d.id_detalle) in contratacion_estados
            and d.codigo_cups is not None
            and d.descripcion is not None
        ]
        if nuevos_editables:
            cur.executemany(
                """
                UPDATE NT_DETALLE_CUPS
                SET CODIGO_CUPS = :codigo_cups,
                    DESCRIPCION = :descripcion
                WHERE ID_DETALLE = :id_detalle
                """,
                nuevos_editables,
            )

        conn.commit()
        return {"mensaje": "Cambios guardados correctamente en Oracle"}
    except Exception as e:
        conn.rollback()
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        cur.close()
        conn.close()


@app.post("/api/notas-tecnicas/{id_nota}/agrupadores")
def crear_agrupador(id_nota: int, payload: NuevoAgrupadorPayload, user=Depends(get_current_user)):
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute("SELECT NVL(MAX(ORDEN), 0) + 1 FROM NT_AGRUPADORES WHERE ID_NOTA = :id_nota", {"id_nota": id_nota})
        next_orden = int(cur.fetchone()[0])
        id_agr_var = cur.var(int)
        cur.execute(
            """
            INSERT INTO NT_AGRUPADORES (ID_NOTA, ORDEN, NOMBRE_AGRUPADOR)
            VALUES (:id_nota, :orden, :nombre_agrupador)
            RETURNING ID_AGRUPADOR INTO :id_agrupador
            """,
            {
                "id_nota": id_nota,
                "orden": next_orden,
                "nombre_agrupador": payload.nombre_agrupador.strip().upper(),
                "id_agrupador": id_agr_var,
            },
        )
        conn.commit()
        return {"id_agrupador": int(id_agr_var.getvalue()[0])}
    finally:
        cur.close()
        conn.close()


@app.post("/api/agrupadores/{id_agrupador}/cups")
def agregar_cups(id_agrupador: int, payload: NuevoCupsPayload, user=Depends(get_current_user)):
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            SELECT C.ID_NOTA, C.CLAUSULAS_JSON
            FROM NT_AGRUPADORES A
            JOIN NT_CABECERA C ON C.ID_NOTA = A.ID_NOTA
            WHERE A.ID_AGRUPADOR = :id_agrupador
            """,
            {"id_agrupador": id_agrupador},
        )
        cab_row = cur.fetchone()
        if not cab_row:
            raise HTTPException(status_code=404, detail="Agrupador no encontrado")
        id_nota = int(cab_row[0])
        clausulas_list, contratacion_estados = parsear_clausulas_y_estados(cab_row[1])

        cur.execute(
            "SELECT NVL(MAX(ORDEN), 0) + 1 FROM NT_DETALLE_CUPS WHERE ID_AGRUPADOR = :id_agrupador",
            {"id_agrupador": id_agrupador},
        )
        next_orden = int(cur.fetchone()[0])

        id_det_var = cur.var(int)
        obs_limpia = (payload.observacion or "").strip()[:4000] or None
        cur.execute(
            """
            INSERT INTO NT_DETALLE_CUPS (
                ID_AGRUPADOR, ORDEN, CODIGO_CUPS, DESCRIPCION,
                FRECUENCIA_ANUAL, COSTO_MEDIO_EVENTO, OBSERVACION
            ) VALUES (
                :id_agrupador, :orden, :codigo_cups, :descripcion,
                :frecuencia_anual, :costo_medio_evento, :observacion
            ) RETURNING ID_DETALLE INTO :id_detalle
            """,
            {
                "id_agrupador": id_agrupador,
                "orden": next_orden,
                "codigo_cups": payload.codigo_cups.strip()[:30],
                "descripcion": payload.descripcion.strip().upper()[:500],
                "frecuencia_anual": round(float(payload.frecuencia_anual), 12),
                "costo_medio_evento": round(float(payload.costo_medio_evento), 4),
                "observacion": obs_limpia,
                "id_detalle": id_det_var,
            },
        )
        nuevo_id_det = int(id_det_var.getvalue()[0])

        contratacion_estados[str(nuevo_id_det)] = "COTIZACIONES"
        guardar_clausulas_y_estados(conn, cur, id_nota, clausulas_list, contratacion_estados)

        conn.commit()
        return {
            "id_detalle": nuevo_id_det,
            "estado_contratacion": "COTIZACIONES",
            "observacion": obs_limpia or "",
        }
    except Exception as e:
        conn.rollback()
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        cur.close()
        conn.close()


@app.patch("/api/detalle-cups/{id_detalle}/observacion")
def actualizar_observacion_cups(
    id_detalle: int, payload: ObservacionPayload, user=Depends(get_current_user)
):
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            SELECT C.CLAUSULAS_JSON
            FROM NT_DETALLE_CUPS D
            JOIN NT_AGRUPADORES A ON A.ID_AGRUPADOR = D.ID_AGRUPADOR
            JOIN NT_CABECERA C ON C.ID_NOTA = A.ID_NOTA
            WHERE D.ID_DETALLE = :id_detalle
            """,
            {"id_detalle": id_detalle},
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Detalle CUPS no encontrado")

        _, contratacion_estados = parsear_clausulas_y_estados(row[0])
        if str(id_detalle) not in contratacion_estados:
            raise HTTPException(
                status_code=403,
                detail="Solo se permite agregar observaciones a los CUPS nuevos de Cotizaciones.",
            )

        obs_limpia = (payload.observacion or "").strip()[:4000]
        cur.execute(
            """
            UPDATE NT_DETALLE_CUPS
            SET OBSERVACION = :observacion
            WHERE ID_DETALLE = :id_detalle
            """,
            {"observacion": obs_limpia or None, "id_detalle": id_detalle},
        )
        conn.commit()
        return {"id_detalle": id_detalle, "observacion": obs_limpia}
    except HTTPException:
        conn.rollback()
        raise
    except Exception as e:
        conn.rollback()
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        cur.close()
        conn.close()


@app.patch("/api/detalle-cups/{id_detalle}/estado")
def cambiar_estado_contratacion(
    id_detalle: int, payload: EstadoContratacionPayload, user=Depends(get_current_user)
):
    nuevo_estado = payload.estado_contratacion.strip().upper()
    if nuevo_estado == "CONTRATACION":
        nuevo_estado = "COTIZACIONES"
    if nuevo_estado not in ("COTIZACIONES", "OK"):
        raise HTTPException(status_code=400, detail="Estado permitido: COTIZACIONES o OK")

    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            SELECT C.ID_NOTA, C.CLAUSULAS_JSON
            FROM NT_DETALLE_CUPS D
            JOIN NT_AGRUPADORES A ON A.ID_AGRUPADOR = D.ID_AGRUPADOR
            JOIN NT_CABECERA C ON C.ID_NOTA = A.ID_NOTA
            WHERE D.ID_DETALLE = :id_detalle
            """,
            {"id_detalle": id_detalle},
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Detalle CUPS no encontrado")

        id_nota = int(row[0])
        clausulas_list, contratacion_estados = parsear_clausulas_y_estados(row[1])

        if str(id_detalle) not in contratacion_estados:
            raise HTTPException(
                status_code=400,
                detail="Este CUPS pertenece al Excel base y no es un ingreso nuevo de Cotizaciones.",
            )

        contratacion_estados[str(id_detalle)] = nuevo_estado
        guardar_clausulas_y_estados(conn, cur, id_nota, clausulas_list, contratacion_estados)
        conn.commit()
        return {"id_detalle": id_detalle, "estado_contratacion": nuevo_estado}
    except HTTPException:
        conn.rollback()
        raise
    except Exception as e:
        conn.rollback()
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        cur.close()
        conn.close()


@app.delete("/api/detalle-cups/{id_detalle}")
def eliminar_cups_nuevo(id_detalle: int, user=Depends(get_current_user)):
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            SELECT C.ID_NOTA, C.CLAUSULAS_JSON
            FROM NT_DETALLE_CUPS D
            JOIN NT_AGRUPADORES A ON A.ID_AGRUPADOR = D.ID_AGRUPADOR
            JOIN NT_CABECERA C ON C.ID_NOTA = A.ID_NOTA
            WHERE D.ID_DETALLE = :id_detalle
            """,
            {"id_detalle": id_detalle},
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Detalle CUPS no encontrado")

        id_nota = int(row[0])
        clausulas_list, contratacion_estados = parsear_clausulas_y_estados(row[1])

        if str(id_detalle) not in contratacion_estados:
            raise HTTPException(
                status_code=403,
                detail="No se pueden eliminar procedimientos cargados desde el Excel base.",
            )

        cur.execute(
            "DELETE FROM NT_DETALLE_CUPS WHERE ID_DETALLE = :id_detalle",
            {"id_detalle": id_detalle},
        )
        contratacion_estados.pop(str(id_detalle), None)
        guardar_clausulas_y_estados(conn, cur, id_nota, clausulas_list, contratacion_estados)
        conn.commit()
        return {"mensaje": "CUPS eliminado correctamente", "id_detalle": id_detalle}
    except HTTPException:
        conn.rollback()
        raise
    except Exception as e:
        conn.rollback()
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        cur.close()
        conn.close()


def obtener_config_eps_nota(cur, id_nota: int) -> dict:
    cur.execute(
        "SELECT CONTRATANTE, CONSECUTIVO FROM NT_CABECERA WHERE ID_NOTA = :id_nota",
        {"id_nota": id_nota},
    )
    row = cur.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Nota técnica no encontrada")
    contratante = str(row[0] or "")
    consecutivo = row[1]
    if "SANITAS" in contratante.upper():
        return {
            "configurado": True,
            "eps_key": "SANITAS",
            "contratante": contratante,
            "consecutivo": consecutivo,
        }
    return {
        "configurado": False,
        "eps_key": "NO_CONFIGURADA",
        "contratante": contratante,
        "consecutivo": consecutivo,
    }


def _condicion_empresa_pgp(codempresa: str) -> tuple[str, dict]:
    if codempresa in ("10243", "10244"):
        return "t.codempresa = :codempresa", {"codempresa": codempresa}
    return "t.codempresa IN ('10243', '10244')", {}


_MES_NUM_TO_KEY = {
    1: "enero",
    2: "febrero",
    3: "marzo",
    4: "abril",
    5: "mayo",
    6: "junio",
    7: "julio",
    8: "agosto",
    9: "septiembre",
    10: "octubre",
    11: "noviembre",
    12: "diciembre",
}

_MES_KEYS_PGP = list(_MES_NUM_TO_KEY.values())

_CIE10_CACHE = {
    "ts": 0.0,
    "dx_to_agrupador": {},
    "agrupador_to_dxs": {},
    "agrupadores_ordenados": [],
}

_PGP_QUERY_CACHE: dict = {}
_PGP_CACHE_MAX = 120
_PGP_CACHE_TTL = 900

_TMPBI1_COL_NOMBRE: dict = {"col": None}
_TMPBI1_COL_CANT: dict = {"col": None}
_TMPBI1_COL_PACIENTE: dict = {"col": None}
_TMPBI1_MEDICO_ESP: dict = {"ok": None}


def _configurar_cursor_pgp(cur) -> None:
    cur.arraysize = 10000
    cur.prefetchrows = 10000


def _pgp_ensure_ram(cur, mapa_cie10: dict, f_ini: str, f_fin: str) -> bool:
    try:
        store = get_pgp_ram_store()
        years = store._years_for_range(f_ini, f_fin)
        if not years:
            return False
        col_nombre = _resolver_col_nombre_tmpbi1(cur)
        col_cant = _resolver_col_cant_tmpbi1(cur)
        col_pac = _resolver_col_paciente_tmpbi1(cur)
        med_ok = _tmpbi1_medico_especialidad_disponible(cur)
        store.ensure_years(
            cur,
            years,
            mapa_cie10,
            configurar_cursor=_configurar_cursor_pgp,
            col_nombre=col_nombre,
            col_cant=col_cant,
            col_pac=col_pac,
            medico_disponible=med_ok,
        )
        return store.ready_for_range(f_ini, f_fin)
    except Exception:
        traceback.print_exc()
        return False


def obtener_mapa_cie10(cur) -> dict:
    ahora = time.time()
    if _CIE10_CACHE["dx_to_agrupador"] and (ahora - _CIE10_CACHE["ts"] < 21600):
        return _CIE10_CACHE

    cur.execute("""
        SELECT
            UPPER(TRIM(i.diacod)) AS diacod,
            MIN(TRIM(h.locnom)) AS locnom
        FROM india i
        INNER JOIN hiloc h ON i.diasub = h.loccod
        WHERE i.diacod IS NOT NULL
          AND h.locnom IS NOT NULL
        GROUP BY UPPER(TRIM(i.diacod))
    """)
    dx_to_agr: dict[str, str] = {}
    agr_to_dxs: dict[str, list[str]] = {}
    for diacod, locnom in cur.fetchall():
        if not diacod or not locnom:
            continue
        diacod_s = str(diacod).strip().upper()
        locnom_s = str(locnom).strip()
        dx_to_agr[diacod_s] = locnom_s
        agr_to_dxs.setdefault(locnom_s, []).append(diacod_s)

    agrupadores = sorted(agr_to_dxs.keys())
    if "OTROS" not in agrupadores:
        agrupadores.append("OTROS")

    _CIE10_CACHE["ts"] = ahora
    _CIE10_CACHE["dx_to_agrupador"] = dx_to_agr
    _CIE10_CACHE["agrupador_to_dxs"] = agr_to_dxs
    _CIE10_CACHE["agrupadores_ordenados"] = agrupadores
    return _CIE10_CACHE


def obtener_agrupappales_con_datos_pgp(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
    servicio: str = "",
) -> list[str]:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        codserv,
        mapa_cie10,
        aplicar_filtro_agrupappal=False,
        servicio=servicio,
    )
    if vacio:
        return []

    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_agrupappales_con_datos(
            mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio
        )

    _configurar_cursor_pgp(cur)
    cur.execute(
        f"""
        SELECT /*+ PARALLEL(t, 4) */ TRIM(t.agrupappal) AS val
        FROM tmpbi1 t
        WHERE {where_sql}
          AND t.agrupappal IS NOT NULL
          AND TRIM(t.agrupappal) IS NOT NULL
        GROUP BY TRIM(t.agrupappal)
        HAVING COUNT(*) > 0
        ORDER BY TRIM(t.agrupappal) ASC
        """,
        params,
    )
    return [row[0] for row in cur.fetchall() if row and row[0]]


def obtener_servicios_con_datos_pgp(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
) -> list[str]:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        codserv,
        mapa_cie10,
        servicio="",
    )
    if vacio:
        return []

    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_servicios_con_datos(
            mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv
        )

    _configurar_cursor_pgp(cur)
    cur.execute(
        f"""
        SELECT /*+ PARALLEL(t, 4) */ TRIM(t.servicio) AS val
        FROM tmpbi1 t
        WHERE {where_sql}
          AND t.servicio IS NOT NULL
          AND TRIM(t.servicio) IS NOT NULL
        GROUP BY TRIM(t.servicio)
        HAVING COUNT(*) > 0
        ORDER BY TRIM(t.servicio) ASC
        """,
        params,
    )
    return [row[0] for row in cur.fetchall() if row and row[0]]


def obtener_catalogo_cups_servicios_pgp(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
) -> list[dict]:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        "",
        mapa_cie10,
        servicio="",
        aplicar_filtro_codserv=False,
    )
    if vacio:
        return []

    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_catalogo_cups_servicios(
            mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal
        )

    _configurar_cursor_pgp(cur)
    cur.execute(
        f"""
        SELECT /*+ PARALLEL(t, 4) */ TRIM(t.codserv) AS cod, TRIM(t.servicio) AS srv
        FROM tmpbi1 t
        WHERE {where_sql}
          AND t.codserv IS NOT NULL
          AND TRIM(t.codserv) IS NOT NULL
          AND t.servicio IS NOT NULL
          AND TRIM(t.servicio) IS NOT NULL
        GROUP BY TRIM(t.codserv), TRIM(t.servicio)
        ORDER BY TRIM(t.codserv) ASC, TRIM(t.servicio) ASC
        """,
        params,
    )
    pares_unicos: set[tuple[str, str]] = set()
    catalogo: list[dict] = []
    for row in cur.fetchall():
        if not row or not row[0] or not row[1]:
            continue
        cod = str(row[0]).strip()
        srv = str(row[1]).strip()
        if not cod or not srv:
            continue
        par = (cod, srv)
        if par in pares_unicos:
            continue
        pares_unicos.add(par)
        catalogo.append({"codserv": cod, "servicio": srv})
    return catalogo


def _pgp_cache_key(
    id_nota: int,
    f_ini: str,
    f_fin: str,
    codempresa: str,
    agrupador: str,
    dx1: str,
    agrupappal: str,
    codserv: str,
    tipo: str,
    orden_total: str = "default",
    servicio: str = "",
) -> str:
    orden_key = ""
    if tipo == "detalle":
        orden_key = f"|{(orden_total or 'default').strip().lower()}"
    servicio_key = (servicio or "").strip().upper()
    return (
        f"{tipo}|{id_nota}|{f_ini}|{f_fin}|{codempresa}|{agrupador}|"
        f"{(dx1 or '').strip().upper()}|{(agrupappal or 'ALL').strip().upper()}|"
        f"{(codserv or '').strip().upper()}|{servicio_key}{orden_key}"
    )


def _orden_sql_detalle_pgp(orden_limpio: str) -> str:
    if orden_limpio == "desc":
        return "NVL(t.total, 0) DESC, t.fecha DESC, t.identificacion ASC"
    if orden_limpio == "asc":
        return "NVL(t.total, 0) ASC, t.fecha ASC, t.identificacion ASC"
    return "t.fecha ASC, t.codempresa ASC, t.identificacion ASC"


def _normalizar_orden_total_pgp(orden_total: str) -> str:
    orden_limpio = (orden_total or "default").strip().lower()
    if orden_limpio not in ("default", "desc", "asc"):
        return "default"
    return orden_limpio


def _pgp_cache_get(tipo: str, key: str):
    entry = _PGP_QUERY_CACHE.get(key)
    if not entry:
        return None
    if time.time() - entry["ts"] > _PGP_CACHE_TTL:
        _PGP_QUERY_CACHE.pop(key, None)
        return None
    if entry.get("tipo") != tipo:
        return None
    return entry["data"]


def _pgp_cache_set(tipo: str, key: str, data) -> None:
    if len(_PGP_QUERY_CACHE) >= _PGP_CACHE_MAX:
        oldest_key = min(_PGP_QUERY_CACHE, key=lambda k: _PGP_QUERY_CACHE[k]["ts"])
        _PGP_QUERY_CACHE.pop(oldest_key, None)
    _PGP_QUERY_CACHE[key] = {"ts": time.time(), "tipo": tipo, "data": data}


def _ids_notas_sanitas_warm(cur) -> list[int]:
    cur.execute(
        """
        SELECT ID_NOTA FROM NT_CABECERA
        WHERE UPPER(TRIM(CONTRATANTE)) LIKE '%SANITAS%'
        ORDER BY ID_NOTA ASC
        """
    )
    return [int(r[0]) for r in cur.fetchall()]


def _pgp_warm_resumen_cache(
    cur,
    id_nota: int,
    f_ini: str,
    f_fin: str,
    eps_info: dict,
    mapa_cie10: dict,
) -> None:
    cache_key = _pgp_cache_key(
        id_nota, f_ini, f_fin, "ALL", "ALL", "", "ALL", "", "resumen", servicio=""
    )
    if _pgp_cache_get("resumen", cache_key) is not None:
        return
    lista_agrupappales = obtener_agrupappales_con_datos_pgp(
        cur, mapa_cie10, f_ini, f_fin, "ALL", "ALL", "", "ALL", "", ""
    )
    lista_servicios = obtener_servicios_con_datos_pgp(
        cur, mapa_cie10, f_ini, f_fin, "ALL", "ALL", "", "ALL", ""
    )
    catalogo_cups_servicios = obtener_catalogo_cups_servicios_pgp(
        cur, mapa_cie10, f_ini, f_fin, "ALL", "ALL", "", "ALL"
    )
    lista_agrupadores = list(mapa_cie10.get("agrupadores_ordenados", []))
    filas, pacientes_unicos = _pgp_resumen_sanitas(
        cur, mapa_cie10, f_ini, f_fin, "ALL", "ALL", "", "ALL", "", ""
    )
    ranking_agrupappal = _pgp_ranking_agrupappal_sanitas(
        cur, mapa_cie10, f_ini, f_fin, "ALL", "ALL", "", "ALL", "", ""
    )
    payload = {
        "configurado": True,
        "contratante": eps_info["contratante"],
        "fecha_inicio": f_ini,
        "fecha_fin": f_fin,
        "agrupadores": lista_agrupadores,
        "agrupappales": lista_agrupappales,
        "servicios": lista_servicios,
        "catalogo_cups_servicios": catalogo_cups_servicios,
        "pacientes_unicos_rango": pacientes_unicos,
        "valor_total_pgp": _valor_total_pgp_desde_filas_resumen(filas),
        "por_agrupador": [],
        "ranking_agrupappal": ranking_agrupappal,
        "data": filas,
    }
    _pgp_cache_set("resumen", cache_key, payload)


def _pgp_warm_med_onco_cache(cur, id_nota: int, f_ini: str, f_fin: str, eps_info: dict, mapa_cie10: dict) -> None:
    cache_key = _pgp_cache_key(
        id_nota, f_ini, f_fin, "ALL", "ALL", "", "ALL", "", "med_onco", servicio=""
    )
    if _pgp_cache_get("med_onco", cache_key) is not None:
        return
    items = _pgp_medicamentos_oncologicos_sanitas(
        cur, mapa_cie10, f_ini, f_fin, "ALL", "ALL", "", "ALL", "", ""
    )
    _pgp_cache_set(
        "med_onco",
        cache_key,
        {
            "configurado": True,
            "contratante": eps_info["contratante"],
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "items": items,
        },
    )


def _pgp_warm_medicos_cache(cur, id_nota: int, f_ini: str, f_fin: str, eps_info: dict, mapa_cie10: dict) -> None:
    cache_key = _pgp_cache_key(
        id_nota, f_ini, f_fin, "ALL", "ALL", "", "ALL", "", "medicos_v1", servicio=""
    )
    if _pgp_cache_get("medicos_v1", cache_key) is not None:
        return
    items = _pgp_medicos_sanitas(
        cur, mapa_cie10, f_ini, f_fin, "ALL", "ALL", "", "ALL", "", ""
    )
    _pgp_cache_set(
        "medicos_v1",
        cache_key,
        {
            "configurado": True,
            "contratante": eps_info["contratante"],
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "items": items,
        },
    )


def _pgp_warm_comparativo_cache(cur, id_nota: int, anio: int, eps_info: dict) -> None:
    f_ini = f"{anio}-01-01"
    f_fin = f"{anio}-12-31"
    cache_key = _pgp_comparativo_cache_key(id_nota, f_ini, f_fin, "ALL")
    if _pgp_cache_get("comparativo", cache_key) is not None:
        return
    nota = obtener_nota_completa(id_nota)
    store = get_pgp_ram_store()
    mapa = obtener_mapa_cie10(cur)
    if _pgp_ensure_ram(cur, mapa, f_ini, f_fin):
        filas = store.query_comparativo_filas(f_ini, f_fin, "ALL")
    else:
        where_sql, params = _where_sql_comparativo_pgp(f_ini, f_fin, "ALL")
        _configurar_cursor_pgp(cur)
        cur.execute(
            f"""
            SELECT /*+ PARALLEL(t, 4) */
                COALESCE(NULLIF(TRIM(t.agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL'),
                TO_CHAR(t.fecha, 'YYYY-MM'),
                SUM(NVL(t.total, 0)),
                COUNT(DISTINCT t.identificacion),
                COUNT(*)
            FROM tmpbi1 t
            WHERE {where_sql}
            GROUP BY COALESCE(NULLIF(TRIM(t.agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL'), TO_CHAR(t.fecha, 'YYYY-MM')
            ORDER BY 1, 2
            """,
            params,
        )
        filas = cur.fetchall()
    comparativo = construir_comparativo_pgp(nota, filas, anio)
    payload = {
        "configurado": True,
        "contratante": eps_info["contratante"],
        "fecha_inicio": f_ini,
        "fecha_fin": f_fin,
        **comparativo,
    }
    _pgp_cache_set("comparativo", cache_key, payload)


def _pgp_warm_comparativo_servicios_cache(cur, id_nota: int, anio: int, eps_info: dict) -> None:
    f_ini = f"{anio}-01-01"
    f_fin = f"{anio}-12-31"
    cache_key = _pgp_comparativo_servicios_cache_key(id_nota, anio, "ALL")
    if _pgp_cache_get("comparativo_servicios_v2", cache_key) is not None:
        return
    nota = obtener_nota_completa(id_nota)
    techos = _techos_cups_desde_nota(nota)
    col_cant = _resolver_col_cant_tmpbi1(cur)
    store = get_pgp_ram_store()
    mapa = obtener_mapa_cie10(cur)
    if _pgp_ensure_ram(cur, mapa, f_ini, f_fin):
        filas = store.query_comparativo_servicios_filas(f_ini, f_fin, "ALL", col_cant)
    else:
        where_sql, params = _where_sql_comparativo_pgp(f_ini, f_fin, "ALL")
        col_pac = _resolver_col_paciente_tmpbi1(cur)
        cantidad_sql = f"SUM(NVL(t.{col_cant}, 1))" if col_cant else "COUNT(*)"
        _configurar_cursor_pgp(cur)
        cur.execute(
            f"""
            SELECT /*+ PARALLEL(t, 4) */
                UPPER(TRIM(t.codserv)),
                MAX(UPPER(TRIM(t.servicio))),
                EXTRACT(MONTH FROM t.fecha),
                {cantidad_sql},
                COUNT(*),
                COUNT(DISTINCT TRIM(t.{col_pac})),
                SUM(NVL(t.total, 0))
            FROM tmpbi1 t
            WHERE {where_sql} AND TRIM(t.codserv) IS NOT NULL
            GROUP BY UPPER(TRIM(t.codserv)), EXTRACT(MONTH FROM t.fecha)
            ORDER BY 1, 3
            """,
            params,
        )
        filas = cur.fetchall()
    comparativo = construir_comparativo_servicios_pgp(techos, filas, anio)
    payload = {
        "configurado": True,
        "contratante": eps_info["contratante"],
        "fecha_inicio": f_ini,
        "fecha_fin": f_fin,
        **comparativo,
    }
    _pgp_cache_set("comparativo_servicios_v2", cache_key, payload)


def _pgp_warm_query_cache_todas_vistas(cur, anio: int) -> None:
    f_ini = f"{anio}-01-01"
    f_fin = f"{anio}-12-31"
    mapa_cie10 = obtener_mapa_cie10(cur)
    for id_nota in _ids_notas_sanitas_warm(cur):
        try:
            eps_info = obtener_config_eps_nota(cur, id_nota)
            if not eps_info["configurado"] or eps_info["eps_key"] != "SANITAS":
                continue
            _pgp_warm_resumen_cache(cur, id_nota, f_ini, f_fin, eps_info, mapa_cie10)
            _pgp_warm_med_onco_cache(cur, id_nota, f_ini, f_fin, eps_info, mapa_cie10)
            _pgp_warm_medicos_cache(cur, id_nota, f_ini, f_fin, eps_info, mapa_cie10)
            _pgp_warm_comparativo_cache(cur, id_nota, anio, eps_info)
            _pgp_warm_comparativo_servicios_cache(cur, id_nota, anio, eps_info)
        except Exception as exc:
            print(f"Warm-up PGP omitido nota {id_nota}: {exc}")


def _condicion_fecha_pgp() -> str:
    return (
        "t.fecha >= TO_DATE(:fecha_inicio, 'YYYY-MM-DD') "
        "AND t.fecha < TO_DATE(:fecha_fin, 'YYYY-MM-DD') + 1"
    )


def _condiciones_agrupador_pgp(
    agrupador: str,
    mapa_cie10: dict,
) -> tuple[list[str], dict, bool]:
    """Retorna (condiciones_extra, params_extra, resultado_vacio_inmediato)."""
    if not agrupador or agrupador == "ALL":
        return [], {}, False

    if agrupador == "OTROS":
        return [
            """(
                t.dx1 IS NULL OR NOT EXISTS (
                    SELECT 1
                    FROM india i
                    INNER JOIN hiloc h ON i.diasub = h.loccod
                    WHERE UPPER(TRIM(i.diacod)) = UPPER(TRIM(t.dx1))
                      AND h.locnom IS NOT NULL
                )
            )"""
        ], {}, False

    agr_to_dxs = mapa_cie10.get("agrupador_to_dxs", {})
    codigos = agr_to_dxs.get(agrupador)
    if codigos is None:
        agr_up = agrupador.strip().upper()
        for nombre, cods in agr_to_dxs.items():
            if nombre.strip().upper() == agr_up:
                codigos = cods
                break

    if not codigos:
        return [], {}, True

    if len(codigos) <= 950:
        binds = []
        params: dict = {}
        for i, cod in enumerate(codigos):
            pname = f"dx_{i}"
            binds.append(f":{pname}")
            params[pname] = cod
        return [f"UPPER(TRIM(t.dx1)) IN ({', '.join(binds)})"], params, False

    return [
        """EXISTS (
            SELECT 1
            FROM india i
            INNER JOIN hiloc h ON i.diasub = h.loccod
            WHERE UPPER(TRIM(i.diacod)) = UPPER(TRIM(t.dx1))
              AND UPPER(TRIM(h.locnom)) = UPPER(TRIM(:agrupador))
              AND h.locnom IS NOT NULL
        )"""
    ], {"agrupador": agrupador}, False


def _construir_filtros_pgp(
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
    mapa_cie10: Optional[dict] = None,
    *,
    aplicar_filtro_agrupappal: bool = True,
    aplicar_filtro_codserv: bool = True,
    servicio: str = "",
) -> tuple[str, dict, bool]:
    dx1 = (dx1 or "").strip()
    condiciones = [
        "t.tarifa = 'DN'",
        "(t.fuente <> 'AC' OR t.fuente IS NULL)",
        _condicion_fecha_pgp(),
    ]
    params: dict = {"fecha_inicio": f_ini, "fecha_fin": f_fin}

    if (
        aplicar_filtro_agrupappal
        and agrupappal
        and agrupappal.strip()
        and agrupappal.strip().upper() != "ALL"
    ):
        condiciones.append("UPPER(TRIM(t.agrupappal)) = UPPER(TRIM(:agrupappal))")
        params["agrupappal"] = agrupappal.strip()

    codserv_limpio = (codserv or "").strip()
    if aplicar_filtro_codserv and codserv_limpio:
        condiciones.append("UPPER(TRIM(t.codserv)) LIKE :codserv_like")
        params["codserv_like"] = f"%{codserv_limpio.upper()}%"

    servicio_limpio = (servicio or "").strip()
    if servicio_limpio:
        condiciones.append("UPPER(TRIM(t.servicio)) LIKE :filtro_servicio")
        params["filtro_servicio"] = f"%{servicio_limpio.upper()}%"

    if codempresa in ("10243", "10244"):
        condiciones.append("t.codempresa = :codempresa")
        params["codempresa"] = codempresa
    else:
        condiciones.append("t.codempresa IN ('10243', '10244')")

    mapa = mapa_cie10 or _CIE10_CACHE

    if dx1:
        condiciones.append(
            "(UPPER(TRIM(t.dx1)) LIKE '%' || UPPER(TRIM(:dx1)) || '%' "
            "OR UPPER(TRIM(t.dx1nom)) LIKE '%' || UPPER(TRIM(:dx1)) || '%')"
        )
        params["dx1"] = dx1
    elif agrupador and agrupador != "ALL":
        cond_agr, params_agr, vacio = _condiciones_agrupador_pgp(agrupador, mapa)
        if vacio:
            return "1=0", params, True
        condiciones.extend(cond_agr)
        params.update(params_agr)

    return " AND ".join(condiciones), params, False


def _resolver_col_nombre_tmpbi1(cur) -> Optional[str]:
    if _TMPBI1_COL_NOMBRE["col"] is not None:
        return _TMPBI1_COL_NOMBRE["col"]
    cur.execute("""
        SELECT COLUMN_NAME
        FROM ALL_TAB_COLUMNS
        WHERE TABLE_NAME = 'TMPBI1'
          AND COLUMN_NAME IN ('NOMBRES', 'NOMBRE', 'PACNOM', 'NOMBRE_PACIENTE', 'PACIENTE')
    """)
    cols_disponibles = {r[0].upper() for r in cur.fetchall()}
    col_nombre = next(
        (c for c in ("NOMBRES", "NOMBRE", "PACNOM", "NOMBRE_PACIENTE", "PACIENTE") if c in cols_disponibles),
        None,
    )
    _TMPBI1_COL_NOMBRE["col"] = col_nombre
    return col_nombre


def _resolver_col_cant_tmpbi1(cur) -> Optional[str]:
    if _TMPBI1_COL_CANT["col"] is not None:
        return _TMPBI1_COL_CANT["col"]
    cur.execute("""
        SELECT COLUMN_NAME
        FROM ALL_TAB_COLUMNS
        WHERE TABLE_NAME = 'TMPBI1'
          AND COLUMN_NAME IN ('CANT', 'CANTIDAD')
    """)
    cols_disponibles = {r[0].upper() for r in cur.fetchall()}
    col_cant = next((c for c in ("CANT", "CANTIDAD") if c in cols_disponibles), None)
    _TMPBI1_COL_CANT["col"] = col_cant
    return col_cant


def _tmpbi1_medico_especialidad_disponible(cur) -> bool:
    if _TMPBI1_MEDICO_ESP["ok"] is not None:
        return _TMPBI1_MEDICO_ESP["ok"]
    cur.execute("""
        SELECT COLUMN_NAME
        FROM ALL_TAB_COLUMNS
        WHERE TABLE_NAME = 'TMPBI1'
          AND COLUMN_NAME IN ('MEDICO', 'ESPECIALIDAD')
    """)
    cols = {r[0].upper() for r in cur.fetchall()}
    ok = "MEDICO" in cols and "ESPECIALIDAD" in cols
    _TMPBI1_MEDICO_ESP["ok"] = ok
    return ok


def _resolver_col_paciente_tmpbi1(cur) -> str:
    if _TMPBI1_COL_PACIENTE["col"] is not None:
        return _TMPBI1_COL_PACIENTE["col"] or "IDENTIFICACION"
    cur.execute("""
        SELECT COLUMN_NAME
        FROM ALL_TAB_COLUMNS
        WHERE TABLE_NAME = 'TMPBI1'
          AND COLUMN_NAME IN ('PACIDE', 'IDENTIFICACION')
    """)
    cols_disponibles = {r[0].upper() for r in cur.fetchall()}
    if "PACIDE" in cols_disponibles:
        col_pac = "PACIDE"
    elif "IDENTIFICACION" in cols_disponibles:
        col_pac = "IDENTIFICACION"
    else:
        col_pac = "IDENTIFICACION"
    _TMPBI1_COL_PACIENTE["col"] = col_pac
    return col_pac


def _pivot_resumen_pgp_python(rows_agregadas) -> list:
    grupos: dict[tuple, dict] = {}
    for agrupa, tarifa, codemp, empresa, num_mes, pacientes, valor_total in rows_agregadas:
        if num_mes is None:
            continue
        mes_i = int(num_mes)
        mes_key = _MES_NUM_TO_KEY.get(mes_i)
        if not mes_key:
            continue
        key = (agrupa, tarifa, codemp, empresa)
        if key not in grupos:
            grupos[key] = {
                "pacientes": {m: 0.0 for m in _MES_KEYS_PGP},
                "total": {m: 0.0 for m in _MES_KEYS_PGP},
            }
        grupos[key]["pacientes"][mes_key] += float(pacientes or 0)
        grupos[key]["total"][mes_key] += float(valor_total or 0)

    filas = []
    for (agrupa, tarifa, codemp, empresa), datos in sorted(grupos.items(), key=lambda x: (str(x[0][2]), str(x[0][0]))):
        for metrica, meses_map in (("Pacientes", datos["pacientes"]), ("Total", datos["total"])):
            acumulado = sum(meses_map.values())
            fila = {
                "agrupaempresa": agrupa,
                "tarifa": tarifa,
                "codempresa": codemp,
                "empresa": empresa,
                "metrica": metrica,
                "acumulado": acumulado,
            }
            for mk in _MES_KEYS_PGP:
                fila[mk] = meses_map[mk]
            filas.append(fila)

    filas.sort(key=lambda r: (str(r["codempresa"]), 0 if r["metrica"] == "Pacientes" else 1))
    return filas


def _valor_total_pgp_desde_filas_resumen(filas: list) -> float:
    return round(
        sum(float(r.get("acumulado") or 0) for r in filas if r.get("metrica") == "Total"),
        2,
    )


def _pgp_resumen_sanitas(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
    servicio: str = "",
) -> tuple[list, int]:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        codserv,
        mapa_cie10,
        servicio=servicio,
    )
    if vacio:
        return [], 0

    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_resumen(
            mapa_cie10,
            f_ini,
            f_fin,
            codempresa,
            agrupador,
            dx1,
            agrupappal,
            codserv,
            servicio,
            _pivot_resumen_pgp_python,
        )

    _configurar_cursor_pgp(cur)
    query_agr = f"""
        SELECT /*+ PARALLEL(t, 4) */
            GROUPING(t.agrupaempresa) AS g_agr,
            GROUPING(t.codempresa) AS g_cod,
            GROUPING(EXTRACT(MONTH FROM t.fecha)) AS g_mes,
            t.agrupaempresa,
            t.tarifa,
            t.codempresa,
            t.empresa,
            EXTRACT(MONTH FROM t.fecha) AS num_mes,
            COUNT(DISTINCT t.identificacion) AS pacientes_unicos,
            SUM(NVL(t.total, 0)) AS valor_total
        FROM tmpbi1 t
        WHERE {where_sql}
        GROUP BY GROUPING SETS (
            (t.agrupaempresa, t.tarifa, t.codempresa, t.empresa, EXTRACT(MONTH FROM t.fecha)),
            ()
        )
    """
    cur.execute(query_agr, params)
    rows_mensuales = []
    pacientes_unicos_rango = 0
    for g_agr, g_cod, g_mes, agrupa, tarifa, codemp, empresa, num_mes, pac, val in cur.fetchall():
        if g_agr == 1 and g_cod == 1 and g_mes == 1:
            pacientes_unicos_rango = int(pac or 0)
        elif g_agr == 0 and g_mes == 0:
            rows_mensuales.append((agrupa, tarifa, codemp, empresa, num_mes, pac, val))

    filas = _pivot_resumen_pgp_python(rows_mensuales)
    return filas, pacientes_unicos_rango


def _pgp_ranking_agrupappal_sanitas(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
    servicio: str = "",
) -> list:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        codserv,
        mapa_cie10,
        servicio=servicio,
    )
    if vacio:
        return []

    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_ranking_agrupappal(
            mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio
        )

    _configurar_cursor_pgp(cur)
    cur.execute(
        f"""
        SELECT /*+ PARALLEL(t, 4) */
            COALESCE(NULLIF(TRIM(t.agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL') AS agrupappal,
            SUM(NVL(t.total, 0)) AS total_facturado,
            COUNT(DISTINCT t.identificacion) AS total_pacientes,
            COUNT(*) AS total_registros
        FROM tmpbi1 t
        WHERE {where_sql}
        GROUP BY COALESCE(NULLIF(TRIM(t.agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL')
        ORDER BY SUM(NVL(t.total, 0)) DESC
        """,
        params,
    )
    return [
        {
            "agrupappal": row[0],
            "nombre": row[0],
            "total": float(row[1] or 0),
            "pacientes": int(row[2] or 0),
            "registros": int(row[3] or 0),
        }
        for row in cur.fetchall()
    ]


def _pgp_por_agrupador_sanitas(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
    servicio: str = "",
) -> list:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        codserv,
        mapa_cie10,
        servicio=servicio,
    )
    if vacio:
        return []

    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_por_agrupador(
            mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio
        )

    _configurar_cursor_pgp(cur)
    cur.execute(
        f"""
        SELECT /*+ PARALLEL(t, 4) */
            t.codempresa,
            UPPER(TRIM(t.dx1)) AS dx1,
            COUNT(*) AS registros,
            SUM(NVL(t.total, 0)) AS valor_total
        FROM tmpbi1 t
        WHERE {where_sql}
        GROUP BY t.codempresa, UPPER(TRIM(t.dx1))
        """,
        params,
    )
    filas_dx = cur.fetchall()

    dx_to_agr = mapa_cie10.get("dx_to_agrupador", {})
    acumulado_agr: dict[str, dict] = {}
    gran_total_valor = 0.0

    for codempresa, dx1_cod, registros, valor_total in filas_dx:
        agr = dx_to_agr.get(dx1_cod, "OTROS") if dx1_cod else "OTROS"
        val = float(valor_total or 0)
        regs = int(registros or 0)
        cod = str(codempresa or "")
        gran_total_valor += val

        if agr not in acumulado_agr:
            acumulado_agr[agr] = {
                "agrupador": agr,
                "valorTotal": 0.0,
                "valor10243": 0.0,
                "valor10244": 0.0,
                "registros": 0,
            }

        acumulado_agr[agr]["valorTotal"] += val
        acumulado_agr[agr]["registros"] += regs
        if cod == "10243":
            acumulado_agr[agr]["valor10243"] += val
        elif cod == "10244":
            acumulado_agr[agr]["valor10244"] += val

    por_agrupador = sorted(
        acumulado_agr.values(),
        key=lambda item: item["valorTotal"],
        reverse=True,
    )

    for idx, item in enumerate(por_agrupador, start=1):
        item["ranking"] = idx
        item["porcentaje"] = (
            round((item["valorTotal"] / gran_total_valor) * 100, 2)
            if gran_total_valor > 0
            else 0.0
        )

    return por_agrupador


def _pgp_detalle_sanitas(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
    orden_total: str = "default",
    servicio: str = "",
) -> list:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        codserv,
        mapa_cie10,
        servicio=servicio,
    )
    if vacio:
        return []

    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_detalle(
            mapa_cie10,
            f_ini,
            f_fin,
            codempresa,
            agrupador,
            dx1,
            agrupappal,
            codserv,
            orden_total,
            servicio,
        )

    col_nombre = _resolver_col_nombre_tmpbi1(cur)
    col_nombre_sql = f"t.{col_nombre}" if col_nombre else "''"
    dx_to_agr = mapa_cie10.get("dx_to_agrupador", {})
    orden_limpio = _normalizar_orden_total_pgp(orden_total)
    order_by_sql = _orden_sql_detalle_pgp(orden_limpio)

    query = f"""
        SELECT /*+ PARALLEL(t, 4) */
            TO_CHAR(TRUNC(t.fecha), 'YYYY-MM-DD') AS fecha,
            TO_CHAR(t.fecha, 'YYYY-MM') AS mes,
            t.agrupaempresa,
            t.tarifa,
            t.codempresa,
            CASE t.codempresa
                WHEN '10243' THEN 'EPS SANITAS CONTRIBUTIVO'
                WHEN '10244' THEN 'EPS SANITAS SUBSIDIADO'
                ELSE t.empresa
            END AS empresa,
            t.fuente,
            TRIM(t.concepto) AS concepto,
            TRIM(t.servicio) AS servicio,
            TRIM(t.codserv) AS codserv,
            TRIM(t.agrupappal) AS agrupappal,
            TRIM(t.agrupserv1) AS agrupserv1,
            t.identificacion,
            {col_nombre_sql} AS nombre_paciente,
            t.dx1,
            t.dx1nom,
            NVL(t.total, 0) AS total
        FROM tmpbi1 t
        WHERE {where_sql}
        ORDER BY {order_by_sql}
    """
    _configurar_cursor_pgp(cur)
    cur.execute(query, params)
    registros = []
    for r in cur.fetchall():
        dx1_val = str(r[14] or "").strip()
        agrupador_row = dx_to_agr.get(dx1_val.upper(), "OTROS")
        registros.append({
            "fecha": r[0],
            "mes": r[1],
            "agrupaempresa": r[2],
            "tarifa": r[3],
            "codempresa": r[4],
            "empresa": r[5],
            "fuente": r[6] or "",
            "concepto": str(r[7] or "").strip(),
            "servicio": str(r[8] or "").strip(),
            "codserv": str(r[9] or "").strip(),
            "agrupappal": str(r[10] or "").strip(),
            "agrupserv1": str(r[11] or "").strip(),
            "agrupaserv1": str(r[11] or "").strip(),
            "identificacion": str(r[12] or ""),
            "nombres": str(r[13] or "").strip(),
            "agrupador": agrupador_row,
            "dx1": dx1_val,
            "dx1nom": str(r[15] or "").strip(),
            "total": float(r[16] or 0),
        })
    return registros


def _pgp_medicamentos_oncologicos_sanitas(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
    servicio: str = "",
) -> list:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        codserv,
        mapa_cie10,
        servicio=servicio,
    )
    if vacio:
        return []

    col_cant = _resolver_col_cant_tmpbi1(cur)
    col_pac = _resolver_col_paciente_tmpbi1(cur)
    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_medicamentos(
            mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio, col_cant
        )

    if col_cant:
        cantidad_sql = f"SUM(NVL(t.{col_cant}, 1))"
    else:
        cantidad_sql = "COUNT(*)"

    where_concepto = (
        f"{where_sql} AND UPPER(TRIM(t.concepto)) = 'MEDICAMENTO ONCOLOGICO'"
    )

    query = f"""
        SELECT /*+ PARALLEL(t, 4) */
            NVL(TRIM(t.codserv), 'SIN_CODIGO') AS codserv,
            NVL(UPPER(TRIM(t.servicio)), 'SIN DESCRIPCIÓN') AS servicio,
            {cantidad_sql} AS cantidad_consumida,
            COUNT(*) AS registros,
            COUNT(DISTINCT TRIM(t.{col_pac})) AS pacientes_unicos,
            SUM(NVL(t.total, 0)) AS valor_total
        FROM tmpbi1 t
        WHERE {where_concepto}
        GROUP BY
            NVL(TRIM(t.codserv), 'SIN_CODIGO'),
            NVL(UPPER(TRIM(t.servicio)), 'SIN DESCRIPCIÓN')
        ORDER BY 3 DESC, 6 DESC
    """
    _configurar_cursor_pgp(cur)
    cur.execute(query, params)
    items = []
    for row in cur.fetchall():
        items.append({
            "codserv": str(row[0] or "SIN_CODIGO"),
            "servicio": str(row[1] or "SIN DESCRIPCIÓN"),
            "cantidad_consumida": float(row[2] or 0),
            "registros": int(row[3] or 0),
            "pacientes_unicos": int(row[4] or 0),
            "valor_total": float(row[5] or 0),
        })
    return items


def _pgp_medicos_sanitas(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str = "ALL",
    agrupador: str = "ALL",
    dx1: str = "",
    agrupappal: str = "ALL",
    codserv: str = "",
    servicio: str = "",
) -> list:
    if not _tmpbi1_medico_especialidad_disponible(cur):
        return []

    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        agrupador,
        dx1,
        agrupappal,
        codserv,
        mapa_cie10,
        servicio=servicio,
    )
    if vacio:
        return []

    col_pac = _resolver_col_paciente_tmpbi1(cur)
    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_medicos(
            mapa_cie10, f_ini, f_fin, codempresa, agrupador, dx1, agrupappal, codserv, servicio, True
        )

    where_med = f"{where_sql} AND TRIM(t.medico) IS NOT NULL"

    query = f"""
        SELECT /*+ PARALLEL(t, 4) */
            NVL(UPPER(TRIM(t.medico)), 'SIN MÉDICO ASIGNADO') AS medico,
            NVL(UPPER(TRIM(t.especialidad)), 'SIN ESPECIALIDAD') AS especialidad,
            COUNT(*) AS cantidad_atenciones,
            COUNT(DISTINCT TRIM(t.{col_pac})) AS pacientes_unicos,
            SUM(NVL(t.total, 0)) AS valor_total
        FROM tmpbi1 t
        WHERE {where_med}
        GROUP BY
            NVL(UPPER(TRIM(t.medico)), 'SIN MÉDICO ASIGNADO'),
            NVL(UPPER(TRIM(t.especialidad)), 'SIN ESPECIALIDAD')
        ORDER BY 3 DESC, 5 DESC
    """
    _configurar_cursor_pgp(cur)
    cur.execute(query, params)
    items = []
    for row in cur.fetchall():
        items.append({
            "medico": str(row[0] or "SIN MÉDICO ASIGNADO"),
            "especialidad": str(row[1] or "SIN ESPECIALIDAD"),
            "cantidad_atenciones": int(row[2] or 0),
            "pacientes_unicos": int(row[3] or 0),
            "valor_total": float(row[4] or 0),
        })
    return items


def _pgp_servicios_sugerencias_sanitas(
    cur,
    mapa_cie10: dict,
    f_ini: str,
    f_fin: str,
    codempresa: str,
    q: str,
) -> list:
    where_sql, params, vacio = _construir_filtros_pgp(
        f_ini,
        f_fin,
        codempresa,
        "ALL",
        "",
        "ALL",
        "",
        mapa_cie10,
        aplicar_filtro_agrupappal=False,
        aplicar_filtro_codserv=False,
        servicio="",
    )
    if vacio:
        return []

    q_limpio = (q or "").strip().upper()
    if not q_limpio:
        return []

    params["filtro_q"] = f"%{q_limpio}%"
    where_busqueda = f"{where_sql} AND UPPER(TRIM(t.servicio)) LIKE :filtro_q"

    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa_cie10, f_ini, f_fin):
        return store.query_servicios_sugerencias(mapa_cie10, f_ini, f_fin, codempresa, q)

    query = f"""
        SELECT servicio, codserv, registros
        FROM (
            SELECT /*+ PARALLEL(t, 4) */
                NVL(UPPER(TRIM(t.servicio)), '') AS servicio,
                MIN(TRIM(t.codserv)) AS codserv,
                COUNT(*) AS registros
            FROM tmpbi1 t
            WHERE {where_busqueda}
            GROUP BY NVL(UPPER(TRIM(t.servicio)), '')
            ORDER BY COUNT(*) DESC, servicio ASC
        )
        WHERE ROWNUM <= 25
    """
    _configurar_cursor_pgp(cur)
    cur.execute(query, params)
    items = []
    for row in cur.fetchall():
        serv = str(row[0] or "").strip()
        if not serv:
            continue
        items.append({
            "servicio": serv,
            "codserv": str(row[1] or "").strip() or None,
            "registros": int(row[2] or 0),
        })
    return items


@app.get("/api/notas-tecnicas/{id_nota}/pgp-resumen-mensual")
def obtener_resumen_mensual_pgp_por_nota(
    id_nota: int,
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    codempresa: str = Query("ALL"),
    agrupappal: str = Query("ALL"),
    codserv: str = Query(""),
    servicio: str = Query(""),
    agrupador: str = Query("ALL"),
    dx1: str = Query(""),
    user=Depends(get_current_user),
):
    anio_actual = date.today().year
    f_ini = fecha_inicio or f"{anio_actual}-01-01"
    f_fin = fecha_fin or f"{anio_actual}-12-31"
    servicio_limpio = (servicio or "").strip()

    conn = get_connection()
    cur = conn.cursor()
    try:
        eps_info = obtener_config_eps_nota(cur, id_nota)
        if not eps_info["configurado"]:
            return {
                "configurado": False,
                "contratante": eps_info["contratante"],
                "fecha_inicio": f_ini,
                "fecha_fin": f_fin,
                "agrupadores": [],
                "agrupappales": [],
                "servicios": [],
                "catalogo_cups_servicios": [],
                "por_agrupador": [],
                "ranking_agrupappal": [],
                "valor_total_pgp": 0,
                "data": [],
            }
        if eps_info["eps_key"] == "SANITAS":
            cache_key = _pgp_cache_key(
                id_nota,
                f_ini,
                f_fin,
                codempresa,
                agrupador,
                dx1,
                agrupappal,
                codserv,
                "resumen",
                servicio=servicio_limpio,
            )
            cached = _pgp_cache_get("resumen", cache_key)
            if cached is not None:
                return cached

            mapa_cie10 = obtener_mapa_cie10(cur)
            lista_agrupappales = obtener_agrupappales_con_datos_pgp(
                cur,
                mapa_cie10,
                f_ini,
                f_fin,
                codempresa,
                agrupador,
                dx1,
                agrupappal,
                codserv,
                servicio_limpio,
            )
            lista_servicios = obtener_servicios_con_datos_pgp(
                cur,
                mapa_cie10,
                f_ini,
                f_fin,
                codempresa,
                agrupador,
                dx1,
                agrupappal,
                codserv,
            )
            catalogo_cups_servicios = obtener_catalogo_cups_servicios_pgp(
                cur,
                mapa_cie10,
                f_ini,
                f_fin,
                codempresa,
                agrupador,
                dx1,
                agrupappal,
            )
            lista_agrupadores = list(mapa_cie10.get("agrupadores_ordenados", []))
            filas, pacientes_unicos = _pgp_resumen_sanitas(
                cur,
                mapa_cie10,
                f_ini,
                f_fin,
                codempresa,
                agrupador,
                dx1,
                agrupappal,
                codserv,
                servicio_limpio,
            )
            ranking_agrupappal = _pgp_ranking_agrupappal_sanitas(
                cur,
                mapa_cie10,
                f_ini,
                f_fin,
                codempresa,
                agrupador,
                dx1,
                agrupappal,
                codserv,
                servicio_limpio,
            )
            payload = {
                "configurado": True,
                "contratante": eps_info["contratante"],
                "fecha_inicio": f_ini,
                "fecha_fin": f_fin,
                "agrupadores": lista_agrupadores,
                "agrupappales": lista_agrupappales,
                "servicios": lista_servicios,
                "catalogo_cups_servicios": catalogo_cups_servicios,
                "pacientes_unicos_rango": pacientes_unicos,
                "valor_total_pgp": _valor_total_pgp_desde_filas_resumen(filas),
                "por_agrupador": [],
                "ranking_agrupappal": ranking_agrupappal,
                "data": filas,
            }
            _pgp_cache_set("resumen", cache_key, payload)
            return payload
        return {
            "configurado": False,
            "contratante": eps_info["contratante"],
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "agrupadores": [],
            "agrupappales": [],
            "servicios": [],
            "catalogo_cups_servicios": [],
            "por_agrupador": [],
            "ranking_agrupappal": [],
            "valor_total_pgp": 0,
            "data": [],
        }
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error consultando resumen PGP en tmpbi1: {str(e)}")
    finally:
        cur.close()
        conn.close()


@app.get("/api/notas-tecnicas/{id_nota}/pgp-detalle-pacientes")
def obtener_detalle_pacientes_pgp_por_nota(
    id_nota: int,
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    codempresa: str = Query("ALL"),
    agrupappal: str = Query("ALL"),
    codserv: str = Query(""),
    servicio: str = Query(""),
    agrupador: str = Query("ALL"),
    dx1: str = Query(""),
    orden_total: str = Query("default"),
    user=Depends(get_current_user),
):
    anio_actual = date.today().year
    f_ini = fecha_inicio or f"{anio_actual}-01-01"
    f_fin = fecha_fin or f"{anio_actual}-12-31"
    servicio_limpio = (servicio or "").strip()
    orden_limpio = _normalizar_orden_total_pgp(orden_total)

    conn = get_connection()
    cur = conn.cursor()
    try:
        eps_info = obtener_config_eps_nota(cur, id_nota)
        if not eps_info["configurado"]:
            return {
                "configurado": False,
                "contratante": eps_info["contratante"],
                "fecha_inicio": f_ini,
                "fecha_fin": f_fin,
                "total_registros": 0,
                "orden_total": orden_limpio,
                "data": [],
            }
        if eps_info["eps_key"] == "SANITAS":
            cache_key = _pgp_cache_key(
                id_nota,
                f_ini,
                f_fin,
                codempresa,
                agrupador,
                dx1,
                agrupappal,
                codserv,
                "detalle",
                orden_limpio,
                servicio_limpio,
            )
            cached = _pgp_cache_get("detalle", cache_key)
            if cached is not None:
                return cached

            mapa_cie10 = obtener_mapa_cie10(cur)
            registros = _pgp_detalle_sanitas(
                cur,
                mapa_cie10,
                f_ini,
                f_fin,
                codempresa,
                agrupador,
                dx1,
                agrupappal,
                codserv,
                orden_limpio,
                servicio_limpio,
            )
            payload = {
                "configurado": True,
                "contratante": eps_info["contratante"],
                "fecha_inicio": f_ini,
                "fecha_fin": f_fin,
                "total_registros": len(registros),
                "orden_total": orden_limpio,
                "data": registros,
            }
            _pgp_cache_set("detalle", cache_key, payload)
            return payload
        return {
            "configurado": False,
            "contratante": eps_info["contratante"],
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "total_registros": 0,
            "orden_total": orden_limpio,
            "data": [],
        }
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error consultando detalle de pacientes PGP: {str(e)}")
    finally:
        cur.close()
        conn.close()


@app.get("/api/notas-tecnicas/{id_nota}/pgp-medicamentos-oncologicos")
def obtener_medicamentos_oncologicos_pgp_por_nota(
    id_nota: int,
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    codempresa: str = Query("ALL"),
    agrupappal: str = Query("ALL"),
    codserv: str = Query(""),
    servicio: str = Query(""),
    agrupador: str = Query("ALL"),
    dx1: str = Query(""),
    user=Depends(get_current_user),
):
    anio_actual = date.today().year
    f_ini = fecha_inicio or f"{anio_actual}-01-01"
    f_fin = fecha_fin or f"{anio_actual}-12-31"
    servicio_limpio = (servicio or "").strip()

    conn = get_connection()
    cur = conn.cursor()
    try:
        eps_info = obtener_config_eps_nota(cur, id_nota)
        vacio_payload = {
            "configurado": False,
            "contratante": eps_info.get("contratante"),
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "total_medicamentos": 0,
            "total_cantidad": 0,
            "total_valor": 0,
            "items": [],
        }
        if not eps_info["configurado"]:
            return vacio_payload

        if eps_info["eps_key"] != "SANITAS":
            vacio_payload["configurado"] = False
            return vacio_payload

        cache_key = _pgp_cache_key(
            id_nota,
            f_ini,
            f_fin,
            codempresa,
            agrupador,
            dx1,
            agrupappal,
            codserv,
            "med_onco",
            servicio=servicio_limpio,
        )
        cached = _pgp_cache_get("med_onco", cache_key)
        if cached is not None:
            return cached

        mapa_cie10 = obtener_mapa_cie10(cur)
        items = _pgp_medicamentos_oncologicos_sanitas(
            cur,
            mapa_cie10,
            f_ini,
            f_fin,
            codempresa,
            agrupador,
            dx1,
            agrupappal,
            codserv,
            servicio_limpio,
        )
        total_cantidad = sum(i["cantidad_consumida"] for i in items)
        total_valor = sum(i["valor_total"] for i in items)
        payload = {
            "configurado": True,
            "contratante": eps_info["contratante"],
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "total_medicamentos": len(items),
            "total_cantidad": total_cantidad,
            "total_valor": total_valor,
            "items": items,
        }
        _pgp_cache_set("med_onco", cache_key, payload)
        return payload
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(
            status_code=500,
            detail=f"Error consultando medicamentos oncológicos PGP: {str(e)}",
        )
    finally:
        cur.close()
        conn.close()


@app.get("/api/notas-tecnicas/{id_nota}/pgp-medicos")
def obtener_medicos_pgp_por_nota(
    id_nota: int,
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    codempresa: str = Query("ALL"),
    agrupappal: str = Query("ALL"),
    codserv: str = Query(""),
    servicio: str = Query(""),
    agrupador: str = Query("ALL"),
    dx1: str = Query(""),
    user=Depends(get_current_user),
):
    anio_actual = date.today().year
    f_ini = fecha_inicio or f"{anio_actual}-01-01"
    f_fin = fecha_fin or f"{anio_actual}-12-31"
    servicio_limpio = (servicio or "").strip()

    conn = get_connection()
    cur = conn.cursor()
    try:
        eps_info = obtener_config_eps_nota(cur, id_nota)
        vacio_payload = {
            "configurado": False,
            "contratante": eps_info.get("contratante"),
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "total_medicos": 0,
            "total_atenciones": 0,
            "total_valor": 0,
            "items": [],
        }
        if not eps_info["configurado"]:
            return vacio_payload

        if eps_info["eps_key"] != "SANITAS":
            vacio_payload["configurado"] = False
            return vacio_payload

        cache_key = _pgp_cache_key(
            id_nota,
            f_ini,
            f_fin,
            codempresa,
            agrupador,
            dx1,
            agrupappal,
            codserv,
            "medicos_v1",
            servicio=servicio_limpio,
        )
        cached = _pgp_cache_get("medicos_v1", cache_key)
        if cached is not None:
            return cached

        mapa_cie10 = obtener_mapa_cie10(cur)
        items = _pgp_medicos_sanitas(
            cur,
            mapa_cie10,
            f_ini,
            f_fin,
            codempresa,
            agrupador,
            dx1,
            agrupappal,
            codserv,
            servicio_limpio,
        )
        total_atenciones = sum(i["cantidad_atenciones"] for i in items)
        total_valor = sum(i["valor_total"] for i in items)
        payload = {
            "configurado": True,
            "contratante": eps_info["contratante"],
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "total_medicos": len(items),
            "total_atenciones": total_atenciones,
            "total_valor": total_valor,
            "items": items,
        }
        _pgp_cache_set("medicos_v1", cache_key, payload)
        return payload
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error consultando médicos PGP: {str(e)}")
    finally:
        cur.close()
        conn.close()


@app.get("/api/notas-tecnicas/{id_nota}/pgp-servicios-sugerencias")
def sugerencias_servicios_pgp_por_nota(
    id_nota: int,
    q: str = Query(""),
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    codempresa: str = Query("ALL"),
    user=Depends(get_current_user),
):
    q_limpio = (q or "").strip()
    if not q_limpio or len(q_limpio) < 2:
        return {"items": []}

    anio_actual = date.today().year
    f_ini = fecha_inicio or f"{anio_actual}-01-01"
    f_fin = fecha_fin or f"{anio_actual}-12-31"

    conn = get_connection()
    cur = conn.cursor()
    try:
        eps_info = obtener_config_eps_nota(cur, id_nota)
        if not eps_info["configurado"] or eps_info["eps_key"] != "SANITAS":
            return {"items": []}

        cache_key = _pgp_cache_key(
            id_nota,
            f_ini,
            f_fin,
            codempresa,
            "ALL",
            "",
            "ALL",
            "",
            "sug_servicio_v1",
            servicio=q_limpio.upper(),
        )
        cached = _pgp_cache_get("sug_servicio_v1", cache_key)
        if cached is not None:
            return cached

        mapa_cie10 = obtener_mapa_cie10(cur)
        items = _pgp_servicios_sugerencias_sanitas(
            cur, mapa_cie10, f_ini, f_fin, codempresa, q_limpio
        )
        payload = {"items": items}
        _pgp_cache_set("sug_servicio_v1", cache_key, payload)
        return payload
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(
            status_code=500,
            detail=f"Error consultando sugerencias de servicio PGP: {str(e)}",
        )
    finally:
        cur.close()
        conn.close()


_MES_NUM_COMPARATIVO = {
    "01": "Enero",
    "02": "Febrero",
    "03": "Marzo",
    "04": "Abril",
    "05": "Mayo",
    "06": "Junio",
    "07": "Julio",
    "08": "Agosto",
    "09": "Septiembre",
    "10": "Octubre",
    "11": "Noviembre",
    "12": "Diciembre",
}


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


def _es_estado_cotizaciones(estado: Optional[str]) -> bool:
    if not estado:
        return False
    return estado.strip().upper() in ("COTIZACIONES", "CONTRATACION")


def _costo_mensual_detalle_nt(poblacion: int, frecuencia_anual: float, costo_medio_evento: float) -> float:
    eventos_anio = frecuencia_anual * poblacion
    eventos_mes = eventos_anio / 12.0
    return eventos_mes * costo_medio_evento


def _techos_agrupadores_desde_nota(nota: dict) -> dict[str, dict]:
    poblacion = int(nota.get("poblacion") or 0)
    techos: dict[str, dict] = {}
    for agr in nota.get("agrupadores", []):
        nombre = str(agr.get("nombre_agrupador") or "").strip()
        clave = normalizar_nombre_agrupador(nombre)
        if not clave:
            continue
        pactado = 0.0
        cotiz = 0.0
        for det in agr.get("detalles", []):
            costo = _costo_mensual_detalle_nt(
                poblacion,
                float(det.get("frecuencia_anual") or 0),
                float(det.get("costo_medio_evento") or 0),
            )
            if _es_estado_cotizaciones(det.get("estado_contratacion")):
                cotiz += costo
            else:
                pactado += costo
        if clave in techos:
            techos[clave]["costo_mensual_pactado"] += pactado
            techos[clave]["cotizaciones_pendientes"] += cotiz
        else:
            techos[clave] = {
                "clave": clave,
                "agrupador_nt": nombre,
                "costo_mensual_pactado": pactado,
                "cotizaciones_pendientes": cotiz,
            }
    return techos


def _where_sql_comparativo_pgp(f_ini: str, f_fin: str, codempresa: str) -> tuple[str, dict]:
    condiciones = [
        "t.tarifa = 'DN'",
        "(t.fuente <> 'AC' OR t.fuente IS NULL)",
        _condicion_fecha_pgp(),
    ]
    params: dict = {"fecha_inicio": f_ini, "fecha_fin": f_fin}
    if codempresa in ("10243", "10244"):
        condiciones.append("t.codempresa = :codempresa")
        params["codempresa"] = codempresa
    else:
        condiciones.append("t.codempresa IN ('10243', '10244')")
    return " AND ".join(condiciones), params


def _pgp_comparativo_cache_key(id_nota: int, f_ini: str, f_fin: str, codempresa: str) -> str:
    return f"comparativo_v2|{id_nota}|{f_ini}|{f_fin}|{codempresa}"


def _pgp_comparativo_servicios_cache_key(id_nota: int, anio: int, codempresa: str) -> str:
    return f"comparativo_servicios_v2|{id_nota}|{anio}|{codempresa}"


def _techos_cups_desde_nota(nota: dict) -> dict[str, dict]:
    poblacion = int(nota.get("poblacion") or 0)
    acum: dict[str, dict] = {}
    for agr in nota.get("agrupadores", []):
        agr_nombre = str(agr.get("nombre_agrupador") or "").strip()
        for det in agr.get("detalles", []):
            if _es_estado_cotizaciones(det.get("estado_contratacion")):
                continue
            cod = str(det.get("codigo_cups") or "").strip().upper()
            if not cod:
                continue
            frec_anual = float(det.get("frecuencia_anual") or 0)
            cme = float(det.get("costo_medio_evento") or 0)
            eventos_mes = (frec_anual * poblacion) / 12.0
            techo_mes = eventos_mes * cme
            if cod not in acum:
                acum[cod] = {
                    "codigo_cups": cod,
                    "descripcion_nt": str(det.get("descripcion") or "").strip(),
                    "agrupador_nt": agr_nombre,
                    "frecuencia_pactada_mes": 0.0,
                    "tarifa_unitaria_nt": cme,
                    "techo_mensual_nt": 0.0,
                }
            else:
                if len(str(det.get("descripcion") or "")) > len(acum[cod]["descripcion_nt"]):
                    acum[cod]["descripcion_nt"] = str(det.get("descripcion") or "").strip()
            acum[cod]["frecuencia_pactada_mes"] += eventos_mes
            acum[cod]["techo_mensual_nt"] += techo_mes
            if not acum[cod]["agrupador_nt"] and agr_nombre:
                acum[cod]["agrupador_nt"] = agr_nombre
    return acum


def _estado_mes_comparativo_servicio(pactado: float, real: float) -> str:
    if real <= 0:
        return "SIN_CONSUMO"
    if pactado <= 0:
        return "CRITICA"
    pct = (real / pactado) * 100.0
    if pct > 100:
        return "CRITICA"
    if pct >= 85:
        return "PREVENTIVA"
    return "OK"


def construir_comparativo_servicios_pgp(
    techos_cups: dict[str, dict],
    filas_ejec: list[tuple],
    anio: int,
) -> dict:
    ejec_por_cups: dict[str, dict] = {}
    servicio_tmpbi: dict[str, str] = {}

    for codserv, servicio, mes_raw, cantidad, registros, pacientes, ejecutado in filas_ejec:
        cod = str(codserv or "").strip().upper()
        if not cod:
            continue
        if servicio:
            prev = servicio_tmpbi.get(cod, "")
            srv = str(servicio).strip()
            if len(srv) > len(prev):
                servicio_tmpbi[cod] = srv
        try:
            mes_int = int(mes_raw or 0)
        except (TypeError, ValueError):
            continue
        if mes_int < 1 or mes_int > 12:
            continue
        mk = f"{mes_int:02d}"
        if cod not in ejec_por_cups:
            ejec_por_cups[cod] = {}
        prev = ejec_por_cups[cod].get(
            mk,
            {"ejecutado": 0.0, "cantidad": 0.0, "pacientes": 0, "registros": 0},
        )
        ejec_por_cups[cod][mk] = {
            "ejecutado": prev["ejecutado"] + float(ejecutado or 0),
            "cantidad": prev["cantidad"] + float(cantidad or 0),
            "pacientes": prev["pacientes"] + int(pacientes or 0),
            "registros": prev["registros"] + int(registros or 0),
        }

    # Solo CUPS contratados en NT_DETALLE_CUPS (LEFT JOIN hacia tmpbi1; sin codserv huérfanos).
    todas_claves = set(techos_cups.keys())
    items: list[dict] = []
    alertas: list[dict] = []
    alerta_id = 0
    meses_keys = [f"{m:02d}" for m in range(1, 13)]
    totales_mes = {mk: {"pactado": 0.0, "ejecutado": 0.0, "cantidad_pactada": 0.0, "cantidad_real": 0.0} for mk in meses_keys}
    totales_mes["ALL"] = {"pactado": 0.0, "ejecutado": 0.0, "cantidad_pactada": 0.0, "cantidad_real": 0.0}

    techo_mensual_total = 0.0
    ejecutado_anual_total = 0.0

    for cod in sorted(
        todas_claves,
        key=lambda c: -(techos_cups.get(c, {}).get("techo_mensual_nt", 0)),
    ):
        nt = techos_cups[cod]
        pactado_mensual = float(nt["techo_mensual_nt"])
        frec_pactada = float(nt["frecuencia_pactada_mes"])
        techo_mensual_total += pactado_mensual

        meses: dict = {}
        total_anual_ejecutado = 0.0
        total_anual_cantidad = 0.0
        srv_tmp = servicio_tmpbi.get(cod) or "Sin consumo registrado en tmpbi1"

        for mk in meses_keys:
            cell = (ejec_por_cups.get(cod) or {}).get(mk, {})
            ejecutado = float(cell.get("ejecutado", 0))
            cantidad = float(cell.get("cantidad", 0))
            pacientes = int(cell.get("pacientes", 0))
            total_anual_ejecutado += ejecutado
            total_anual_cantidad += cantidad
            diferencia = ejecutado - pactado_mensual
            porcentaje = (
                (ejecutado / pactado_mensual * 100.0)
                if pactado_mensual > 0
                else (100.0 if ejecutado > 0 else 0.0)
            )
            estado = _estado_mes_comparativo_servicio(pactado_mensual, ejecutado)
            meses[mk] = {
                "ejecutado": ejecutado,
                "cantidad": cantidad,
                "pacientes": pacientes,
                "pactado": pactado_mensual,
                "frecuencia_pactada": frec_pactada,
                "diferencia": diferencia,
                "porcentaje": round(porcentaje, 2),
                "estado": estado,
            }

            totales_mes[mk]["pactado"] += pactado_mensual
            totales_mes[mk]["ejecutado"] += ejecutado
            totales_mes[mk]["cantidad_pactada"] += frec_pactada
            totales_mes[mk]["cantidad_real"] += cantidad

            if ejecutado <= 0:
                continue

            nombre_mes = _MES_NUM_COMPARATIVO.get(mk, mk)
            if estado == "CRITICA" and pactado_mensual > 0:
                alerta_id += 1
                diff_abs = abs(diferencia)
                alertas.append({
                    "id": alerta_id,
                    "severidad": "CRITICA",
                    "mes": mk,
                    "anio": anio,
                    "nombre_mes": nombre_mes,
                    "codigo_cups": cod,
                    "descripcion_nt": nt["descripcion_nt"],
                    "servicio_tmpbi1": srv_tmp,
                    "agrupador_nt": nt["agrupador_nt"],
                    "pactado": pactado_mensual,
                    "real": ejecutado,
                    "diferencia": diferencia,
                    "porcentaje": round(porcentaje, 2),
                    "cantidad_pactada": frec_pactada,
                    "cantidad_real": cantidad,
                    "excedente": diff_abs,
                })
            elif estado == "PREVENTIVA":
                alerta_id += 1
                alertas.append({
                    "id": alerta_id,
                    "severidad": "PREVENTIVA",
                    "mes": mk,
                    "anio": anio,
                    "nombre_mes": nombre_mes,
                    "codigo_cups": cod,
                    "descripcion_nt": nt["descripcion_nt"],
                    "servicio_tmpbi1": srv_tmp,
                    "agrupador_nt": nt["agrupador_nt"],
                    "pactado": pactado_mensual,
                    "real": ejecutado,
                    "diferencia": diferencia,
                    "porcentaje": round(porcentaje, 2),
                    "cantidad_pactada": frec_pactada,
                    "cantidad_real": cantidad,
                    "excedente": abs(diferencia),
                })
            if frec_pactada > 0 and cantidad > frec_pactada:
                alerta_id += 1
                alertas.append({
                    "id": alerta_id,
                    "severidad": "FRECUENCIA",
                    "mes": mk,
                    "anio": anio,
                    "nombre_mes": nombre_mes,
                    "codigo_cups": cod,
                    "descripcion_nt": nt["descripcion_nt"],
                    "servicio_tmpbi1": srv_tmp,
                    "agrupador_nt": nt["agrupador_nt"],
                    "pactado": frec_pactada,
                    "real": cantidad,
                    "diferencia": cantidad - frec_pactada,
                    "porcentaje": round((cantidad / frec_pactada) * 100, 2),
                    "cantidad_pactada": frec_pactada,
                    "cantidad_real": cantidad,
                    "excedente": abs(cantidad - frec_pactada),
                })

        ejecutado_anual_total += total_anual_ejecutado
        totales_mes["ALL"]["pactado"] += pactado_mensual * 12
        totales_mes["ALL"]["ejecutado"] += total_anual_ejecutado
        totales_mes["ALL"]["cantidad_pactada"] += frec_pactada * 12
        totales_mes["ALL"]["cantidad_real"] += total_anual_cantidad

        items.append({
            "codigo_cups": cod,
            "descripcion_nt": nt["descripcion_nt"],
            "servicio_tmpbi1": srv_tmp,
            "agrupador_nt": nt["agrupador_nt"],
            "frecuencia_pactada_mes": round(frec_pactada, 4),
            "tarifa_unitaria_nt": float(nt["tarifa_unitaria_nt"]),
            "techo_mensual_nt": pactado_mensual,
            "total_anual_pactado": pactado_mensual * 12,
            "total_anual_ejecutado": total_anual_ejecutado,
            "meses": meses,
        })

    items.sort(key=lambda x: x["total_anual_ejecutado"], reverse=True)
    alertas.sort(key=lambda a: (-(a.get("excedente") or 0), a.get("mes") or ""))

    techo_anual_total = techo_mensual_total * 12
    agrupadores_nt = sorted({i["agrupador_nt"] for i in items if i.get("agrupador_nt")})

    return {
        "anio": anio,
        "agrupadores_nt": agrupadores_nt,
        "resumen_anual": {
            "techo_mensual_total": techo_mensual_total,
            "techo_anual_total": techo_anual_total,
            "ejecutado_anual_total": ejecutado_anual_total,
            "desviacion_anual": ejecutado_anual_total - techo_anual_total,
            "total_alertas_criticas": sum(1 for a in alertas if a["severidad"] == "CRITICA"),
            "total_alertas_preventivas": sum(1 for a in alertas if a["severidad"] == "PREVENTIVA"),
        },
        "totales_mes": totales_mes,
        "items": items,
        "alertas": alertas,
    }


def _estado_mes_comparativo(pactado: float, real: float) -> str:
    if pactado <= 0 and real > 0:
        return "SIN_TECHO"
    if pactado <= 0:
        return "SIN_DATOS"
    pct = (real / pactado) * 100.0
    if pct > 100:
        return "CRITICA"
    if pct >= 85:
        return "PREVENTIVA"
    return "OK"


def construir_comparativo_pgp(
    nota: dict,
    filas_tmpbi: list[tuple],
    anio: int,
) -> dict:
    techos = _techos_agrupadores_desde_nota(nota)

    real_por_clave: dict[str, dict] = {}
    etiqueta_bd: dict[str, str] = {}
    for agrupappal_raw, periodo_mes, total_real, pacientes, registros in filas_tmpbi:
        etiqueta = str(agrupappal_raw or "SIN AGRUPADOR PRINCIPAL").strip()
        clave = normalizar_nombre_agrupador(etiqueta) or "SIN AGRUPADOR PRINCIPAL"
        if clave not in real_por_clave:
            real_por_clave[clave] = {}
            etiqueta_bd[clave] = etiqueta
        elif etiqueta and len(etiqueta) > len(etiqueta_bd.get(clave, "")):
            etiqueta_bd[clave] = etiqueta
        mes_key = str(periodo_mes or "")[-2:] if periodo_mes else ""
        if len(mes_key) != 2:
            continue
        prev = real_por_clave[clave].get(
            mes_key, {"real": 0.0, "pacientes": 0, "registros": 0}
        )
        real_por_clave[clave][mes_key] = {
            "real": prev["real"] + float(total_real or 0),
            "pacientes": prev["pacientes"] + int(pacientes or 0),
            "registros": prev["registros"] + int(registros or 0),
        }

    todas_claves = set(techos.keys()) | set(real_por_clave.keys())
    comparativo_items: list[dict] = []
    alertas: list[dict] = []
    alerta_id = 0

    techo_mensual_total = sum(t["costo_mensual_pactado"] for t in techos.values())
    ejecutado_anual_total = 0.0

    for clave in sorted(todas_claves, key=lambda k: techos.get(k, {}).get("agrupador_nt", k)):
        techo_nt = techos.get(clave)
        sin_techo_nt = techo_nt is None
        pactado_mensual = float(techo_nt["costo_mensual_pactado"]) if techo_nt else 0.0
        cotizaciones = float(techo_nt["cotizaciones_pendientes"]) if techo_nt else 0.0
        agrupador_nt = techo_nt["agrupador_nt"] if techo_nt else (etiqueta_bd.get(clave) or clave)
        agrupappal_bd = etiqueta_bd.get(clave) or agrupador_nt

        meses: dict = {}
        total_anual_real = 0.0
        for mk in [f"{m:02d}" for m in range(1, 13)]:
            cell = (real_por_clave.get(clave) or {}).get(mk, {})
            real = float(cell.get("real", 0))
            pacientes = int(cell.get("pacientes", 0))
            registros = int(cell.get("registros", 0))
            total_anual_real += real
            diferencia = real - pactado_mensual
            porcentaje = (real / pactado_mensual * 100.0) if pactado_mensual > 0 else (100.0 if real > 0 else 0.0)
            estado = _estado_mes_comparativo(pactado_mensual, real)
            meses[mk] = {
                "real": real,
                "pactado": pactado_mensual,
                "diferencia": diferencia,
                "porcentaje": round(porcentaje, 2),
                "estado": estado,
                "pacientes": pacientes,
                "registros": registros,
            }

            if real <= 0:
                continue

            nombre_mes = _MES_NUM_COMPARATIVO.get(mk, mk)
            pactado_fmt = f"{round(pactado_mensual):,}".replace(",", ".")
            real_fmt = f"{round(real):,}".replace(",", ".")
            diff_fmt = f"{round(abs(diferencia)):,}".replace(",", ".")
            pct_fmt = f"{porcentaje:.1f}"

            if estado == "CRITICA":
                alerta_id += 1
                alertas.append({
                    "id": alerta_id,
                    "severidad": "CRITICA",
                    "mes": mk,
                    "anio": anio,
                    "nombre_mes": nombre_mes,
                    "agrupador": agrupador_nt,
                    "agrupappal_bd": agrupappal_bd,
                    "clave": clave,
                    "pactado": pactado_mensual,
                    "real": real,
                    "diferencia": diferencia,
                    "porcentaje": round(porcentaje, 2),
                    "mensaje": (
                        f"El costo total pactado de {agrupador_nt} por mes es $ {pactado_fmt} "
                        f"y en {nombre_mes} según la base de datos fueron $ {real_fmt} "
                        f"(+$ {diff_fmt} · {pct_fmt}% de ejecución)."
                    ),
                })
            elif estado == "SIN_TECHO":
                alerta_id += 1
                alertas.append({
                    "id": alerta_id,
                    "severidad": "SIN_CONTRATO",
                    "mes": mk,
                    "anio": anio,
                    "nombre_mes": nombre_mes,
                    "agrupador": agrupador_nt,
                    "agrupappal_bd": agrupappal_bd,
                    "clave": clave,
                    "pactado": 0,
                    "real": real,
                    "diferencia": real,
                    "porcentaje": 100.0,
                    "mensaje": (
                        f"Se registró consumo de $ {real_fmt} en {nombre_mes} para {agrupador_nt}, "
                        f"pero este agrupador no tiene techo mensual asignado en la Nota Técnica."
                    ),
                })
            elif estado == "PREVENTIVA":
                alerta_id += 1
                alertas.append({
                    "id": alerta_id,
                    "severidad": "PREVENTIVA",
                    "mes": mk,
                    "anio": anio,
                    "nombre_mes": nombre_mes,
                    "agrupador": agrupador_nt,
                    "agrupappal_bd": agrupappal_bd,
                    "clave": clave,
                    "pactado": pactado_mensual,
                    "real": real,
                    "diferencia": diferencia,
                    "porcentaje": round(porcentaje, 2),
                    "mensaje": (
                        f"Alerta preventiva: {agrupador_nt} alcanzó el {pct_fmt}% de su techo mensual "
                        f"($ {real_fmt} de $ {pactado_fmt}) en {nombre_mes}."
                    ),
                })

        ejecutado_anual_total += total_anual_real
        comparativo_items.append({
            "clave": clave,
            "agrupador_nt": agrupador_nt,
            "agrupappal_bd": agrupappal_bd,
            "sin_techo_nt": sin_techo_nt,
            "costo_mensual_pactado": pactado_mensual,
            "cotizaciones_pendientes": cotizaciones,
            "total_anual_real": total_anual_real,
            "meses": meses,
        })

    comparativo_items.sort(key=lambda x: x["total_anual_real"], reverse=True)

    orden_sev = {"CRITICA": 0, "SIN_CONTRATO": 1, "PREVENTIVA": 2}
    alertas.sort(
        key=lambda a: (
            orden_sev.get(a["severidad"], 9),
            -(a.get("diferencia") or 0) if a["severidad"] == "CRITICA" else 0,
            a.get("mes") or "",
        )
    )

    techo_anual_total = techo_mensual_total * 12
    desviacion_anual = ejecutado_anual_total - techo_anual_total
    total_criticas = sum(1 for a in alertas if a["severidad"] == "CRITICA")
    total_preventivas = sum(1 for a in alertas if a["severidad"] == "PREVENTIVA")

    return {
        "anio": anio,
        "resumen_anual": {
            "techo_mensual_total": techo_mensual_total,
            "techo_anual_total": techo_anual_total,
            "ejecutado_anual_total": ejecutado_anual_total,
            "desviacion_anual": desviacion_anual,
            "total_alertas_criticas": total_criticas,
            "total_alertas_preventivas": total_preventivas,
        },
        "comparativo_items": comparativo_items,
        "alertas": alertas,
    }


def _cupos_division_mensual(techo_mensual: float, dias_mes: int) -> dict:
    t = float(techo_mensual or 0)
    d = max(int(dias_mes or 1), 1)
    return {
        "cupo_quincenal": round(t / 2, 2),
        "cupo_semanal": round(t / 4, 2),
        "cupo_diario": round(t / d, 2),
    }


def _meses_division_agrupador(item_meses: dict, techo_mensual: float, anio: int) -> dict:
    out: dict = {}
    techo = round(float(techo_mensual or 0), 2)
    for m in range(1, 13):
        mk = f"{m:02d}"
        cell = (item_meses or {}).get(mk, {})
        out[str(m)] = {
            "techo_mensual": techo,
            "ejecutado_real": round(float(cell.get("real", 0)), 2),
            "dias_mes": calendar.monthrange(anio, m)[1],
        }
    return out


def _meses_division_servicio(item_meses: dict, techo_mensual: float, anio: int) -> dict:
    out: dict = {}
    techo = round(float(techo_mensual or 0), 2)
    for m in range(1, 13):
        mk = f"{m:02d}"
        cell = (item_meses or {}).get(mk, {})
        out[str(m)] = {
            "techo_mensual": techo,
            "ejecutado_real": round(float(cell.get("ejecutado", 0)), 2),
            "dias_mes": calendar.monthrange(anio, m)[1],
        }
    return out


def construir_division_mensual_payload(
    comp_payload: dict,
    srv_payload: dict,
    anio: int,
    mes: int,
) -> dict:
    mes_int = max(1, min(12, int(mes)))
    dias_mes = calendar.monthrange(anio, mes_int)[1]
    mes_key = f"{mes_int:02d}"

    agrupadores: list[dict] = []
    for item in comp_payload.get("comparativo_items") or []:
        techo = float(item.get("costo_mensual_pactado") or 0)
        cupos = _cupos_division_mensual(techo, dias_mes)
        ej = float((item.get("meses") or {}).get(mes_key, {}).get("real", 0))
        agrupadores.append({
            "agrupador": item.get("agrupador_nt"),
            "techo_mensual": round(techo, 2),
            **cupos,
            "ejecutado_real": round(ej, 2),
            "meses": _meses_division_agrupador(item.get("meses"), techo, anio),
        })

    servicios: list[dict] = []
    for item in srv_payload.get("items") or []:
        techo = float(item.get("techo_mensual_nt") or 0)
        cupos = _cupos_division_mensual(techo, dias_mes)
        ej = float((item.get("meses") or {}).get(mes_key, {}).get("ejecutado", 0))
        servicios.append({
            "codigo_cups": item.get("codigo_cups"),
            "servicio_nt": item.get("descripcion_nt"),
            "servicio_tmpbi1": item.get("servicio_tmpbi1"),
            "agrupador": item.get("agrupador_nt"),
            "techo_mensual": round(techo, 2),
            **cupos,
            "ejecutado_real": round(ej, 2),
            "meses": _meses_division_servicio(item.get("meses"), techo, anio),
        })

    configurado = bool(comp_payload.get("configurado")) and bool(srv_payload.get("configurado"))
    return {
        "configurado": configurado,
        "contratante": comp_payload.get("contratante") or srv_payload.get("contratante"),
        "anio": anio,
        "mes": mes_int,
        "dias_mes": dias_mes,
        "semanas_mes": 4,
        "quincenas_mes": 2,
        "agrupadores": agrupadores,
        "servicios": servicios,
    }


def _pgp_load_comparativo_payload(
    cur,
    id_nota: int,
    anio: int,
    codempresa: str,
    eps_info: dict,
) -> dict:
    f_ini = f"{anio}-01-01"
    f_fin = f"{anio}-12-31"
    vacio = {
        "configurado": False,
        "contratante": eps_info.get("contratante"),
        "fecha_inicio": f_ini,
        "fecha_fin": f_fin,
        "comparativo_items": [],
        "alertas": [],
    }
    if not eps_info.get("configurado"):
        return vacio

    cache_key = _pgp_comparativo_cache_key(id_nota, f_ini, f_fin, codempresa)
    cached = _pgp_cache_get("comparativo", cache_key)
    if cached is not None:
        return cached

    nota = obtener_nota_completa(id_nota)
    where_sql, params = _where_sql_comparativo_pgp(f_ini, f_fin, codempresa)
    mapa = obtener_mapa_cie10(cur)
    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa, f_ini, f_fin):
        filas = store.query_comparativo_filas(f_ini, f_fin, codempresa)
    else:
        _configurar_cursor_pgp(cur)
        cur.execute(
            f"""
            SELECT /*+ PARALLEL(t, 4) */
                COALESCE(NULLIF(TRIM(t.agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL') AS agrupappal,
                TO_CHAR(t.fecha, 'YYYY-MM') AS periodo_mes,
                SUM(NVL(t.total, 0)) AS total_real,
                COUNT(DISTINCT t.identificacion) AS pacientes_unicos,
                COUNT(*) AS registros
            FROM tmpbi1 t
            WHERE {where_sql}
            GROUP BY
                COALESCE(NULLIF(TRIM(t.agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL'),
                TO_CHAR(t.fecha, 'YYYY-MM')
            ORDER BY 1, 2
            """,
            params,
        )
        filas = cur.fetchall()
    comparativo = construir_comparativo_pgp(nota, filas, anio)
    payload = {
        "configurado": True,
        "contratante": eps_info["contratante"],
        "fecha_inicio": f_ini,
        "fecha_fin": f_fin,
        **comparativo,
    }
    _pgp_cache_set("comparativo", cache_key, payload)
    return payload


def _pgp_load_comparativo_servicios_payload(
    cur,
    id_nota: int,
    anio: int,
    codempresa: str,
    eps_info: dict,
) -> dict:
    f_ini = f"{anio}-01-01"
    f_fin = f"{anio}-12-31"
    vacio = {
        "configurado": False,
        "contratante": eps_info.get("contratante"),
        "fecha_inicio": f_ini,
        "fecha_fin": f_fin,
        "items": [],
        "alertas": [],
    }
    if not eps_info.get("configurado") or eps_info.get("eps_key") != "SANITAS":
        return vacio

    cache_key = _pgp_comparativo_servicios_cache_key(id_nota, anio, codempresa)
    cached = _pgp_cache_get("comparativo_servicios_v2", cache_key)
    if cached is not None:
        return cached

    nota = obtener_nota_completa(id_nota)
    techos = _techos_cups_desde_nota(nota)
    where_sql, params = _where_sql_comparativo_pgp(f_ini, f_fin, codempresa)
    col_cant = _resolver_col_cant_tmpbi1(cur)
    col_pac = _resolver_col_paciente_tmpbi1(cur)
    cantidad_sql = f"SUM(NVL(t.{col_cant}, 1))" if col_cant else "COUNT(*)"
    mapa = obtener_mapa_cie10(cur)
    store = get_pgp_ram_store()
    if _pgp_ensure_ram(cur, mapa, f_ini, f_fin):
        filas = store.query_comparativo_servicios_filas(f_ini, f_fin, codempresa, col_cant)
    else:
        _configurar_cursor_pgp(cur)
        cur.execute(
            f"""
            SELECT /*+ PARALLEL(t, 4) */
                UPPER(TRIM(t.codserv)) AS codserv,
                MAX(UPPER(TRIM(t.servicio))) AS servicio,
                EXTRACT(MONTH FROM t.fecha) AS mes_num,
                {cantidad_sql} AS cantidad_real,
                COUNT(*) AS registros_real,
                COUNT(DISTINCT TRIM(t.{col_pac})) AS pacientes_unicos,
                SUM(NVL(t.total, 0)) AS ejecutado_real
            FROM tmpbi1 t
            WHERE {where_sql}
              AND TRIM(t.codserv) IS NOT NULL
            GROUP BY UPPER(TRIM(t.codserv)), EXTRACT(MONTH FROM t.fecha)
            ORDER BY 1, 3
            """,
            params,
        )
        filas = cur.fetchall()
    comparativo = construir_comparativo_servicios_pgp(techos, filas, anio)
    payload = {
        "configurado": True,
        "contratante": eps_info["contratante"],
        "fecha_inicio": f_ini,
        "fecha_fin": f_fin,
        **comparativo,
    }
    _pgp_cache_set("comparativo_servicios_v2", cache_key, payload)
    return payload


@app.get("/api/notas-tecnicas/{id_nota}/pgp-comparativo")
def obtener_comparativo_pgp_por_nota(
    id_nota: int,
    anio: int = Query(2026),
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    codempresa: str = Query("ALL"),
    user=Depends(get_current_user),
):
    f_ini = fecha_inicio or f"{anio}-01-01"
    f_fin = fecha_fin or f"{anio}-12-31"

    conn = get_connection()
    cur = conn.cursor()
    try:
        eps_info = obtener_config_eps_nota(cur, id_nota)
        if not eps_info["configurado"]:
            return {
                "configurado": False,
                "contratante": eps_info["contratante"],
                "fecha_inicio": f_ini,
                "fecha_fin": f_fin,
                "resumen_anual": {
                    "techo_mensual_total": 0,
                    "techo_anual_total": 0,
                    "ejecutado_anual_total": 0,
                    "desviacion_anual": 0,
                    "total_alertas_criticas": 0,
                    "total_alertas_preventivas": 0,
                },
                "comparativo_items": [],
                "alertas": [],
            }

        cache_key = _pgp_comparativo_cache_key(id_nota, f_ini, f_fin, codempresa)
        cached = _pgp_cache_get("comparativo", cache_key)
        if cached is not None:
            return cached

        nota = obtener_nota_completa(id_nota)
        where_sql, params = _where_sql_comparativo_pgp(f_ini, f_fin, codempresa)
        mapa = obtener_mapa_cie10(cur)
        store = get_pgp_ram_store()
        if _pgp_ensure_ram(cur, mapa, f_ini, f_fin):
            filas = store.query_comparativo_filas(f_ini, f_fin, codempresa)
        else:
            _configurar_cursor_pgp(cur)
            cur.execute(
                f"""
                SELECT /*+ PARALLEL(t, 4) */
                    COALESCE(NULLIF(TRIM(t.agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL') AS agrupappal,
                    TO_CHAR(t.fecha, 'YYYY-MM') AS periodo_mes,
                    SUM(NVL(t.total, 0)) AS total_real,
                    COUNT(DISTINCT t.identificacion) AS pacientes_unicos,
                    COUNT(*) AS registros
                FROM tmpbi1 t
                WHERE {where_sql}
                GROUP BY
                    COALESCE(NULLIF(TRIM(t.agrupappal), ''), 'SIN AGRUPADOR PRINCIPAL'),
                    TO_CHAR(t.fecha, 'YYYY-MM')
                ORDER BY 1, 2
                """,
                params,
            )
            filas = cur.fetchall()
        comparativo = construir_comparativo_pgp(nota, filas, anio)
        payload = {
            "configurado": True,
            "contratante": eps_info["contratante"],
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            **comparativo,
        }
        _pgp_cache_set("comparativo", cache_key, payload)
        return payload
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Error generando comparativo PGP: {str(e)}")
    finally:
        cur.close()
        conn.close()


@app.get("/api/notas-tecnicas/{id_nota}/pgp-comparativo-servicios")
def obtener_comparativo_servicios_pgp_por_nota(
    id_nota: int,
    anio: int = Query(2026),
    codempresa: str = Query("ALL"),
    user=Depends(get_current_user),
):
    f_ini = f"{anio}-01-01"
    f_fin = f"{anio}-12-31"

    conn = get_connection()
    cur = conn.cursor()
    try:
        eps_info = obtener_config_eps_nota(cur, id_nota)
        vacio_base = {
            "configurado": False,
            "contratante": eps_info.get("contratante"),
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            "anio": anio,
            "agrupadores_nt": [],
            "resumen_anual": {
                "techo_mensual_total": 0,
                "techo_anual_total": 0,
                "ejecutado_anual_total": 0,
                "desviacion_anual": 0,
                "total_alertas_criticas": 0,
                "total_alertas_preventivas": 0,
            },
            "totales_mes": {},
            "items": [],
            "alertas": [],
        }
        if not eps_info["configurado"] or eps_info["eps_key"] != "SANITAS":
            return vacio_base

        cache_key = _pgp_comparativo_servicios_cache_key(id_nota, anio, codempresa)
        cached = _pgp_cache_get("comparativo_servicios_v2", cache_key)
        if cached is not None:
            return cached

        nota = obtener_nota_completa(id_nota)
        techos = _techos_cups_desde_nota(nota)
        where_sql, params = _where_sql_comparativo_pgp(f_ini, f_fin, codempresa)
        col_cant = _resolver_col_cant_tmpbi1(cur)
        col_pac = _resolver_col_paciente_tmpbi1(cur)
        cantidad_sql = f"SUM(NVL(t.{col_cant}, 1))" if col_cant else "COUNT(*)"

        mapa = obtener_mapa_cie10(cur)
        store = get_pgp_ram_store()
        if _pgp_ensure_ram(cur, mapa, f_ini, f_fin):
            filas = store.query_comparativo_servicios_filas(f_ini, f_fin, codempresa, col_cant)
        else:
            _configurar_cursor_pgp(cur)
            cur.execute(
                f"""
                SELECT /*+ PARALLEL(t, 4) */
                    UPPER(TRIM(t.codserv)) AS codserv,
                    MAX(UPPER(TRIM(t.servicio))) AS servicio,
                    EXTRACT(MONTH FROM t.fecha) AS mes_num,
                    {cantidad_sql} AS cantidad_real,
                    COUNT(*) AS registros_real,
                    COUNT(DISTINCT TRIM(t.{col_pac})) AS pacientes_unicos,
                    SUM(NVL(t.total, 0)) AS ejecutado_real
                FROM tmpbi1 t
                WHERE {where_sql}
                  AND TRIM(t.codserv) IS NOT NULL
                GROUP BY UPPER(TRIM(t.codserv)), EXTRACT(MONTH FROM t.fecha)
                ORDER BY 1, 3
                """,
                params,
            )
            filas = cur.fetchall()
        comparativo = construir_comparativo_servicios_pgp(techos, filas, anio)
        payload = {
            "configurado": True,
            "contratante": eps_info["contratante"],
            "fecha_inicio": f_ini,
            "fecha_fin": f_fin,
            **comparativo,
        }
        _pgp_cache_set("comparativo_servicios_v2", cache_key, payload)
        return payload
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(
            status_code=500,
            detail=f"Error generando comparativo por servicios PGP: {str(e)}",
        )
    finally:
        cur.close()
        conn.close()


@app.get("/api/notas-tecnicas/{id_nota}/division-mensual")
def obtener_division_mensual_pgp(
    id_nota: int,
    anio: int = Query(2026),
    mes: int = Query(1, ge=1, le=12),
    empresa: str = Query("TODAS"),
    user=Depends(get_current_user),
):
    emp_norm = (empresa or "TODAS").strip().upper()
    codempresa = "ALL" if emp_norm in ("TODAS", "ALL", "") else empresa.strip()

    conn = get_connection()
    cur = conn.cursor()
    try:
        eps_info = obtener_config_eps_nota(cur, id_nota)
        mes_int = max(1, min(12, int(mes)))
        vacio = {
            "configurado": False,
            "contratante": eps_info.get("contratante"),
            "anio": anio,
            "mes": mes_int,
            "dias_mes": calendar.monthrange(anio, mes_int)[1],
            "semanas_mes": 4,
            "quincenas_mes": 2,
            "agrupadores": [],
            "servicios": [],
        }
        if not eps_info.get("configurado") or eps_info.get("eps_key") != "SANITAS":
            return vacio

        comp = _pgp_load_comparativo_payload(cur, id_nota, anio, codempresa, eps_info)
        srv = _pgp_load_comparativo_servicios_payload(cur, id_nota, anio, codempresa, eps_info)
        return construir_division_mensual_payload(comp, srv, anio, mes_int)
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(
            status_code=500,
            detail=f"Error generando división mensual PGP: {str(e)}",
        )
    finally:
        cur.close()
        conn.close()


@app.get("/api/notas-tecnicas/{id_nota}/exportar")
def exportar_excel(id_nota: int, user=Depends(get_current_user)):
    nota = obtener_nota_completa(id_nota)
    xlsx_bytes = generar_excel_nota_tecnica(nota)
    filename = f"NT_{nota['consecutivo'] or id_nota}_EXPORT.xlsx"
    return StreamingResponse(
        io.BytesIO(xlsx_bytes),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )