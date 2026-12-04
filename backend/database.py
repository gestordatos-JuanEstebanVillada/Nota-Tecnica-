import os
import threading
import traceback
from typing import Optional

import oracledb
from dotenv import load_dotenv

load_dotenv()

_pool = None
_pool_lock = threading.Lock()


def _env_first(*keys: str, default: Optional[str] = None) -> Optional[str]:
    """Usa la primera variable de entorno con valor no vacío."""
    for key in keys:
        raw = os.getenv(key)
        if raw is not None and str(raw).strip():
            return str(raw).strip()
    return default


SCSE_DB_USER = _env_first("DB_USER", "SCSE_DB_USER", default="onco") or "onco"
SCSE_DB_PASSWD = _env_first("DB_PASSWORD", "SCSE_DB_PASSWD")
SCSE_DB_IP = _env_first("DB_HOST", "SCSE_DB_IP", default="160.2.1.79") or "160.2.1.79"
SCSE_DB_PORT = _env_first("DB_PORT", "SCSE_DB_PORT", default="1521") or "1521"
SCSE_DB_DATABASE = _env_first("DB_SERVICE", "SCSE_DB_DATABASE", default="Ligapru") or "Ligapru"


def oracle_config_status() -> dict:
    return {
        "host": SCSE_DB_IP,
        "port": SCSE_DB_PORT,
        "service": SCSE_DB_DATABASE,
        "user": SCSE_DB_USER,
        "password_configured": bool(SCSE_DB_PASSWD),
    }


def _dsn() -> str:
    return f"{SCSE_DB_IP}:{SCSE_DB_PORT}/{SCSE_DB_DATABASE}"


def init_oracle_pool() -> None:
    global _pool
    if _pool is not None:
        return
    if not SCSE_DB_PASSWD:
        raise RuntimeError(
            "Contraseña Oracle no configurada. Defina DB_PASSWORD (o SCSE_DB_PASSWD) "
            "en el archivo .env de la raíz del proyecto antes de docker compose up."
        )
    with _pool_lock:
        if _pool is not None:
            return
        try:
            _pool = oracledb.create_pool(
                user=SCSE_DB_USER,
                password=SCSE_DB_PASSWD,
                dsn=_dsn(),
                min=2,
                max=10,
                increment=1,
            )
        except oracledb.Error as exc:
            traceback.print_exc()
            raise RuntimeError(
                f"No se pudo crear el pool Oracle ({SCSE_DB_USER}@{_dsn()}): {exc}"
            ) from exc


def get_connection():
    init_oracle_pool()
    try:
        return _pool.acquire()
    except oracledb.Error as exc:
        traceback.print_exc()
        raise RuntimeError(
            f"No se pudo obtener conexión del pool Oracle ({SCSE_DB_USER}@{_dsn()}): {exc}"
        ) from exc


def asegurar_columna_observacion():
    conn = get_connection()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            SELECT COUNT(*)
            FROM USER_TAB_COLUMNS
            WHERE TABLE_NAME = 'NT_DETALLE_CUPS'
              AND COLUMN_NAME = 'OBSERVACION'
            """
        )
        existe = cur.fetchone()[0] > 0
        if not existe:
            cur.execute("ALTER TABLE NT_DETALLE_CUPS ADD (OBSERVACION VARCHAR2(4000))")
            conn.commit()
    finally:
        cur.close()
        conn.close()