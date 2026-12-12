#!/usr/bin/env python3
"""Convenience CLI entrypoint for running the evaluation suite locally."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from backend.evaluator import main

if __name__ == "__main__":
    main()
