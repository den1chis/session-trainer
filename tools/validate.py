#!/usr/bin/env python3
"""Проверка файлов с вопросами: python3 tools/validate.py [data/файл.json ...]

Без аргументов проверяет все предметы из data/subjects.json.
Сообщает об ошибках формата, дубликатах, спорных вопросах и ответах от ИИ.
"""
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"


def check(path: Path) -> int:
    errors = 0
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        print(f"[{path.name}] не читается как JSON: {e}")
        return 1
    qs = data.get("questions")
    if not isinstance(qs, list):
        print(f"[{path.name}] нет массива questions")
        return 1
    seen = {}
    topics = Counter()
    ai = disputed = 0
    for i, q in enumerate(qs, 1):
        where = f"[{path.name} #{i}]"
        text = (q.get("q") or "").strip()
        opts = q.get("options")
        ans = q.get("answer")
        if not text:
            print(f"{where} пустой текст вопроса"); errors += 1; continue
        if not isinstance(opts, list) or len(opts) != 5:
            print(f"{where} вариантов не 5: {len(opts) if isinstance(opts, list) else opts!r}"); errors += 1
        if not isinstance(ans, int) or not isinstance(opts, list) or not 0 <= ans < len(opts):
            print(f"{where} неверный answer: {ans!r}"); errors += 1
        if isinstance(opts, list) and len({str(o).strip().lower() for o in opts}) != len(opts):
            print(f"{where} повторяются варианты ответа"); errors += 1
        if q.get("rk") not in (1, 2, None):
            print(f"{where} rk должен быть 1, 2 или null"); errors += 1
        key = (text.lower(), tuple(sorted(str(o).strip().lower() for o in (opts or []))))
        if key in seen:
            print(f"{where} дубликат вопроса #{seen[key]}"); errors += 1
        else:
            seen[key] = i
        topics[q.get("topic") or "Без темы"] += 1
        ai += q.get("answer_source") == "claude"
        disputed += bool(q.get("disputed"))
    print(f"{path.name}: вопросов {len(qs)}, тем {len(topics)}, ответ от ИИ {ai}, спорных {disputed}, ошибок {errors}")
    for t, n in topics.most_common():
        print(f"    {n:4d}  {t}")
    return errors


def main() -> None:
    if len(sys.argv) > 1:
        files = [Path(a) for a in sys.argv[1:]]
    else:
        subjects = json.loads((DATA / "subjects.json").read_text(encoding="utf-8"))
        files = [DATA / s["file"] for s in subjects]
    total = sum(check(f) for f in files)
    sys.exit(1 if total else 0)


if __name__ == "__main__":
    main()
