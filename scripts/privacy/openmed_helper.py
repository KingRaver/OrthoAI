"""Local de-identification helper (R1-43, layer L3). Runs OpenMed's PII model on this computer's CPU. Nothing leaves the computer.

Protocol, one JSON object per line:
  stdout, once the model is loaded:   {"ready": true, "model": "<id>", "revision": "<sha>"}
  stdin, one request:                 {"id": 7, "text": "..."}
  stdout, one answer for each:        {"id": 7, "entities": [{"label": "PERSON", "start": 4, "end": 9, "score": 0.99}]}
                                      or {"id": 7, "error": "<kind>"}   (the kind only, never the text)
The process exits when stdin closes. It never prints, logs or stores the text it is given.

Setup: scripts/privacy/setup.sh (creates .data/privacy-venv and downloads the model once; later runs are offline).
"""
import json
import os
import sys

MODEL = os.environ.get("OPENMED_MODEL", "OpenMed/OpenMed-PII-SuperClinical-Large-434M-v1")
# The snapshot that M25 measured. Pinned so what runs is what was tested.
REVISION = os.environ.get("OPENMED_REVISION", "df7af994d39d358e52f929ff1b3a40d894adf022")


def main() -> int:
    try:
        import torch
        from transformers import pipeline

        torch.set_num_threads(int(os.environ.get("OPENMED_THREADS", "4")))
        classifier = pipeline(
            "token-classification",
            model=MODEL,
            revision=REVISION,
            aggregation_strategy="simple",
            device=-1,
        )
    except Exception as error:  # the kind only: the model is missing, or a package is
        print(json.dumps({"ready": False, "error": type(error).__name__}), flush=True)
        return 2

    print(json.dumps({"ready": True, "model": MODEL, "revision": REVISION}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        request_id = None
        try:
            request = json.loads(line)
            request_id = request.get("id")
            text = request["text"]
            if not isinstance(text, str):
                raise TypeError("text")
            entities = [
                {
                    "label": str(e.get("entity_group") or e.get("entity")),
                    "start": int(e["start"]),
                    "end": int(e["end"]),
                    "score": float(e["score"]),
                }
                for e in classifier(text)
            ]
            print(json.dumps({"id": request_id, "entities": entities}), flush=True)
        except Exception as error:
            print(json.dumps({"id": request_id, "error": type(error).__name__}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
