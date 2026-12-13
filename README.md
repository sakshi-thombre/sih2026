# Sovereign On-Premise Agentic AI Workbench

Smart India Hackathon 2026 team prototype for MRPL Smart Automation, problem statement SIH26117.

The Workbench turns indexed plant documents into cited drafts and records the actions that produced each report. Engineers retrieve documents from their assigned unit. Managers can search across units and target a unit for document uploads.

The Next.js frontend signs in through local Supabase Auth and sends the user's access token to FastAPI. The backend verifies the token and applies the user's scope before persisting a run. A separate agent service invokes local Ollama and requests tools through the backend's internal gateway. Supabase persists runs and the audit trail. The vector index lives on local disk.

## Interactive sample site

[Open the live interactive demo](https://sakshi-thombre.github.io/sih2026/). It is published from the [`gh-pages` branch](https://github.com/sakshi-thombre/sih2026/tree/gh-pages). The sample site uses fictional data and simulated reports. Try the sample workflow and switch between demo units to explore the UI.

## Run the private local demo

Install Python 3.12, Node.js 24, the Supabase CLI, Docker and Ollama. On Windows, start Docker Desktop and confirm `docker info` shows a Server section.

From this repository's root, start local Supabase and download the two Ollama models. Start `ollama serve` in a separate terminal if Ollama is stopped. The CPU smoke test used `OLLAMA_NO_CLOUD=true`, `OLLAMA_MAX_LOADED_MODELS=1`, and `OLLAMA_NUM_PARALLEL=1` in the Ollama server environment. Set these values before starting Ollama to reproduce that test profile.

```bash
supabase start
ollama pull qwen3:8b
ollama pull nomic-embed-text
python -m venv .venv
```

Activate the virtual environment with `source .venv/bin/activate` on macOS/Linux or `.\.venv\Scripts\Activate.ps1` in PowerShell. Then install both Python services.

```bash
python -m pip install -r backend/requirements.txt -r agent-service/requirements.txt
```

Copy the environment templates. Run `supabase status -o env` to get the local Supabase URL and keys.

| Template | Destination | Settings |
| --- | --- | --- |
| `backend/.env.example` | `backend/.env` | Fill in the local Supabase URL, anon key, and service-role key. Generate a random `INTERNAL_SERVICE_TOKEN`. |
| `agent-service/.env.example` | `agent-service/.env` | Use the same `INTERNAL_SERVICE_TOKEN`. |
| `frontend/.env.example` | `frontend/.env.local` | Fill in the local Supabase URL and anon key. |

Generate a service token with `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Keep the service-role key and internal token in server environments.

Run each service in its own terminal. Activate the Python environment in both Python terminals.

```bash
# Backend terminal
cd backend
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

```bash
# Agent terminal
cd agent-service
python -m uvicorn app.main:app --host 127.0.0.1 --port 8100
```

```bash
# Frontend terminal
cd frontend
npm ci
npm run dev -- --hostname 127.0.0.1
```

Open [the local Workbench](http://127.0.0.1:3000). The fresh local seed uses the password `workbench-local-demo` for the following fictional accounts.

| Account | Access |
| --- | --- |
| `rohan@mrpl.demo` | Engineer, Unit 3 |
| `priya@mrpl.demo` | Engineer, Unit 5 |
| `suresh@mrpl.demo` | Manager, all units |
| `kavya@mrpl.demo` | Manager, all units |

For an existing local Supabase stack, apply the new migration with `supabase migration up`. Set local demo passwords in Supabase Studio if the existing auth users came from the original passwordless seed.

## Rehearse the demo

1. Sign in as Rohan and choose **Try the sample workflow**. Upload the fictional shift note.
2. Search for `M-204` and open the excerpt. Select **Open sample task**, then **Run task**.
3. Review the draft, expand the source, and check the action trail. CPU inference can take a few minutes.
4. Sign in as Priya. Search for `M-204` and confirm Unit 3's sample is absent from an empty Unit 5 index.

Use synthetic records for the demo. This is a single-process prototype with a disk-backed vector index. Generated reports are drafts for human review.

## Checks

Run `python -m pytest -q` separately from `backend/` and `agent-service/`. The HTTP integration check uses a controlled model response. The local Ollama checks require the corresponding models. Run `npm run lint` and `npm run build` from `frontend/`.
