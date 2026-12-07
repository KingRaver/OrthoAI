#!/bin/zsh
# One-time setup of the local de-identification helper (R1-43, layer L3). Run from the project root.
#   - creates .data/privacy-venv (ignored by git) with the pinned packages in scripts/privacy/requirements.txt
#   - downloads the OpenMed PII model once into the Hugging Face cache (about 1.7 GB)
# After this the helper runs offline. Nothing about any patient is sent anywhere, here or later.
set -e
cd "$(dirname "$0")/../.."
VENV=.data/privacy-venv
[ -x "$VENV/bin/python" ] || python3 -I -m venv "$VENV"
"$VENV/bin/pip" install --quiet --disable-pip-version-check -r scripts/privacy/requirements.txt
"$VENV/bin/python" - <<'PY'
import os
from huggingface_hub import snapshot_download
model = os.environ.get("OPENMED_MODEL", "OpenMed/OpenMed-PII-SuperClinical-Large-434M-v1")
revision = os.environ.get("OPENMED_REVISION", "df7af994d39d358e52f929ff1b3a40d894adf022")
print("model files:", snapshot_download(repo_id=model, revision=revision))
PY
echo "done: run the helper with $VENV/bin/python scripts/privacy/openmed_helper.py"
