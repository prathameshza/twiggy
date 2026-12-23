from __future__ import annotations

import os
import threading
from contextlib import contextmanager
from typing import Any, Iterator

import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row

load_dotenv()

_pool: Any = None
_pool_lock = threading.Lock()


def _check_conn(conn: Any) -> bool:
    """Pool checkout validation: Neon pooler drops idle connections, so
    verify liveness with a cheap SELECT 1 before handing a connection out."""
    try:
        conn.execute("SELECT 1")
        return True
    except Exception:
        return False


def _safe_rollback(conn: Any) -> None:
    try:
        conn.rollback()
    except Exception:
        pass


def _use_pool() -> bool:
    return os.getenv("USE_DB_POOL", "").strip().lower() in {"1", "true", "yes"}


def _get_pool() -> Any:
    """Process-wide connection pool for long-lived servers (local uvicorn).

    Each fresh psycopg connection to Neon costs ~0.5s (TLS/auth handshake),
    which dominated simple requests like cart updates and chat clearing.
    Opt-in via USE_DB_POOL=1; left OFF by default for Vercel serverless,
    where frozen/thawed invocations make pooled connections risky and the
    Neon pooler already multiplexes server-side.
    """
    global _pool
    if _pool is None:
        with _pool_lock:
            if _pool is None:
                from psycopg_pool import ConnectionPool

                _pool = ConnectionPool(
                    get_database_url(),
                    min_size=1,
                    max_size=4,
                    timeout=30,
                    max_idle=60,
                    max_lifetime=300,
                    check=_check_conn,
                    kwargs={"row_factory": dict_row},
                    name="twiggy-pool",
                    open=True,
                )
    return _pool


def get_database_url() -> str:
    url = os.getenv("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL environment variable is not set.")
    return url


@contextmanager
def get_conn() -> Iterator[psycopg.Connection]:
    """Neon connection returning dict rows.

    Default: fresh short-lived connection per call (serverless-safe).
    With USE_DB_POOL=1: reuses a process-wide psycopg pool (local dev).
    """
    if _use_pool():
        with _get_pool().connection() as conn:
            try:
                yield conn
                conn.commit()
            except Exception:
                _safe_rollback(conn)
                raise
        return
    conn = psycopg.connect(get_database_url(), row_factory=dict_row, autocommit=False)
    try:
        yield conn
        conn.commit()
    except Exception:
        _safe_rollback(conn)
        raise
    finally:
        conn.close()
