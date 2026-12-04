import traceback
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel

from database import get_connection
from auth import (
    get_current_user,
    require_admin,
    preparar_contrasena_para_guardar,
    normalizar_portal_rol,
    es_usuario_raiz_admin,
    portal_rol_efectivo,
    usuario_autorizado_portal_pgp,
    MSG_USUARIO_OTRA_APLICACION,
)

router = APIRouter(prefix="/api/usuarios", tags=["Usuarios"])


class UsuarioCreatePayload(BaseModel):
    usuario: str
    nombres: str
    portal_rol: str = "lector"
    contrasena: Optional[str] = None
    tipo_id: Optional[str] = "CC"
    num_id: Optional[str] = None
    intranet_user_id: Optional[int] = None
    id_area: int = 1
    id_clase: int = 1
    estado: str = "1"


SQL_COLUMNAS_USUARIO_PORTAL = """
  ID, USUARIO, NOMBRES, ID_CLASE, ESTADO,
  TO_CHAR(FEC_ULTIMOLOG, 'YYYY-MM-DD HH24:MI') AS FEC_ULTIMOLOG,
  ID_AREA, TIPO_ID, NUM_ID,
  TO_CHAR(FEC_REG, 'YYYY-MM-DD HH24:MI') AS FEC_REG,
  ID_USUREG,
  CASE
    WHEN ID = 0 OR LOWER(TRIM(USUARIO)) = 'admin' THEN 'admin'
    ELSE LOWER(TRIM(PORTAL_ROL))
  END AS PORTAL_ROL
"""

SQL_WHERE_SOLO_PORTAL = """
WHERE (
  ID = 0
  OR LOWER(TRIM(USUARIO)) = 'admin'
  OR LOWER(TRIM(PORTAL_ROL)) IN ('admin', 'lector')
)
"""


def _asegurar_usuario_gestionable_en_portal(user_id, username, portal_rol):
    if not usuario_autorizado_portal_pgp(user_id, username, portal_rol):
        raise HTTPException(status_code=403, detail=MSG_USUARIO_OTRA_APLICACION)


class UsuarioUpdatePayload(BaseModel):
    usuario: Optional[str] = None
    contrasena: Optional[str] = None
    nombres: Optional[str] = None
    portal_rol: Optional[str] = None
    tipo_id: Optional[str] = None
    num_id: Optional[str] = None
    id_area: Optional[int] = None
    id_clase: Optional[int] = None
    estado: Optional[str] = None


def _row_to_dict(row) -> dict:
    return {
        "id": int(row[0]),
        "usuario": row[1],
        "nombres": row[2],
        "id_clase": int(row[3]) if row[3] is not None else None,
        "estado": str(row[4]).strip() if row[4] is not None else "1",
        "fec_ultimolog": row[5],
        "id_area": int(row[6]) if row[6] is not None else None,
        "tipo_id": row[7],
        "num_id": row[8],
        "fec_reg": row[9],
        "id_usureg": int(row[10]) if row[10] is not None else None,
        "portal_rol": (str(row[11]).strip().lower() if row[11] else "lector"),
    }


def _contar_admins_activos(cur, excluir_id: Optional[int] = None) -> int:
    sql = """
        SELECT COUNT(*) FROM INTRANET_USUARIOS
        WHERE TRIM(ESTADO) = '1'
          AND (
            ID = 0
            OR LOWER(TRIM(USUARIO)) = 'admin'
            OR LOWER(TRIM(PORTAL_ROL)) = 'admin'
          )
    """
    params = {}
    if excluir_id is not None:
        sql += " AND ID != :excluir_id"
        params["excluir_id"] = excluir_id
    cur.execute(sql, params or None)
    row = cur.fetchone()
    return int(row[0]) if row else 0


@router.get("")
def listar_usuarios(_admin=Depends(require_admin)):
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            f"""
            SELECT {SQL_COLUMNAS_USUARIO_PORTAL}
            FROM INTRANET_USUARIOS
            {SQL_WHERE_SOLO_PORTAL}
            ORDER BY ID ASC
            """
        )
        rows = cur.fetchall()
        return [_row_to_dict(r) for r in rows]
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e)) from e
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()


def _usuario_disponible_para_portal(portal_rol) -> bool:
    if portal_rol is None or not str(portal_rol).strip():
        return True
    return str(portal_rol).strip().lower() not in ("admin", "lector")


@router.get("/intranet-disponibles")
def intranet_disponibles(
    q: str = Query("", max_length=100),
    _admin=Depends(require_admin),
):
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        term = (q or "").strip()
        cur.execute(
            """
            SELECT * FROM (
              SELECT
                ID,
                TRIM(USUARIO) AS USUARIO,
                TRIM(NOMBRES) AS NOMBRES,
                NVL(TRIM(ESTADO), '1') AS ESTADO,
                ID_AREA,
                ID_CLASE
              FROM INTRANET_USUARIOS
              WHERE ID <> 0
                AND LOWER(TRIM(USUARIO)) <> 'admin'
                AND (PORTAL_ROL IS NULL OR LOWER(TRIM(PORTAL_ROL)) NOT IN ('admin', 'lector'))
                AND (
                  :q = ''
                  OR UPPER(TRIM(USUARIO)) LIKE '%' || UPPER(TRIM(:q)) || '%'
                  OR UPPER(TRIM(NOMBRES)) LIKE '%' || UPPER(TRIM(:q)) || '%'
                )
              ORDER BY NOMBRES ASC, USUARIO ASC
            )
            WHERE ROWNUM <= 30
            """,
            {"q": term},
        )
        items = [
            {
                "id": int(r[0]),
                "usuario": r[1],
                "nombres": r[2],
                "estado": str(r[3]).strip(),
                "id_area": int(r[4]) if r[4] is not None else None,
                "id_clase": int(r[5]) if r[5] is not None else None,
            }
            for r in cur.fetchall()
        ]
        return {"items": items}
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e)) from e
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()


@router.post("")
def crear_usuario(payload: UsuarioCreatePayload, current=Depends(require_admin)):
    usuario = (payload.usuario or "").strip()
    contrasena = (payload.contrasena or "").strip() if payload.contrasena else ""
    nombres = (payload.nombres or "").strip()
    if not usuario or not nombres:
        raise HTTPException(status_code=400, detail="usuario y nombres son obligatorios")

    portal_rol = normalizar_portal_rol(payload.portal_rol)
    if portal_rol not in ("admin", "lector"):
        raise HTTPException(status_code=400, detail="portal_rol debe ser admin o lector")

    estado = str(payload.estado or "1").strip()
    if estado not in ("0", "1"):
        raise HTTPException(status_code=400, detail="estado debe ser 0 o 1")

    if len(nombres) > 50:
        raise HTTPException(status_code=400, detail="NOMBRES no puede exceder 50 caracteres")
    if len(usuario) > 50:
        raise HTTPException(status_code=400, detail="USUARIO no puede exceder 50 caracteres")

    id_usureg = int(current.get("id") or current.get("sub") or 0)

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        if payload.intranet_user_id is not None:
            iid = int(payload.intranet_user_id)
            cur.execute(
                """
                SELECT ID, TRIM(USUARIO), PORTAL_ROL
                FROM INTRANET_USUARIOS
                WHERE ID = :id
                """,
                {"id": iid},
            )
            fila = cur.fetchone()
            if not fila:
                raise HTTPException(status_code=404, detail="Usuario de intranet no encontrado")
            if es_usuario_raiz_admin(fila[0], fila[1]):
                raise HTTPException(status_code=400, detail="No se puede habilitar al administrador raíz de esta forma.")
            if not _usuario_disponible_para_portal(fila[2]):
                raise HTTPException(
                    status_code=400,
                    detail="Este usuario ya tiene acceso al portal Nota Técnica PGP.",
                )
            if str(fila[1]).strip().lower() != usuario.lower():
                raise HTTPException(
                    status_code=400,
                    detail="El usuario no coincide con el registro de intranet vinculado.",
                )

            params = {
                "intranet_user_id": iid,
                "nombres": nombres,
                "portal_rol": portal_rol.strip().lower(),
                "estado": estado,
                "id_usureg": id_usureg,
            }
            if contrasena:
                params["contrasena"] = preparar_contrasena_para_guardar(contrasena)
                cur.execute(
                    """
                    UPDATE INTRANET_USUARIOS
                    SET NOMBRES = :nombres,
                        CONTRASENA = :contrasena,
                        PORTAL_ROL = :portal_rol,
                        ESTADO = :estado,
                        ID_USUREG = :id_usureg
                    WHERE ID = :intranet_user_id
                    """,
                    params,
                )
            else:
                cur.execute(
                    """
                    UPDATE INTRANET_USUARIOS
                    SET NOMBRES = :nombres,
                        PORTAL_ROL = :portal_rol,
                        ESTADO = :estado,
                        ID_USUREG = :id_usureg
                    WHERE ID = :intranet_user_id
                    """,
                    params,
                )
            conn.commit()
            target_id = iid
        else:
            if not contrasena:
                raise HTTPException(status_code=400, detail="contrasena es obligatoria al crear un usuario nuevo")

            tipo_id = (payload.tipo_id or "CC").strip().upper()
            if tipo_id not in ("CC", "CE", "TI", "PA"):
                raise HTTPException(status_code=400, detail="tipo_id inválido")

            cur.execute(
                """
                SELECT COUNT(*) FROM INTRANET_USUARIOS
                WHERE LOWER(TRIM(USUARIO)) = LOWER(TRIM(:usuario))
                """,
                {"usuario": usuario},
            )
            if int(cur.fetchone()[0]) > 0:
                raise HTTPException(status_code=400, detail="El nombre de usuario ya existe")

            cur.execute("SELECT NVL(MAX(ID), 0) + 1 FROM INTRANET_USUARIOS")
            nuevo_id = int(cur.fetchone()[0])

            pwd_guardada = preparar_contrasena_para_guardar(contrasena)

            cur.execute(
                """
                INSERT INTO INTRANET_USUARIOS (
                  ID, USUARIO, CONTRASENA, NOMBRES, ID_CLASE, ESTADO,
                  ID_AREA, TIPO_ID, NUM_ID, FEC_REG, ID_USUREG, PORTAL_ROL
                ) VALUES (
                  :id, :usuario, :contrasena, :nombres, :id_clase, :estado,
                  :id_area, :tipo_id, :num_id, SYSTIMESTAMP, :id_usureg, :portal_rol
                )
                """,
                {
                    "id": nuevo_id,
                    "usuario": usuario,
                    "contrasena": pwd_guardada,
                    "nombres": nombres,
                    "id_clase": int(payload.id_clase or 1),
                    "estado": estado,
                    "id_area": int(payload.id_area or 1),
                    "tipo_id": tipo_id,
                    "num_id": None,
                    "id_usureg": id_usureg,
                    "portal_rol": portal_rol.strip().lower(),
                },
            )
            conn.commit()
            target_id = nuevo_id

        cur.execute(
            f"""
            SELECT {SQL_COLUMNAS_USUARIO_PORTAL}
            FROM INTRANET_USUARIOS
            WHERE ID = :id
            """,
            {"id": target_id},
        )
        row = cur.fetchone()
        return _row_to_dict(row)
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        if conn:
            conn.rollback()
        raise HTTPException(status_code=500, detail=str(e)) from e
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()


@router.put("/{user_id}")
def actualizar_usuario(user_id: int, payload: UsuarioUpdatePayload, current=Depends(require_admin)):
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        cur.execute(
            "SELECT ID, USUARIO, PORTAL_ROL, ESTADO FROM INTRANET_USUARIOS WHERE ID = :id",
            {"id": user_id},
        )
        existente = cur.fetchone()
        if not existente:
            raise HTTPException(status_code=404, detail="Usuario no encontrado")

        uid_existente, usuario_existente, portal_rol_db, estado_db = existente
        _asegurar_usuario_gestionable_en_portal(uid_existente, usuario_existente, portal_rol_db)

        if es_usuario_raiz_admin(uid_existente, usuario_existente):
            if payload.portal_rol is not None and normalizar_portal_rol(payload.portal_rol) != "admin":
                raise HTTPException(
                    status_code=400,
                    detail="El administrador principal no puede dejar de ser administrador.",
                )

        current_id = int(current.get("id") or current.get("sub") or 0)
        rol_actual = portal_rol_efectivo(uid_existente, usuario_existente, portal_rol_db) or "lector"
        estado_actual = str(estado_db).strip() if estado_db is not None else "1"

        nuevo_rol = normalizar_portal_rol(payload.portal_rol) if payload.portal_rol is not None else rol_actual
        nuevo_estado = str(payload.estado).strip() if payload.estado is not None else estado_actual

        if payload.portal_rol is not None and nuevo_rol not in ("admin", "lector"):
            raise HTTPException(status_code=400, detail="portal_rol debe ser admin o lector")
        if payload.estado is not None and nuevo_estado not in ("0", "1"):
            raise HTTPException(status_code=400, detail="estado debe ser 0 o 1")

        if user_id == current_id:
            if nuevo_rol == "lector" and rol_actual == "admin":
                if _contar_admins_activos(cur) <= 1:
                    raise HTTPException(
                        status_code=400,
                        detail="No puede cambiar su propio rol: es el único administrador activo.",
                    )
            if nuevo_estado == "0" and rol_actual == "admin":
                if _contar_admins_activos(cur) <= 1:
                    raise HTTPException(
                        status_code=400,
                        detail="No puede desactivarse: es el único administrador activo.",
                    )

        if payload.usuario is not None:
            usuario = payload.usuario.strip()
            if not usuario:
                raise HTTPException(status_code=400, detail="usuario no puede estar vacío")
            if len(usuario) > 50:
                raise HTTPException(status_code=400, detail="USUARIO no puede exceder 50 caracteres")
            cur.execute(
                """
                SELECT COUNT(*) FROM INTRANET_USUARIOS
                WHERE LOWER(TRIM(USUARIO)) = LOWER(TRIM(:usuario)) AND ID != :id
                """,
                {"usuario": usuario, "id": user_id},
            )
            if int(cur.fetchone()[0]) > 0:
                raise HTTPException(status_code=400, detail="El nombre de usuario ya existe")

        if payload.nombres is not None:
            nombres = payload.nombres.strip()
            if not nombres:
                raise HTTPException(status_code=400, detail="nombres no puede estar vacío")
            if len(nombres) > 50:
                raise HTTPException(status_code=400, detail="NOMBRES no puede exceder 50 caracteres")

        if payload.tipo_id is not None:
            tipo_id = payload.tipo_id.strip().upper()
            if tipo_id not in ("CC", "CE", "TI", "PA"):
                raise HTTPException(status_code=400, detail="tipo_id inválido")

        sets = []
        params = {"id": user_id}

        if payload.usuario is not None:
            sets.append("USUARIO = :usuario")
            params["usuario"] = payload.usuario.strip()
        if payload.nombres is not None:
            sets.append("NOMBRES = :nombres")
            params["nombres"] = payload.nombres.strip()
        if payload.portal_rol is not None:
            sets.append("PORTAL_ROL = :portal_rol")
            params["portal_rol"] = nuevo_rol.strip().lower()
        if payload.tipo_id is not None:
            sets.append("TIPO_ID = :tipo_id")
            params["tipo_id"] = payload.tipo_id.strip().upper()
        if payload.num_id is not None:
            sets.append("NUM_ID = :num_id")
            params["num_id"] = payload.num_id.strip() or None
        if payload.id_area is not None:
            sets.append("ID_AREA = :id_area")
            params["id_area"] = int(payload.id_area)
        if payload.id_clase is not None:
            sets.append("ID_CLASE = :id_clase")
            params["id_clase"] = int(payload.id_clase)
        if payload.estado is not None:
            sets.append("ESTADO = :estado")
            params["estado"] = nuevo_estado
        if payload.contrasena is not None and str(payload.contrasena).strip():
            sets.append("CONTRASENA = :contrasena")
            params["contrasena"] = preparar_contrasena_para_guardar(str(payload.contrasena).strip())

        if not sets:
            raise HTTPException(status_code=400, detail="No hay campos para actualizar")

        sql = f"UPDATE INTRANET_USUARIOS SET {', '.join(sets)} WHERE ID = :id"
        cur.execute(sql, params)
        conn.commit()

        cur.execute(
            f"""
            SELECT {SQL_COLUMNAS_USUARIO_PORTAL}
            FROM INTRANET_USUARIOS
            WHERE ID = :id
            """,
            {"id": user_id},
        )
        return _row_to_dict(cur.fetchone())
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        if conn:
            conn.rollback()
        raise HTTPException(status_code=500, detail=str(e)) from e
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()


@router.delete("/{user_id}")
def eliminar_usuario(user_id: int, current=Depends(require_admin)):
    current_id = int(current.get("id") or current.get("sub") or 0)
    if user_id == current_id:
        raise HTTPException(status_code=400, detail="No puede eliminar su propio usuario.")

    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()

        cur.execute(
            "SELECT ID, USUARIO, PORTAL_ROL, ESTADO FROM INTRANET_USUARIOS WHERE ID = :id",
            {"id": user_id},
        )
        row = cur.fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Usuario no encontrado")

        uid, username, portal_rol_db, estado_db = row
        _asegurar_usuario_gestionable_en_portal(uid, username, portal_rol_db)

        if es_usuario_raiz_admin(uid, username):
            raise HTTPException(status_code=400, detail="El administrador principal no se puede eliminar.")

        rol = portal_rol_efectivo(uid, username, portal_rol_db) or "lector"
        estado = str(estado_db).strip() if estado_db is not None else "1"
        if rol == "admin" and estado == "1" and _contar_admins_activos(cur) <= 1:
            raise HTTPException(
                status_code=400,
                detail="No puede eliminar al único administrador activo del sistema.",
            )

        cur.execute("DELETE FROM INTRANET_USUARIOS WHERE ID = :id", {"id": user_id})
        conn.commit()
        return {"ok": True, "id": user_id}
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        if conn:
            conn.rollback()
        raise HTTPException(status_code=500, detail=str(e)) from e
    finally:
        if cur:
            cur.close()
        if conn:
            conn.close()