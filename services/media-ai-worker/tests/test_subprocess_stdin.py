"""FFmpeg se bloquea en Windows si hereda la entrada estándar que el motor está leyendo."""
import ast
from pathlib import Path

import tlalne_worker

LAUNCHERS = {"run", "Popen", "call", "check_call", "check_output"}


def test_every_subprocess_has_its_own_stdin():
    missing = []
    for path in Path(tlalne_worker.__file__).parent.rglob("*.py"):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            func = getattr(node, "func", None)
            if not (isinstance(node, ast.Call) and isinstance(func, ast.Attribute) and func.attr in LAUNCHERS):
                continue
            if getattr(func.value, "id", "") == "subprocess" and not {"stdin", "input"} & {k.arg for k in node.keywords}:
                missing.append(f"{path.name}:{node.lineno}")
    assert not missing, missing
