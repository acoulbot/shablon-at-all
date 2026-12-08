#!/usr/bin/env python3
"""Create a consistent SQLite snapshot and scrub customer/admin secrets for staging."""
from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path


TABLE_UPDATES: dict[str, dict[str, str]] = {
    "Admin": {
        "username": "'staging-disabled-' || replace(id, '-', '')",
        "password": "'!disabled-on-staging!'",
    },
    "User": {
        "email": "'stage-' || replace(id, '-', '') || '@example.invalid'",
        "password": "'!disabled-on-staging!'",
        "name": "'Тестовый'",
        "lastName": "'Покупатель'",
        "phone": "''",
        "address": "''",
        "zipCode": "''",
        "region": "''",
        "city": "''",
        "street": "''",
        "building": "''",
        "apartment": "''",
        "resetToken": "NULL",
        "resetExpires": "NULL",
    },
    "Order": {
        "name": "'Тестовый покупатель'",
        "phone": "'70000000000'",
        "email": "'qa-' || replace(id, '-', '') || '@example.invalid'",
        "address": "''",
        "comment": "'Данные клиента обезличены для staging'",
        "trackNumber": "''",
        "trackUrl": "''",
    },
    "QuickOrder": {
        "name": "'Тестовый покупатель'",
        "phone": "'70000000000'",
        "email": "'qa-' || replace(id, '-', '') || '@example.invalid'",
    },
    "CallbackRequest": {
        "name": "'Тестовый покупатель'",
        "phone": "'70000000000'",
    },
    "Message": {
        "text": "'[сообщение обезличено для staging]'",
    },
    "Review": {
        "text": "'Тестовый отзыв (исходный текст обезличен)'",
    },
    "PageView": {
        "visitorId": "'staging-' || replace(id, '-', '')",
    },
}

DELETE_TABLES = ("EmailVerification", "DeliveryOutbox")


def table_exists(connection: sqlite3.Connection, table: str) -> bool:
    row = connection.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
    ).fetchone()
    return row is not None


def columns_for(connection: sqlite3.Connection, table: str) -> set[str]:
    return {row[1] for row in connection.execute(f'PRAGMA table_info("{table}")')}


def anonymize(connection: sqlite3.Connection) -> dict[str, int]:
    changed: dict[str, int] = {}
    connection.execute("BEGIN IMMEDIATE")
    try:
        for table, assignments in TABLE_UPDATES.items():
            if not table_exists(connection, table):
                continue
            columns = columns_for(connection, table)
            applicable = [(column, expression) for column, expression in assignments.items() if column in columns]
            if not applicable:
                continue
            set_clause = ", ".join(f'"{column}" = {expression}' for column, expression in applicable)
            cursor = connection.execute(f'UPDATE "{table}" SET {set_clause}')
            changed[table] = cursor.rowcount

        for table in DELETE_TABLES:
            if table_exists(connection, table):
                cursor = connection.execute(f'DELETE FROM "{table}"')
                changed[f"{table} (deleted)"] = cursor.rowcount

        connection.commit()
    except Exception:
        connection.rollback()
        raise
    return changed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-db", required=True, type=Path, help="Production SQLite DB file (read-only source)")
    parser.add_argument("--target-db", required=True, type=Path, help="New staging DB file; must not already exist")
    parser.add_argument("--source-uploads", type=Path, help="Optional public/uploads directory to copy as sanitized raster images")
    parser.add_argument("--target-uploads", type=Path, help="Destination public/uploads directory; must not already exist")
    args = parser.parse_args()

    source = args.source_db.expanduser().resolve()
    target = args.target_db.expanduser().resolve()
    if bool(args.source_uploads) != bool(args.target_uploads):
        print("ERROR: --source-uploads and --target-uploads must be supplied together", file=sys.stderr)
        return 2
    if not source.is_file():
        print(f"ERROR: source DB does not exist: {source}", file=sys.stderr)
        return 2
    if source == target:
        print("ERROR: source and target DB paths must differ", file=sys.stderr)
        return 2
    if target.exists():
        print(f"ERROR: target already exists; refusing to overwrite: {target}", file=sys.stderr)
        return 2

    target.parent.mkdir(parents=True, exist_ok=True)
    source_uri = f"file:{source.as_posix()}?mode=ro"
    source_connection = sqlite3.connect(source_uri, uri=True, timeout=30)
    target_connection = sqlite3.connect(target, timeout=30)
    try:
        # SQLite's backup API produces a consistent snapshot even when the source DB is live/WAL-backed.
        source_connection.backup(target_connection)
    finally:
        source_connection.close()
        target_connection.close()

    staging_connection = sqlite3.connect(target, timeout=30)
    try:
        counts = anonymize(staging_connection)
        integrity = staging_connection.execute("PRAGMA integrity_check").fetchone()[0]
        if integrity != "ok":
            raise RuntimeError(f"SQLite integrity_check failed: {integrity}")
        tables = {
            name: staging_connection.execute(f'SELECT COUNT(*) FROM "{name}"').fetchone()[0]
            for (name,) in staging_connection.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
            )
        }
    finally:
        staging_connection.close()

    print("STAGING SNAPSHOT CREATED")
    print(f"Source: {source}")
    print(f"Target: {target}")
    print("Privacy sanitization: applied")
    print("SQLite integrity_check: ok")
    print("Anonymized rows:")
    for table, count in sorted(counts.items()):
        print(f"  {table}: {count}")
    print("Retained table row counts (no record contents):")
    for table, count in sorted(tables.items()):
        print(f"  {table}: {count}")
    if args.source_uploads or args.target_uploads:
        if not args.source_uploads or not args.target_uploads:
            raise RuntimeError("Both --source-uploads and --target-uploads must be supplied together")
        source_uploads = args.source_uploads.expanduser().resolve()
        target_uploads = args.target_uploads.expanduser().resolve()
        if not source_uploads.is_dir():
            raise RuntimeError(f"Source uploads directory does not exist: {source_uploads}")
        if target_uploads.exists():
            if not target_uploads.is_dir():
                raise RuntimeError(f"Target uploads path is not a directory: {target_uploads}")
            existing_files = [item for item in target_uploads.iterdir() if item.name != ".gitkeep"]
            if existing_files:
                raise RuntimeError(f"Target uploads directory is not empty: {target_uploads}")
            gitkeep = target_uploads / ".gitkeep"
            if gitkeep.exists():
                gitkeep.unlink()
        else:
            target_uploads.mkdir(parents=True, exist_ok=False)
        try:
            from PIL import Image, ImageOps
        except ImportError as error:
            raise RuntimeError("Pillow is required to copy image uploads while stripping EXIF/metadata") from error

        supported = {".jpg", ".jpeg", ".png", ".webp"}
        copied = 0
        skipped = 0
        for image_path in source_uploads.rglob("*"):
            if not image_path.is_file():
                continue
            if image_path.suffix.lower() not in supported:
                skipped += 1
                continue
            relative = image_path.relative_to(source_uploads)
            destination = target_uploads / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(image_path) as source_image:
                image = ImageOps.exif_transpose(source_image)
                if image_path.suffix.lower() in {".jpg", ".jpeg"}:
                    image = image.convert("RGB")
                    image.save(destination, format="JPEG", quality=90, optimize=True)
                elif image_path.suffix.lower() == ".png":
                    if image.mode not in {"RGB", "RGBA", "L", "LA", "P"}:
                        image = image.convert("RGBA")
                    image.save(destination, format="PNG", optimize=True)
                else:
                    image.save(destination, format="WEBP", quality=90, method=5)
            copied += 1
        print(f"Sanitized uploads copied: {copied}; non-raster/unsupported files skipped: {skipped}")

    print("NOTE: Admin accounts are disabled. Create a new staging-only admin after migrations.")
    print("NOTE: DeliveryOutbox and EmailVerification rows were deleted to prevent replay of production events/codes.")
    print("NOTE: Customer names, contact data, addresses, order comments, free-text messages, review text and visitor IDs were anonymized.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
