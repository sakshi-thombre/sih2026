import json
from typing import Any

from pydantic import ValidationError

from app.backend_client import BackendToolClient
from app.ollama_client import OllamaClient
from app.prompts import PLANNER_PROMPT, FINAL_ANSWER_PROMPT
from app.schemas import AgentPlan


class Agent:
    """Reasoning/orchestration layer.

    Tool execution is deliberately delegated to the backend. This service
    owns planning and answer generation; the backend owns data access,
    authorization, auditing, and registered tool execution.
    """

    def __init__(self, backend_client: BackendToolClient | None = None):
        self.llm = OllamaClient()
        self.backend = backend_client or BackendToolClient()

    async def create_plan(self, task: str, context: dict[str, Any] | None = None) -> AgentPlan:
        prompt = PLANNER_PROMPT.format(
            task=task,
            context=json.dumps(context or {}, indent=2, sort_keys=True),
        )
        response = await self.llm.generate(prompt, schema=AgentPlan.model_json_schema())
        try:
            return AgentPlan.model_validate_json(response)
        except ValidationError as exc:
            raise ValueError("The local model returned an invalid task plan.") from exc

    async def execute_plan(self, run_id: str, plan: AgentPlan) -> list:
        results = []
        for step in plan.steps:
            tool_input = {"query": step.description}
            if step.tool == "report_generator":
                source_data = []
                for previous_result in results:
                    value = previous_result.get("result", {})
                    if isinstance(value, dict):
                        value = value.get("data")
                    if isinstance(value, list):
                        source_data.extend(value)
                tool_input = {
                    "title": "Agent Generated Report",
                    "data": source_data,
                }

            response = await self.backend.execute(
                run_id=run_id,
                tool_name=step.tool,
                input_data=tool_input,
            )
            result = response.get("data") if response.get("success") else {
                "error": response.get("error") or "Tool execution failed"
            }
            results.append({
                "step": step.step,
                "tool": step.tool,
                "description": step.description,
                "result": result,
            })
        return results

    async def generate_final_answer(self, task: str, results: list) -> str:
        evidence = []
        for step in results:
            result = step["result"]
            # The report tool wraps records already returned by retrieval.
            if step["tool"] == "report_generator" and isinstance(result, dict):
                result = {key: value for key, value in result.items() if key != "records"}
            evidence.append({"tool": step["tool"], "result": result})
        prompt = FINAL_ANSWER_PROMPT.format(
            task=task, results=json.dumps(evidence, ensure_ascii=False, separators=(",", ":"))
        )
        return await self.llm.generate(prompt)
