# OrthoAI Setup (llama.cpp + ChromaDB)

Type: guide
Status: complete
Last verified: 2026-12-01 at `531386f`

This guide documents the exact setup flow used for local development.

You need Node.js 24. It is pinned in `.nvmrc` and the `engines` field of `package.json`, and CI reads `.nvmrc`.

## 0) Hugging Face account (optional)

The models below download without an account. You need one only for a model that asks you to accept its terms:

```text
https://huggingface.co/join
https://huggingface.co/settings/tokens
```

## 1) Install llama.cpp (server runtime)

```zsh
brew install llama.cpp
```

## 2) Download and run the LLM server (Qwen3.5-9B)

Start the server and let `llama-server` download the model for you.

```zsh
llama-server \
  --hf-repo unsloth/Qwen3.5-9B-GGUF \
  --hf-file Qwen3.5-9B-Q4_K_M.gguf \
  --no-mmproj \
  --alias qwen3.5-9b \
  --port 8080 \
  -c 16384 \
  --reasoning off
```

`-c 16384` is the largest size the app allows for this model ([Context size](CONFIGURATION.md#context-size)), and `--reasoning off` matches how it was scored (M28). `--no-mmproj` skips the image add-on, which the app does not use. The larger Q5_K_M file showed no clear gain.

Verify:

```zsh
curl http://127.0.0.1:8080/v1/models
```

Expected `id`:
`qwen3.5-9b`

## 3) Optional: a second model server

The chat workflow runs on the primary model alone. Meditron was removed from the app (D24): it gave no answer on
any benchmark case (M17).

To add a second model to the draft round, start it on its own port with its own alias, then set
`LLM_SECOND_MODEL` to that alias and point `LLM_BASE_URL_<MODEL>` at it (step 5). The choice of model
waits for the Phase 5 gate. Skip this step to run without one.

```zsh
llama-server \
  -m /path/to/your-second-model.gguf \
  --alias my-second-model \
  --port 8082
```

Verify:

```zsh
curl http://127.0.0.1:8082/v1/models
```

The app reads each server's size from `/props` and never asks a model for more than it was trained for
(see [Context size](CONFIGURATION.md#context-size)). `/api/health` does not check this server.

## 4) Download and run the embedding server (nomic-embed-text)

```zsh
llama-server \
  --hf-repo nomic-ai/nomic-embed-text-v1.5-GGUF \
  --hf-file nomic-embed-text-v1.5.Q5_K_M.gguf \
  --embedding \
  -ub 2048 \
  --alias nomic-embed-text \
  --port 8081
```

Verify:

```zsh
curl http://127.0.0.1:8081/v1/models
```

Expected `id`:
`nomic-embed-text`

## 5) Configure the app

Create `.env.local` in the repo root. [`.env.example`](../.env.example) lists every variable the app reads; the
ones below are all a normal setup needs.

```zsh
cat <<'EOF' > .env.local
LLM_BASE_URL=http://127.0.0.1:8080/v1
# Without these two lines the app asks for biomistral-7b-instruct.
LLM_DEFAULT_MODEL=qwen3.5-9b
LLM_FALLBACK_MODELS=qwen3.5-9b
# Optional second model (step 3). Leave both lines out to run on the primary model alone.
# LLM_SECOND_MODEL=my-second-model
# LLM_BASE_URL_MY_SECOND_MODEL=http://127.0.0.1:8082/v1
EMBEDDING_BASE_URL=http://127.0.0.1:8081/v1
EMBEDDING_MODEL=nomic-embed-text

MEMORY_DB_PATH=./.data/orthoai.db
CHROMA_HOST=127.0.0.1
CHROMA_PORT=8000
EOF
```

## 6) Install Docker Desktop (required for ChromaDB)

Download and install Docker Desktop:

```text
https://www.docker.com/products/docker-desktop/
```

Start Docker Desktop before running ChromaDB.

## 7) Start ChromaDB (vector store)

> **Network exposure (changed 2026-12-07, R02-C3, R1-52):** `npm run dev` and `npm run start`
> listen on `127.0.0.1` only, and every page and API route needs a signed-in user
> ([guides/ACCOUNTS_AND_ENCRYPTED_DATA.md](ACCOUNTS_AND_ENCRYPTED_DATA.md)).

Mount the encrypted data image first (`npm run data:mount`), then:

```zsh
npm run chroma-start
```

If there is no `chromadb` container, this creates one from the pinned image
`chromadb/chroma:1.4.1`, published on `127.0.0.1:8000` only, with `.data/chroma`
mounted at `/data` and `CHROMA_PERSIST_PATH=/data`. `npm run chroma-stop` stops it.

If a `chromadb` container already exists, `chroma-start` does **not** reuse it until
it checks the container (R1-60). It refuses, and says why, if any of these differ:

- the image is not `chromadb/chroma:1.4.1`
- there is not exactly one writable bind mount, at `/data`, whose source is this
  computer's `.data/chroma` on the encrypted image
- `CHROMA_PERSIST_PATH` is not `/data`
- the port is not published only on `127.0.0.1:8000`
- the container uses host networking or privileged mode, or has a changed command or entrypoint

A refusal changes nothing: the container is not started and no new database is created.

### Replacing a container that was refused

Containers made by older instructions (`chromadb/chroma:latest`, mounted at
`/chroma/chroma`, or published on every interface) will be refused. **Do not remove
one until its data is backed up and the backup is checked.** REVIEW_02 M5 found that
Chroma 1.x stores its data under `/data`, so an old container's vectors may exist
only inside it ([audit](../audits/REVIEW_02.md#r02-m5--chromas-data-is-probably-not-persisted-to-datachroma-and-theres-no-way-to-rebuild-it)).

1. Stop it: `docker stop chromadb`
2. Back up its data to a folder on the encrypted image: `docker cp chromadb:/data "$(pwd)/.data/chroma-backup"`
3. Check the backup is not empty (`ls .data/chroma-backup`). If it is empty, stop here and do not remove the container.
4. Keep the old container: `docker rename chromadb chromadb-old`
5. Start the new one: `npm run chroma-start`
6. Restore the backup into the new container's folder: `docker stop chromadb`, copy the contents of `.data/chroma-backup` into `.data/chroma`, then `npm run chroma-start` again.
7. Check that search finds an earlier message in a chat. Remove `chromadb-old` and `.data/chroma-backup` only after that.

`chromadb-old` is still published as it was created. Keep it stopped.

## 8) Install dependencies and run the app

```zsh
npm install
npm run auth:users -- create <name> --role clinician   # once; add --claim-existing if the computer already has data
npm run data:setup                                      # once: the encrypted disk image for .data
npm run dev
```

`npm run dev` and `npm run start` already bind to `127.0.0.1`, and refuse to run unless
`.data` is on the mounted encrypted image (`npm run data:mount`). Open
`http://127.0.0.1:3000` and sign in. Details: [ACCOUNTS_AND_ENCRYPTED_DATA.md](ACCOUNTS_AND_ENCRYPTED_DATA.md).

For a production build, run `npm run build`, then `npm run start`.

## 9) Optional: the privacy helper for learning

Learning (lessons from corrections) needs a local privacy detector. Without it no lesson passes the privacy check, so none is
created; the rest of the app is unaffected. One-time setup, from the project root:

```zsh
scripts/privacy/setup.sh
```

This creates a Python environment in `.data/privacy-venv` (ignored by git) with the packages pinned in
`scripts/privacy/requirements.txt`, and downloads the OpenMed PII model once (about 1.7 GB, into the Hugging Face cache).
After that the helper runs offline and nothing about any patient leaves the computer. Real patients are out of learning by
default; see [CONFIGURATION](CONFIGURATION.md#learning-lessons) for the approval level and the schedule.

## Medical codes

No codes ship with the app. Load them with the data folder mounted. Running an import again replaces what it loaded.

**ICD-10-CM** is public domain. Download "Code Descriptions in Tabular Order" for the current year from
[CMS](https://www.cms.gov/medicare/coding-billing/icd-10-codes), unzip it, and import the *order* file:

```zsh
npm run codes:import -- icd10 ~/Downloads/icd10cm_order_2026.txt
```

**CPT** is licensed by the American Medical Association, so it is not bundled. Export your licensed data as a JSON list
and import it. `code` and `description` are required; `long_description`, `category`, `subcategory` and
`relative_value_units` are optional.

```json
[{ "code": "00000", "description": "Your licensed description", "category": "Surgery" }]
```

```zsh
npm run codes:import -- cpt ~/Downloads/cpt.json
```

**Drugs**: a JSON list from your own formulary. `name` is required; `generic_name`, `drug_class`, `route`,
`typical_dosing` and `max_dose` are text, and `brand_names`, `dosage_forms`, `contraindications`, `interactions`,
`warnings` and `orthopedic_uses` are lists of text. A drug whose name is already there is skipped.

```json
[{ "name": "Example drug", "drug_class": "Example class", "orthopedic_uses": ["Example use"] }]
```

```zsh
npm run codes:import -- drugs ~/Downloads/drugs.json
```

## Rebuilding the vector database

SQLite holds the originals; ChromaDB holds a search copy. If that copy is lost or damaged, stop the app, make sure
ChromaDB and the embedding server are running, and rebuild it:

```zsh
npm run memory:reindex
```

It replaces the collection with every searchable message, summary, profile and knowledge chunk, and reports how many
failed. Chats left out of search stay out.

## Optional: voice

```zsh
python3 -m pip install -r scripts/voice/requirements.txt
python3 -m piper.download_voices en_US-libritts-high --data-dir ~/.piper/models
```

More in [the voice notes](../app/lib/voice/README.md).

## Notes

- The app expects an OpenAI-compatible server at `LLM_BASE_URL` and
  an embeddings server at `EMBEDDING_BASE_URL`.
- Keep all three `llama-server` processes running while using the UI.
- **Research mode** in the toolbar is off by default. When on, the app cuts each question down to its medical terms,
  shows them, and sends only those to PubMed and Cochrane, only after you allow it for the session.
- If downloads fail, verify the repo/file names match the GGUF list
  in the repo.
