from __future__ import annotations

import os
import sys

# Vercel's Python builder treats this file as a top-level entrypoint with
# api/ as the source dir, so the project root must be added to sys.path
# before importing the twiggy_backend package (otherwise:
# ModuleNotFoundError: No module named 'twiggy_backend' -> 502).
_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from twiggy_backend.main import app

__all__ = ["app"]
