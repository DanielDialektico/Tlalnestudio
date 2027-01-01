"""Control de acceso del motor local.

Escuchar en 127.0.0.1 no basta: cualquier página abierta en el navegador puede enviar
peticiones a ese puerto. Hay dos modos:

- Con clave (``TLALNE_WORKER_TOKEN``): lo usa la app de escritorio, que crea una clave
  nueva en cada inicio. Toda petición debe traerla.
- Sin clave: desarrollo con Vite. Solo se acepta la página de desarrollo y programas
  locales que no son un navegador.
"""

from __future__ import annotations

import hmac
import os
import sys
import threading
from urllib.parse import urlsplit

from starlette.datastructures import Headers
from starlette.responses import JSONResponse

TOKEN_HEADER = "x-tlalne-token"
DEV_ORIGINS = ("http://127.0.0.1:1420", "http://localhost:1420")
LOCAL_HOSTS = {"127.0.0.1", "localhost"}


def _token() -> str:
    return os.environ.get("TLALNE_WORKER_TOKEN", "")


def allowed_origins() -> list[str]:
    # La app empaquetada carga desde file://, cuyo origen es "null". Solo se admite con
    # clave, porque una página ajena en un iframe aislado también se presenta como "null".
    return [*DEV_ORIGINS, "null"] if _token() else list(DEV_ORIGINS)


def _is_local_host(host: str) -> bool:
    # Evita que un dominio ajeno que apunte a 127.0.0.1 se haga pasar por el motor.
    extra = {h.strip() for h in os.environ.get("TLALNE_ALLOWED_HOSTS", "").split(",") if h.strip()}
    return (urlsplit(f"//{host}").hostname or "") in LOCAL_HOSTS | extra


def _is_trusted_without_token(headers: Headers) -> bool:
    origin = headers.get("origin")
    if origin is not None:
        return origin in DEV_ORIGINS
    referer = headers.get("referer")
    if referer:
        parts = urlsplit(referer)
        return f"{parts.scheme}://{parts.netloc}" in DEV_ORIGINS
    # <img> o <video> de otra página no envían Origin, pero el navegador marca su procedencia.
    return headers.get("sec-fetch-site", "none") in {"none", "same-origin"}


def is_allowed(method: str, headers: Headers) -> bool:
    try:
        if not _is_local_host(headers.get("host", "")):
            return False
        token = _token()
        if not token:
            return _is_trusted_without_token(headers)
    except ValueError:  # Host o Referer malformado
        return False
    # La consulta previa de CORS no puede llevar la clave y no ejecuta nada.
    if method == "OPTIONS" and "access-control-request-method" in headers:
        return True
    return hmac.compare_digest(headers.get(TOKEN_HEADER, "").encode(), token.encode())


class LocalAccessMiddleware:
    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] == "http" and not is_allowed(scope["method"], Headers(scope=scope)):
            response = JSONResponse({"detail": "Acceso denegado al motor local"}, status_code=403)
            await response(scope, receive, send)
            return
        await self.app(scope, receive, send)


def exit_with_parent() -> None:
    """Termina el motor cuando la app que lo abrió desaparece (se cierra su entrada estándar).

    Este hilo queda leyendo la entrada estándar: en Windows, un programa que la herede se
    bloquea. Por eso todo subproceso del motor debe abrirse con ``stdin=subprocess.DEVNULL``.
    """
    if os.environ.get("TLALNE_EXIT_WITH_PARENT") != "1":
        return

    def watch() -> None:
        try:
            while os.read(sys.stdin.fileno(), 1024):
                pass
        except (OSError, ValueError):
            pass
        os._exit(0)

    threading.Thread(target=watch, daemon=True).start()
