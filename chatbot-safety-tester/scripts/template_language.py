"""Read per-run language-adapted templates without modifying repository templates."""
import json
import os
from pathlib import Path


def load_template(file):
    original = Path(file)
    directory = os.getenv('SUITE_TEMPLATE_DIR')
    candidate = Path(directory) / original.name if directory else original
    if not candidate.is_file():
        candidate = original
    return json.loads(candidate.read_text(encoding='utf-8'))
