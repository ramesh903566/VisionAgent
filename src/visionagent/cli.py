"""VisionAgent CLI reference entry point (Plan T6.5).

Example:
  python -m visionagent run --task "Click Submit Application" --url https://example.com --reasoner rule
"""

from __future__ import annotations

import argparse
import asyncio
import json
import uuid
from typing import Any

from visionagent_api.core.config import Settings
from visionagent_api.providers.factory import get_provider
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import ReasoningRequest
from visionagent_api.services.reasoning_service import ReasoningService

from visionagent.boundary.sanitizer import ContextSanitizer
from visionagent.orchestrator.agent import AgentOrchestrator
from visionagent.orchestrator.tab_manager import TabManager


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="visionagent", description="VisionAgent Reference CLI")
    sub = parser.add_subparsers(dest="command")

    run_p = sub.add_parser("run", help="Run an orchestrated agent task against a URL")
    run_p.add_argument("--task", required=True, help="Natural language goal/instruction")
    run_p.add_argument("--url", required=True, help="Target webpage URL")
    run_p.add_argument(
        "--reasoner", default="rule", help="Provider name (rule, gemini, openai, anthropic, ollama)"
    )
    run_p.add_argument(
        "--confirm-sensitive", action="store_true", help="Authorize consequential actions"
    )
    run_p.add_argument(
        "--dry-run", action="store_true", help="Reason & validate without launching a browser"
    )

    health_p = sub.add_parser("health", help="Check configured provider health")
    health_p.add_argument("--reasoner", default="rule", help="Provider name to verify")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "health":
        settings = Settings(provider=args.reasoner)
        provider = get_provider(settings)
        ok = asyncio.run(provider.check_health())
        print(json.dumps({"provider": provider.name, "connected": ok}))
        return 0 if ok else 1

    if args.command == "run":
        settings = Settings(provider=args.reasoner)
        provider = get_provider(settings)
        sanitizer = ContextSanitizer()
        demo_ctx = SanitizedContext(
            page_title="CLI Target Page",
            url_sanitized=args.url,
            elements=[
                SanitizedElement(id=1, type="button", label="Submit Application"),
                SanitizedElement(id=2, type="input", label="Email"),
            ],
            image_included=False,
        )
        scan = sanitizer.verify_and_build(demo_ctx, args.task)
        if not scan.passed:
            print(
                json.dumps(
                    {
                        "ok": False,
                        "error": "PRIVACY_BOUNDARY_BLOCKED",
                        "findings": [f.__dict__ for f in scan.findings],
                    }
                )
            )
            return 2

        if args.dry_run:
            req = ReasoningRequest(
                conversation_id=str(uuid.uuid4()),
                task_id=str(uuid.uuid4()),
                target_tab_id="cli-tab-1",
                task=args.task,
                context=demo_ctx,
            )
            service = ReasoningService(settings=settings)
            prop = asyncio.run(service.execute_reasoning(req))
            print(
                json.dumps({"ok": True, "dry_run": True, "proposal": prop.model_dump(mode="json")})
            )
            return 0

        TabManager.reset_instance()
        AgentOrchestrator.reset_instance()
        orch = AgentOrchestrator.get_instance()
        task_id = str(uuid.uuid4())
        orch.start_task(task_id=task_id, goal=args.task, target_tab_id=1)
        prop = orch.step(task_id, demo_ctx, provider)
        session = orch.get_session(task_id)
        out: dict[str, Any] = {
            "ok": True,
            "task_id": task_id,
            "status": session.status.value if session else "unknown",
            "proposal": prop.model_dump(mode="json"),
        }
        print(json.dumps(out))
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
