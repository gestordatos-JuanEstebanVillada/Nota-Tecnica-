import os
import hashlib
import traceback

import jwt
from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, HTTPException, Depends
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from pydantic import BaseModel
from passlib.context import CryptContext
from database import get_connection

SECRET_KEY = os.getenv("JWT_SECRET", "liga_cancer_nota_tecnica_2026_secret")
ALGORITHM = "HS256"
pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")
security = HTTPBearer()

router = APIRouter(prefix="/api/auth", tags=["Autenticación"])


class LoginRequest(BaseModel):
    usuario: str
    password: str


def normalizar_portal_rol(portal_rol) -> str:
    rol_normalizado = (str(portal_rol or "lector")).strip().lower()
    if rol_normalizado not in ("admin", "lector"):
        rol_normalizado = "lector"
    return rol_normalizado


MSG_NO_AUTORIZADO_PORTAL = "Usuario no autorizado para ingresar al portal Nota Técnica PGP."
MSG_USUARIO_OTRA_APLICACION = (
    "Este usuario pertenece a otra aplicación de la intranet y no puede modificarse desde este portal."
)


def es_usuario_raiz_admin(user_id, username) -> bool:
    try:
        uid = int(user_id)
    except (TypeError, ValueError):
        uid = -1
    usr = str(username or "").strip().lower()
    return uid == 0 or usr == "admin"


def portal_rol_efectivo(user_id, username, portal_rol):
    """Rol del portal solo para admin raíz o PORTAL_ROL explícito; None si es usuario externo."""
    if es_usuario_raiz_admin(user_id, username):
        return "admin"
    if portal_rol is None or not str(portal_rol).strip():
        return None
    pr = str(portal_rol).strip().lower()
    if pr in ("admin", "lector"):
        return pr
    return None


def usuario_autorizado_portal_pgp(user_id, username, portal_rol) -> bool:
    return portal_rol_efectivo(user_id, username, portal_rol) is not None


def preparar_contrasena_para_guardar(plain_password: str) -> str:
    """Almacena contraseña compatible con verificar_password (SHA-1 estándar intranet)."""
    return hashlib.sha1(plain_password.encode("utf-8")).hexdigest().lower()


def verificar_password(plain_password: str, stored_password: str) -> bool:
    if stored_password is None:
        return False
    stored_str = str(stored_password).strip()

    # SHA-1 (40 caracteres hexadecimales - estándar de INTRANET_USUARIOS)
    if len(stored_str) == 40:
        if hashlib.sha1(plain_password.encode("utf-8")).hexdigest().lower() == stored_str.lower():
            return True

    # Bcrypt
    if stored_str.startswith(("$2b$", "$2a$", "$2y$")):
        return pwd_context.verify(plain_password, stored_str)

    # SHA-256
    if len(stored_str) == 64:
        if hashlib.sha256(plain_password.encode("utf-8")).hexdigest().lower() == stored_str.lower():
            return True

    # Texto plano legado
    return plain_password == stored_str


def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(security)):
    try:
        return jwt.decode(credentials.credentials, SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Sesión inválida o expirada")


def require_admin(current=Depends(get_current_user)):
    portal_rol = current.get("portal_rol")
    if portal_rol is None:
        # Tokens legados: ADMINISTRADOR / admin en campo rol
        rol_legacy = str(current.get("rol") or "").strip().lower()
        portal_rol = "admin" if rol_legacy in ("admin", "administrador") else "lector"
    if normalizar_portal_rol(portal_rol) != "admin":
        raise HTTPException(status_code=403, detail="Acceso denegado: se requiere rol Administrador.")
    return current


def _usuario_respuesta_desde_db(row) -> dict:
    user_id, username, nombres, portal_rol = row
    rol_norm = portal_rol_efectivo(user_id, username, portal_rol) or "lector"
    nombre_mostrar = str(nombres or username).strip()
    usuario_limpio = str(username).strip()
    badge = "ADMIN" if rol_norm == "admin" else "LECTOR"
    return {
        "id": int(user_id),
        "usuario": usuario_limpio,
        "nombres": nombre_mostrar,
        "nombre": nombre_mostrar,
        "portal_rol": rol_norm,
        "rol": badge,
    }


@router.post("/login")
def login(data: LoginRequest):
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT ID, USUARIO, CONTRASENA, NOMBRES, ID_CLASE, ESTADO, ID_AREA, PORTAL_ROL
            FROM INTRANET_USUARIOS
            WHERE UPPER(TRIM(USUARIO)) = UPPER(TRIM(:usr))
            """,
            {"usr": data.usuario},
        )
        row = cur.fetchone()

        if row is None:
            raise HTTPException(status_code=401, detail="Usuario no encontrado en INTRANET_USUARIOS")

        user_id, username, stored_pwd, nombres, id_clase, estado, id_area, portal_rol = row

        if estado is None or str(estado).strip() != "1":
            raise HTTPException(status_code=403, detail="Usuario inactivo")

        if not usuario_autorizado_portal_pgp(user_id, username, portal_rol):
            raise HTTPException(status_code=403, detail=MSG_NO_AUTORIZADO_PORTAL)

        if not verificar_password(data.password, stored_pwd):
            raise HTTPException(status_code=401, detail="Contraseña incorrecta")

        rol_normalizado = portal_rol_efectivo(user_id, username, portal_rol)

        cur.execute(
            "UPDATE INTRANET_USUARIOS SET FEC_ULTIMOLOG = SYSTIMESTAMP WHERE ID = :id",
            {"id": user_id},
        )
        conn.commit()

        nombre_mostrar = str(nombres or username).strip()
        usuario_limpio = str(username).strip()
        badge = "ADMIN" if rol_normalizado == "admin" else "LECTOR"

        payload = {
            "sub": str(user_id),
            "id": int(user_id),
            "usuario": usuario_limpio,
            "nombre": nombre_mostrar,
            "nombres": nombre_mostrar,
            "id_clase": int(id_clase) if id_clase is not None else None,
            "id_area": int(id_area) if id_area is not None else None,
            "portal_rol": rol_normalizado,
            "rol": badge,
            "exp": datetime.now(timezone.utc) + timedelta(hours=12),
        }
        token = jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)

        return {
            "access_token": token,
            "token_type": "bearer",
            "user": {
                "id": int(user_id),
                "usuario": usuario_limpio,
                "nombres": nombre_mostrar,
                "nombre": nombre_mostrar,
                "portal_rol": rol_normalizado,
                "rol": badge,
            },
        }
    except HTTPException:
        raise
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e)) from e
    finally:
        if cur is not None:
            cur.close()
        if conn is not None:
            conn.close()


@router.get("/me")
def auth_me(current=Depends(get_current_user)):
    user_id = int(current.get("id") or current.get("sub") or 0)
    conn = None
    cur = None
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute(
            """
            SELECT ID, USUARIO, NOMBRES, PORTAL_ROL, ESTADO
            FROM INTRANET_USUARIOS
            WHERE ID = :id
            """,
            {"id": user_id},
        )
        row = cur.fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Usuario no encontrado")
        uid, username, nombres, portal_rol, estado = row
        if estado is None or str(estado).strip() != "1":
            raise HTTPException(status_code=403, detail="Usuario inactivo")
        if not usuario_autorizado_portal_pgp(uid, username, portal_rol):
            raise HTTPException(status_code=403, detail=MSG_NO_AUTORIZADO_PORTAL)
        return _usuario_respuesta_desde_db((uid, username, nombres, portal_rol))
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