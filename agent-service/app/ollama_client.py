from typing import Any

import httpx

from app.config import settings


class OllamaClient:
    def __init__(self) -> None:
        self.base_url = settings.ollama_base_url.rstrip("/")
        self.model = settings.ollama_model
        self.timeout = settings.ollama_timeout_seconds

    async def generate(self, prompt: str, *, schema: dict[str, Any] | None = None) -> str:
        payload = {
            "model": self.model,
            "prompt": prompt,
            "stream": False,
            "think": False,
            "options": {"temperature": 0, "num_predict": 384},
        }
        if schema is not None:
            payload["format"] = schema
        async with httpx.AsyncClient(timeout=self.timeout, trust_env=False) as client:
            try:
                response = await client.post(f"{self.base_url}/api/generate", json=payload)
                response.raise_for_status()
            except httpx.TimeoutException as exc:
                raise RuntimeError("Local Ollama inference timed out.") from exc
            except httpx.HTTPStatusError as exc:
                raise RuntimeError(f"Local Ollama inference failed (HTTP {exc.response.status_code}).") from exc
            except httpx.RequestError as exc:
                raise RuntimeError("Could not reach the local Ollama service.") from exc
        answer = response.json()["response"].strip()
        if not answer:
            raise RuntimeError("The local model returned an empty response.")
        return answer
