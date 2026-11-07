#!/usr/bin/env python3
"""Build the server-searchable NSDL semantic corpus.

The script reads the scraper output without modifying it, extracts a distributed
sample of page-aware passages from each PDF, embeds the passages with the same
MiniLM model used by the browser, and writes a compact quantized index.
"""

from __future__ import annotations

import base64
import csv
import json
import os
import re
from collections import defaultdict
from pathlib import Path
from typing import Iterable

import numpy as np
import pdfplumber
from sentence_transformers import SentenceTransformer


PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_DUMP = PROJECT_ROOT.parent / "NSDL_Scraper" / "nsdl_dump"
SOURCE_ROOT = Path(os.environ.get("NSDL_DUMP_DIR", DEFAULT_DUMP)).expanduser()
PUBLIC_OUTPUT_DIR = PROJECT_ROOT / "public" / "data"
PRIVATE_OUTPUT_DIR = PROJECT_ROOT / "data"
MODEL_NAME = os.environ.get("EMBEDDING_MODEL", "all-MiniLM-L6-v2")
MAX_PAGES_PER_BOOK = int(os.environ.get("MAX_PAGES_PER_BOOK", "8"))
MAX_CHUNKS_PER_PAGE = int(os.environ.get("MAX_CHUNKS_PER_PAGE", "2"))
TARGET_WORDS = int(os.environ.get("TARGET_WORDS", "155"))
OVERLAP_WORDS = int(os.environ.get("OVERLAP_WORDS", "32"))
MIN_WORDS = int(os.environ.get("MIN_WORDS", "48"))
BATCH_SIZE = int(os.environ.get("EMBED_BATCH_SIZE", "64"))
NON_SUBJECT_SECTIONS = re.compile(
    r"untitled|copyright|overview|metadata|lectures|presentations|presentations and lecture notes"
    r"|lectures & presentations|e-books|supplementary collection|mit open courseware"
    r"|bookboon\.com - free e-books|niscair goldenjubilee collection|agriculture free e-books",
    re.IGNORECASE,
)


def clean_title(value: str) -> str:
    return re.sub(r"^NSDL at NIScPR:\s*", "", value or "Untitled").strip()


def clean_text(value: str) -> str:
    value = value.replace("\x00", " ")
    value = re.sub(r"(?m)^\s*\d{1,4}\s*$", " ", value)
    value = re.sub(r"-\s*\n\s*", "", value)
    value = re.sub(r"\s+", " ", value)
    return value.strip()


def choose_page_indices(page_count: int, target: int) -> list[int]:
    if page_count <= target:
        return list(range(page_count))
    anchors = {0, 1, page_count - 1}
    slots = max(1, target - len(anchors))
    for index in range(1, slots + 1):
        anchors.add(round(index * (page_count - 1) / (slots + 1)))
    if len(anchors) < target:
        for index in range(page_count):
            anchors.add(index)
            if len(anchors) >= target:
                break
    return sorted(anchors)[:target]


def word_chunks(text: str) -> list[str]:
    words = text.split()
    if len(words) < MIN_WORDS:
        return []
    if len(words) <= TARGET_WORDS + 35:
        return [" ".join(words)]

    chunks: list[str] = []
    step = max(1, TARGET_WORDS - OVERLAP_WORDS)
    for start in range(0, len(words), step):
        part = words[start : start + TARGET_WORDS]
        if len(part) < MIN_WORDS:
            break
        chunks.append(" ".join(part))
    if len(chunks) <= MAX_CHUNKS_PER_PAGE:
        return chunks

    # Preserve the beginning and a later passage from long pages.
    chosen = [chunks[0]]
    if MAX_CHUNKS_PER_PAGE > 1:
        chosen.append(chunks[len(chunks) // 2])
    return chosen[:MAX_CHUNKS_PER_PAGE]


def first_value(row: dict[str, str], key: str) -> str:
    return (row.get(key) or "").strip()


def read_catalog() -> tuple[list[dict], dict[str, list[dict[str, str]]]]:
    metadata_path = SOURCE_ROOT / "metadata.csv"
    if not metadata_path.exists():
        raise FileNotFoundError(f"NSDL metadata not found: {metadata_path}")

    with metadata_path.open(encoding="utf-8", errors="replace", newline="") as handle:
        rows = list(csv.DictReader(handle))

    grouped: dict[str, list[dict[str, str]]] = defaultdict(list)
    for row in rows:
        grouped[row["handle"]].append(row)

    catalog: list[dict] = []
    for handle, book_rows in sorted(grouped.items()):
        primary = next(
            (
                row
                for row in book_rows
                if Path(row.get("local_path", "")).suffix.lower() == ".pdf"
            ),
            book_rows[0],
        )
        available_files = [
            row
            for row in book_rows
            if row.get("file_url") and not row.get("download_status", "").startswith("error")
        ]
        catalog.append(
            {
                "id": handle.rsplit("/", 1)[-1],
                "handle": handle,
                "title": clean_title(primary.get("title", "")),
                "author": first_value(primary, "Authors") or "Author not listed",
                "collection": first_value(primary, "Appears in Collections") or "NSDL collection",
                "keywords": first_value(primary, "Keywords"),
                "date": first_value(primary, "Issue Date"),
                "description": first_value(primary, "Description") or first_value(primary, "Abstract"),
                "officialUrl": primary.get("item_url", "").replace("nsdl.niscair.res.in", "nsdl.niscpr.res.in"),
                "fileUrl": primary.get("file_url", "").replace("nsdl.niscair.res.in", "nsdl.niscpr.res.in"),
                "availability": "Available online" if available_files else "Official record",
                "fileCount": len(available_files),
            }
        )
    return catalog, grouped


def extract_chunks(catalog: list[dict], grouped: dict[str, list[dict[str, str]]]) -> list[dict]:
    chunks: list[dict] = []
    total = len(catalog)
    for book_number, book in enumerate(catalog, start=1):
        rows = grouped[book["handle"]]
        pdf_row = next(
            (
                row
                for row in rows
                if Path(row.get("local_path", "")).suffix.lower() == ".pdf"
                and (SOURCE_ROOT / row.get("local_path", "")).exists()
            ),
            None,
        )
        if not pdf_row:
            continue

        pdf_path = SOURCE_ROOT / pdf_row["local_path"]
        try:
            with pdfplumber.open(pdf_path) as pdf:
                page_indices = choose_page_indices(len(pdf.pages), MAX_PAGES_PER_BOOK)
                for page_index in page_indices:
                    try:
                        page_text = clean_text(
                            pdf.pages[page_index].extract_text(x_tolerance=2) or ""
                        )
                    except Exception:
                        continue
                    for local_index, text in enumerate(word_chunks(page_text)):
                        chunks.append(
                            {
                                "id": f"{book['id']}-p{page_index + 1}-c{local_index + 1}",
                                "bookId": book["id"],
                                "title": book["title"],
                                "author": book["author"],
                                "collection": book["collection"],
                                "keywords": book["keywords"],
                                "page": page_index + 1,
                                "text": text,
                                "officialUrl": book["officialUrl"],
                                "fileUrl": book["fileUrl"],
                                "availability": book["availability"],
                            }
                        )
        except Exception as error:
            print(f"[{book_number:03}/{total}] skipped {pdf_path.name}: {error}")
            continue

        if book_number % 25 == 0 or book_number == total:
            print(f"[{book_number:03}/{total}] extracted {len(chunks):,} chunks")
    return chunks


def embedding_input(chunk: dict) -> str:
    metadata = ". ".join(
        value
        for value in (
            chunk["title"],
            chunk["author"],
            chunk["collection"],
            chunk["keywords"],
        )
        if value
    )
    return f"{metadata}. {chunk['text']}"


def encode_chunks(chunks: list[dict]) -> None:
    print(f"Loading embedding model: {MODEL_NAME}")
    model = SentenceTransformer(MODEL_NAME, local_files_only=True)
    inputs = [embedding_input(chunk) for chunk in chunks]
    vectors = model.encode(
        inputs,
        batch_size=BATCH_SIZE,
        normalize_embeddings=True,
        convert_to_numpy=True,
        show_progress_bar=True,
    )
    quantized = np.rint(vectors * 127).clip(-127, 127).astype(np.int8)
    for chunk, vector in zip(chunks, quantized, strict=True):
        chunk["vector"] = base64.b64encode(vector.tobytes()).decode("ascii")


def write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, separators=(",", ":"))
    print(f"Wrote {path.relative_to(PROJECT_ROOT)} ({path.stat().st_size / 1_000_000:.2f} MB)")


def main() -> None:
    print(f"Reading NSDL corpus from {SOURCE_ROOT}")
    catalog, grouped = read_catalog()
    chunks = extract_chunks(catalog, grouped)
    if not chunks:
        raise RuntimeError("No readable NSDL PDF chunks were extracted")
    encode_chunks(chunks)

    indexed_books = len({chunk["bookId"] for chunk in chunks})
    stats = {
        "records": len(catalog),
        "indexedBooks": indexed_books,
        "chunks": len(chunks),
        "embeddingModel": MODEL_NAME,
        "dimensions": 384,
        "quantization": "signed-int8/127",
    }
    write_json(PUBLIC_OUTPUT_DIR / "catalog.json", {"stats": stats, "books": catalog})
    write_json(PRIVATE_OUTPUT_DIR / "corpus.json", {"stats": stats, "chunks": chunks})
    # The loading screen lists these, so names that describe a format rather than a subject are left out.
    names = {re.sub(r"\s+", " ", chunk["collection"]).strip() for chunk in chunks}
    write_json(
        PROJECT_ROOT / "lib" / "sections.json",
        {
            "passages": stats["chunks"],
            "books": indexed_books,
            "sections": sorted(name for name in names if not NON_SUBJECT_SECTIONS.fullmatch(name)),
        },
    )
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
