"""VisionAgent Backend FastAPI Application Entry Point."""

import time
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from visionagent_api.api.routes.capabilities import router as capabilities_router
from visionagent_api.api.routes.health import router as health_router
from visionagent_api.api.routes.models import router as models_router
from visionagent_api.api.routes.perception import router as perception_router
from visionagent_api.api.routes.reasoning import router as reasoning_router
from visionagent_api.core.config import get_settings
from visionagent_api.core.logging import get_logger, setup_logging
from visionagent_api.errors import VisionAgentBaseException

settings = get_settings()
setup_logging(settings.log_level)
logger = get_logger("visionagent.main")


class RequestIdMiddleware(BaseHTTPMiddleware):
    """Assigns or propagates a correlation ID to every incoming request for safe observability."""

    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("X-Request-ID") or str(uuid.uuid4())
        request.state.request_id = request_id
        start_time = time.perf_counter()

        response = await call_next(request)

        duration = time.perf_counter() - start_time
        response.headers["X-Request-ID"] = request_id
        response.headers["X-Process-Time"] = f"{duration:.4f}s"
        return response


def create_app() -> FastAPI:
    """FastAPI application factory with security middleware, error handlers, and routers."""
    app = FastAPI(
        title="VisionAgent Reasoning API",
        version="0.1.0",
        description=(
            "Privacy-preserving, server-side browser reasoning service for the VisionAgent "
            "Chromium extension. Enforces strict privacy boundaries, defense-in-depth sanitization, "
            "and deterministic action proposal validation."
        ),
        docs_url="/docs",
        redoc_url="/redoc",
    )

    # 1. Request ID / Correlation Middleware
    app.add_middleware(RequestIdMiddleware)

    # 2. CORS configuration (environment controlled, never unrestricted with credentials)
    # Ensure allowed origins are non-empty
    origins = (
        settings.cors_origins
        if isinstance(settings.cors_origins, list)
        else [settings.cors_origins]
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=origins,
        allow_credentials=settings.cors_allow_credentials,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )

    # 3. Exception Handlers
    @app.exception_handler(VisionAgentBaseException)
    async def visionagent_exception_handler(
        request: Request, exc: VisionAgentBaseException
    ) -> JSONResponse:
        request_id = getattr(request.state, "request_id", None)
        logger.warning(
            "handled_domain_exception",
            extra={"code": exc.code, "status": exc.status_code, "request_id": request_id},
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": {
                    "code": exc.code,
                    "message": exc.message,
                    "details": exc.details,
                },
                "request_id": request_id,
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        request_id = getattr(request.state, "request_id", None)
        logger.warning(
            "request_validation_failed",
            extra={"errors_count": len(exc.errors()), "request_id": request_id},
        )
        # Format errors safely without leaking internal payload details
        safe_errors = [
            {
                "loc": [str(loc_item) for loc_item in err.get("loc", [])],
                "msg": err.get("msg", ""),
                "type": err.get("type", ""),
            }
            for err in exc.errors()
        ]
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Inbound request schema validation failed",
                    "details": {"errors": safe_errors},
                },
                "request_id": request_id,
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        request_id = getattr(request.state, "request_id", None)
        # Never log raw sensitive payload or return internal stack trace to client
        logger.error(
            "unhandled_server_exception",
            extra={"error_type": type(exc).__name__, "request_id": request_id},
        )
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "INTERNAL_SERVER_ERROR",
                    "message": "An unexpected internal error occurred. Please try again or check diagnostics.",
                },
                "request_id": request_id,
            },
        )

    # 4. Include Route Handlers
    app.include_router(health_router)
    app.include_router(capabilities_router)
    app.include_router(models_router)
    app.include_router(perception_router)
    app.include_router(reasoning_router)

    return app


app = create_app()

if __name__ == "__main__":
    import uvicorn

    uvicorn.run("visionagent_api.main:app", host=settings.host, port=settings.port, reload=True)
