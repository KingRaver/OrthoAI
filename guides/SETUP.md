# OrthoAI Setup (llama.cpp + ChromaDB)

Type: guide
Status: complete
Last verified: 2026-12-01 at `531386f`

This guide documents the exact setup flow used for local development.

You need Node.js 24. It is pinned in `.nvmrc` and the `engines` field of `package.json`, and CI reads `.nvmrc`.

## 0) Create a Hugging Face account (required for BioMistral)

Create an account and (if prompted) accept the model terms:

```text
https://huggingface.co/join
https://huggingface.co/BioMistral/BioMistral-7B-GGUF
```

If the model is gated, create a read token:

```text
https://huggingface.co/settings/tokens
```

## 1) Install llama.cpp (server runtime)

```zsh
brew install llama.cpp
```

## 2) Download and run the LLM server (BioMistral 7B)

Start the server and let `llama-server` download the model for you.

```zsh
llama-server \
  --hf-repo tensorblock/BioMistral-7B-GGUF \
  --hf-file BioMistral-7B-Q4_K_M.gguf \
  --alias biomistral-7b-instruct \
  --port 8080
```

Optional (higher quality, larger):

```zsh
llama-server \
  --hf-repo tensorblock/BioMistral-7B-GGUF \
  --hf-file BioMistral-7B-Q5_K_M.gguf \
  --alias biomistral-7b-instruct \
  --port 8080
```

Verify:

```zsh
curl http://127.0.0.1:8080/v1/models
```

Expected `id`:
`biomistral-7b-instruct`

## 3) Optional: a second model server

The chat workflow runs on BioMistral alone. Meditron was removed from the app (D24): it gave no answer on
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

Create `.env.local` in the repo root:

```zsh
cat <<'EOF' > .env.local
LLM_BASE_URL=http://127.0.0.1:8080/v1
LLM_DEFAULT_MODEL=biomistral-7b-instruct
# Optional second model (step 3). Leave both lines out to run on BioMistral alone.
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
> ([guides/ACCOUNTS_AND_ENCRYPTED_DATA.md](ACCOUNTS_AND_ENCRYPTED_DATA.md)). A ChromaDB
> container made before this change was published on every interface: remove and
> recreate it once (`docker stop chromadb && docker rm chromadb && npm run chroma-start`).
> The commands below listen on this machine only.

Create the container, published on `127.0.0.1` only:

```zsh
docker run -d --name chromadb -p 127.0.0.1:8000:8000 -v "$(pwd)/.data/chroma:/chroma/chroma" chromadb/chroma:latest
```

Afterwards `npm run chroma-start` restarts this container with the same port
setting, and `npm run chroma-stop` stops it.

### If a `chromadb` container already exists

A container keeps the port setting it was created with. Check it:

```zsh
docker inspect chromadb --format '{{json .HostConfig.PortBindings}}'
```

An empty `HostIp` means every interface. **Do not remove that container.** Its
vectors may exist only inside it, and nothing rebuilds them
([REVIEW_02 M5](../audits/REVIEW_02.md#r02-m5--chromas-data-is-probably-not-persisted-to-datachroma-and-theres-no-way-to-rebuild-it)).
To keep it and use a new one:

```zsh
docker stop chromadb
docker rename chromadb chromadb-exposed
```

Then run the `docker run` command above. The new container starts with no
vectors, so memory search does not find earlier messages. Starting
`chromadb-exposed` again exposes it again.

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

## Notes

- The app expects an OpenAI-compatible server at `LLM_BASE_URL` and
  an embeddings server at `EMBEDDING_BASE_URL`.
- Keep all three `llama-server` processes running while using the UI.
- **Research mode** in the toolbar is off by default. When on, the app cuts each question down to its medical terms,
  shows them, and sends only those to PubMed and Cochrane, only after you allow it for the session.
- If downloads fail, verify the repo/file names match the GGUF list
  in the repo.
