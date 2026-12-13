"""Exercise the real backend and agent HTTP paths with synthetic model responses."""

import json
import os
import socket
import subprocess
import sys
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import httpx
import pytest
import uvicorn
from fastapi import FastAPI, Header

from app.api import deps
from app.clients.agent_client import HttpAgentClient
from app.core.config import settings
from app.core.exceptions import UnauthorizedError
from app.main import app
from app.rag.embeddings import OllamaEmbeddingProvider
from app.rag.retriever import VectorStoreRetriever
from app.rag.vector_store import LocalVectorStore
from app.runs.store import InMemoryActionStore, InMemoryRunStore
from app.tools.base import ToolRegistry
from app.tools.document_search_tool import DocumentSearchTool
from app.tools.report_generator_tool import ReportGeneratorTool

REPO = Path(__file__).resolve().parents[3]
UNIT_3 = "11111111-1111-1111-1111-111111111111"
UNIT_5 = "22222222-2222-2222-2222-222222222222"
TOKEN = "local-integration-token"
OWNER = "The follow-up owner is the Unit 3 instrument lead."


def free_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_for_port(port: int) -> None:
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                return
        except OSError:
            time.sleep(0.05)
    raise RuntimeError(f"Server on port {port} did not start")


@contextmanager
def serve(application: FastAPI):
    port = free_port()
    server = uvicorn.Server(uvicorn.Config(application, host="127.0.0.1", port=port, log_level="error"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        wait_for_port(port)
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        thread.join(timeout=10)


@contextmanager
def serve_agent(port: int, backend_url: str, ollama_url: str):
    directory = REPO / "agent-service"
    env = {
        **os.environ,
        "PYTHONPATH": str(directory),
        "BACKEND_BASE_URL": backend_url,
        "INTERNAL_SERVICE_TOKEN": TOKEN,
        "OLLAMA_BASE_URL": ollama_url,
        "OLLAMA_MODEL": "integration-test",
    }
    with subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=directory, env=env,
    ) as process:
        try:
            wait_for_port(port)
            yield
        finally:
            process.terminate()
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                process.kill()


def ollama_stub() -> FastAPI:
    stub = FastAPI()

    @stub.post("/api/embed")
    async def embed(body: dict):
        return {"embeddings": [[1.0, 0.0] for _ in body["input"]]}

    @stub.post("/api/generate")
    async def generate(body: dict):
        prompt = body["prompt"]
        if "TOOL RESULTS" in prompt:
            count = prompt.count(OWNER)
            if "Unit 5 access check" in prompt:
                assert count == 0
                return {"response": "No source is available in your unit."}
            assert count == 1
            return {"response": "Ticket M-204 is assigned to the Unit 3 instrument lead (unit-3-shift-note.txt)."}
        assert body["format"]["properties"]["steps"]["type"] == "array"
        return {"response": json.dumps({"steps": [
            {"step": 1, "tool": "document_search", "description": "Find ticket M-204"},
            {"step": 2, "tool": "report_generator", "description": "Summarize the matching records"},
        ]})}

    return stub


def authenticated_user(authorization: str | None = Header(default=None)) -> dict[str, str]:
    accounts = {"Bearer rohan": ("rohan", UNIT_3), "Bearer priya": ("priya", UNIT_5)}
    if authorization not in accounts:
        raise UnauthorizedError("Missing test account")
    user_id, unit_id = accounts[authorization]
    return {"user_id": user_id, "role": "engineer", "unit_id": unit_id}


def finished_report(client: httpx.Client, task: str) -> dict:
    start = client.post("/agent/runs", json={"task": task})
    assert start.status_code == 202, start.text
    run_id = start.json()["run_id"]
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        result = client.get(f"/agent/runs/{run_id}")
        result.raise_for_status()
        report = result.json()
        if report["status"] in {"failed", "completed", "cancelled"}:
            assert report["status"] == "completed", report
            return report
        time.sleep(0.05)
    pytest.fail(f"Run {run_id} did not finish")


@pytest.mark.integration
def test_document_to_report_enforces_unit_scope(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    runs, actions = InMemoryRunStore(), InMemoryActionStore()
    vectors = LocalVectorStore(str(tmp_path))
    agent_port = free_port()
    monkeypatch.setattr(settings, "internal_service_token", TOKEN)
    with serve(ollama_stub()) as ollama_url:
        embeds = OllamaEmbeddingProvider(ollama_url, "integration-test")
        registry = ToolRegistry()
        registry.register(DocumentSearchTool(VectorStoreRetriever(vectors, embeds)))
        registry.register(ReportGeneratorTool())
        for original, override in {
            deps.get_current_user: authenticated_user,
            deps.get_run_store: lambda: runs,
            deps.get_action_store: lambda: actions,
            deps.get_service_run_store: lambda: runs,
            deps.get_service_action_store: lambda: actions,
            deps.get_vector_store: lambda: vectors,
            deps.get_embedding_provider: lambda: embeds,
            deps.get_tool_registry: lambda: registry,
            deps.get_agent_client: lambda: HttpAgentClient(
                f"http://127.0.0.1:{agent_port}", timeout_seconds=10, internal_service_token=TOKEN
            ),
        }.items():
            monkeypatch.setitem(app.dependency_overrides, original, override)

        with serve(app) as backend_url, serve_agent(agent_port, backend_url, ollama_url):
            with httpx.Client(base_url=f"{backend_url}/api/v1", trust_env=False) as client:
                assert client.post("/documents/search", json={"query": "M-204"}).status_code == 401
                client.headers["Authorization"] = "Bearer rohan"
                sample = REPO / "frontend/public/demo/unit-3-shift-note.txt"
                response = client.post("/documents/upload", files={"file": (sample.name, sample.read_bytes(), "text/plain")})
                assert response.status_code == 200, response.text
                assert client.post("/documents/search", json={"query": "M-204"}).json()["results"][0]["filename"] == sample.name
                report = finished_report(client, "Identify the follow-up owner for ticket M-204.")
                assert report["sources"][0]["filename"] == sample.name
                assert report["sources"][0]["unit_id"] == UNIT_3
                assert report["tools_used"] == ["document_search", "report_generator"]
                assert "instrument lead" in report["answer"]
                audit = client.get(f"/agent/runs/{report['run_id']}/actions").json()["actions"]
                assert "tool_completed" in [entry["event_type"] for entry in audit]

                client.headers["Authorization"] = "Bearer priya"
                assert client.post("/documents/search", json={"query": "M-204"}).json()["results"] == []
                isolated = finished_report(client, "Unit 5 access check: identify the owner of M-204.")
                assert isolated["sources"] == []
                assert isolated["answer"] == "No source is available in your unit."
