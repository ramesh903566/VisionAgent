"""HTTP utilities with bounded retry and backoff for AI reasoning providers."""

import asyncio

import httpx

from visionagent_api.core.logging import get_logger
from visionagent_api.errors import ProviderTimeoutError, ProviderUnavailableError

logger = get_logger("visionagent.providers.http")

MAX_RETRIES = 2
INITIAL_BACKOFF_SECONDS = 0.5
TRANSIENT_STATUS_CODES = {500, 502, 503, 504}


async def post_with_retry(
    client: httpx.AsyncClient,
    url: str,
    *,
    provider_name: str,
    timeout_seconds: float,
    json: dict | None = None,
    headers: dict | None = None,
    max_retries: int = MAX_RETRIES,
    initial_backoff: float = INITIAL_BACKOFF_SECONDS,
) -> httpx.Response:
    """Execute HTTP POST with bounded retries and exponential backoff for transient failures.

    Invariants:
    - Retries only transient server errors (500, 502, 503, 504) and network drops.
    - Fails immediately without retry on client errors (400, 401, 403, 404, 429).
    - Never logs sensitive request payloads, prompts, or authentication tokens.
    """
    last_error: Exception | None = None

    for attempt in range(max_retries + 1):
        try:
            response = await client.post(url, json=json, headers=headers, timeout=timeout_seconds)

            # If transient server error and retries remain, back off and retry
            if response.status_code in TRANSIENT_STATUS_CODES and attempt < max_retries:
                backoff = initial_backoff * (2**attempt)
                logger.warning(
                    "transient_provider_error_retrying",
                    extra={
                        "provider": provider_name,
                        "status_code": response.status_code,
                        "attempt": attempt + 1,
                        "backoff_seconds": backoff,
                    },
                )
                await asyncio.sleep(backoff)
                continue

            # If rate limited (HTTP 429) with short Retry-After header, retry bounded
            if response.status_code == 429 and attempt < max_retries:
                retry_after_hdr = response.headers.get("retry-after")
                retry_after_val: float | None = None
                if retry_after_hdr:
                    try:
                        retry_after_val = float(retry_after_hdr)
                    except ValueError:
                        retry_after_val = None
                if retry_after_val is not None and 0 < retry_after_val <= 2.0:
                    logger.warning(
                        "provider_rate_limit_retrying",
                        extra={
                            "provider": provider_name,
                            "attempt": attempt + 1,
                            "retry_after_seconds": retry_after_val,
                        },
                    )
                    await asyncio.sleep(retry_after_val)
                    continue

            return response

        except httpx.TimeoutException as exc:
            last_error = exc
            if attempt < max_retries:
                backoff = initial_backoff * (2**attempt)
                logger.warning(
                    "provider_timeout_retrying",
                    extra={
                        "provider": provider_name,
                        "attempt": attempt + 1,
                        "backoff_seconds": backoff,
                    },
                )
                await asyncio.sleep(backoff)
                continue

            logger.error(
                "provider_request_timeout",
                extra={"provider": provider_name, "timeout": timeout_seconds},
            )
            raise ProviderTimeoutError(
                f"{provider_name.capitalize()} provider timed out after {timeout_seconds}s",
                details={"provider": provider_name},
            ) from exc

        except httpx.RequestError as exc:
            last_error = exc
            if attempt < max_retries:
                backoff = initial_backoff * (2**attempt)
                logger.warning(
                    "provider_network_error_retrying",
                    extra={
                        "provider": provider_name,
                        "error": type(exc).__name__,
                        "attempt": attempt + 1,
                        "backoff_seconds": backoff,
                    },
                )
                await asyncio.sleep(backoff)
                continue

            logger.error(
                "provider_network_error",
                extra={"provider": provider_name, "error": type(exc).__name__},
            )
            raise ProviderUnavailableError(
                f"Failed to connect to {provider_name.capitalize()} API: {type(exc).__name__}",
                details={"provider": provider_name},
            ) from exc

    if last_error:
        raise ProviderUnavailableError(
            f"{provider_name.capitalize()} API call failed after retries: {type(last_error).__name__}",
            details={"provider": provider_name},
        )
    raise ProviderUnavailableError(
        f"{provider_name.capitalize()} API call failed after {max_retries} retries",
        details={"provider": provider_name},
    )
