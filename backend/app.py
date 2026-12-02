"""Flask backend application for PadangScan AI."""

from __future__ import annotations

import json
import logging
import sqlite3
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory
from flask_cors import CORS
from werkzeug.utils import secure_filename

from config import MAX_UPLOAD_BYTES, PROJECT_ROOT, get_cors_origins
from database import fetch_active_menus, get_connection, initialize_database
from detection import (
    DetectionValidationError,
    ModelNotAvailableError,
    get_model_status,
    predict_image_bytes,
    validate_detections_payload,
)
from food_mapping import find_missing_menu_targets
from pricing import calculate_detection_pricing, calculate_price

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("padangscan")


def create_app(db_path: Path | str | None = None, init_db: bool = True) -> Flask:
    """Create and configure the PadangScan AI Flask application."""
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES
    app.config["DB_PATH"] = db_path

    CORS(app, resources={r"/api/*": {"origins": get_cors_origins()}})

    if init_db:
        try:
            initialize_database(db_path)
        except sqlite3.Error:
            logger.exception("Gagal menginisialisasi database saat startup.")

    def _get_db():
        return get_connection(app.config.get("DB_PATH"))

    # =========================
    # HOME / HEALTH CHECK
    # =========================

    @app.route("/", methods=["GET"])
    def home():
        model_info = get_model_status()
        return jsonify(
            {
                "message": "PadangScan AI Backend is Running!",
                "status": "success",
                "model_ready": model_info["model_ready"],
            }
        )

    # =========================
    # FRONTEND STATIC SERVING
    # =========================

    frontend_dir = PROJECT_ROOT / "frontend"

    @app.route("/ui", methods=["GET"])
    @app.route("/ui/", methods=["GET"])
    def serve_frontend_index():
        if not (frontend_dir / "index.html").exists():
            return jsonify({"error": "Frontend belum tersedia."}), 404
        return send_from_directory(str(frontend_dir), "index.html")

    @app.route("/ui/<path:filename>", methods=["GET"])
    def serve_frontend_asset(filename: str):
        if not frontend_dir.exists():
            return jsonify({"error": "Frontend belum tersedia."}), 404
        return send_from_directory(str(frontend_dir), filename)

    # =========================
    # MENU ENDPOINTS
    # =========================

    @app.route("/api/menu", methods=["GET"])
    def get_menu():
        conn = _get_db()
        try:
            menus = fetch_active_menus(conn)
            return jsonify(menus)
        finally:
            conn.close()

    @app.route("/api/menu", methods=["POST"])
    def add_menu():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"error": "Format JSON tidak valid."}), 400

        name = data.get("name")
        price = data.get("price")

        if not isinstance(name, str) or not name.strip():
            return jsonify({"error": "Nama makanan wajib diisi."}), 400

        if isinstance(price, bool) or not isinstance(price, int) or price < 0:
            return jsonify({"error": "Harga harus berupa angka bulat positif."}), 400

        conn = _get_db()
        try:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO menu (name, price, is_active)
                VALUES (?, ?, 1)
                """,
                (name.strip(), price),
            )
            conn.commit()
            return jsonify(
                {
                    "message": "Menu berhasil ditambahkan.",
                    "id": cursor.lastrowid,
                }
            ), 201
        except sqlite3.IntegrityError:
            return jsonify({"error": "Nama makanan sudah tersedia."}), 409
        finally:
            conn.close()

    @app.route("/api/menu/<int:menu_id>", methods=["PUT"])
    def update_menu(menu_id: int):
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"error": "Format JSON tidak valid."}), 400

        price = data.get("price")
        if isinstance(price, bool) or not isinstance(price, int) or price < 0:
            return jsonify({"error": "Harga tidak valid."}), 400

        conn = _get_db()
        try:
            cursor = conn.cursor()
            cursor.execute(
                """
                UPDATE menu
                SET price = ?
                WHERE id = ?
                """,
                (price, menu_id),
            )
            conn.commit()
            updated = cursor.rowcount
        finally:
            conn.close()

        if updated == 0:
            return jsonify({"error": "Menu tidak ditemukan."}), 404

        return jsonify({"message": "Harga berhasil diperbarui."})

    # =========================
    # AI DETECTION & PRICING
    # =========================

    @app.route("/api/detect/status", methods=["GET"])
    def detect_status():
        status_info = get_model_status()
        missing_targets: dict[str, list[str]] = {}
        conn = _get_db()
        try:
            active_names = {row["name"] for row in fetch_active_menus(conn)}
            missing_targets = find_missing_menu_targets(active_names)
        finally:
            conn.close()

        return jsonify(
            {
                "status": "success",
                **status_info,
                "missing_menu_targets": missing_targets,
            }
        )

    @app.route("/api/detect", methods=["POST"])
    def detect_food():
        content_type = (request.content_type or "").lower()

        # Mode 1: Upload gambar untuk inferensi YOLO11n-seg
        if "multipart/form-data" in content_type or request.files:
            uploaded = request.files.get("image") or request.files.get("file")
            if uploaded is None or not uploaded.filename:
                return jsonify(
                    {"error": "File gambar wajib dikirim pada field 'image'."}
                ), 400

            safe_name = secure_filename(uploaded.filename)
            if not safe_name:
                return jsonify({"error": "Nama file gambar tidak valid."}), 400

            raw_threshold = request.form.get("confidence_threshold")
            threshold_val = None
            if raw_threshold not in (None, ""):
                try:
                    threshold_val = float(raw_threshold)
                except ValueError:
                    return jsonify(
                        {"error": "confidence_threshold harus berupa angka."}
                    ), 400

            selected_menus = None
            raw_selected = request.form.get("selected_menus")
            if raw_selected:
                try:
                    selected_menus = json.loads(raw_selected)
                except json.JSONDecodeError:
                    return jsonify(
                        {"error": "Format JSON selected_menus tidak valid."}
                    ), 400

            image_bytes = uploaded.read()
            inference = predict_image_bytes(
                image_bytes=image_bytes,
                filename=safe_name,
                threshold=threshold_val,
                include_preview=True,
            )
            validated = validate_detections_payload(
                {"detections": inference["detections"]},
                threshold=threshold_val,
            )
            pricing_result = calculate_detection_pricing(
                validated,
                selected_menus=selected_menus,
                db_path=app.config.get("DB_PATH"),
            )
            return jsonify(
                {
                    **pricing_result,
                    "source": "yolo_image",
                    "threshold_used": validated["threshold_used"],
                    "has_segmentation_masks": inference["has_segmentation_masks"],
                    "annotated_image": inference["annotated_image"],
                }
            )

        # Mode 2: Payload JSON hasil deteksi AI
        data = request.get_json(silent=True)
        if data is None:
            return jsonify(
                {"error": "Body request harus berupa JSON valid atau multipart file gambar."}
            ), 400

        threshold_val = data.get("confidence_threshold") if isinstance(data, dict) else None
        selected_menus = data.get("selected_menus") if isinstance(data, dict) else None

        validated = validate_detections_payload(data, threshold=threshold_val)
        pricing_result = calculate_detection_pricing(
            validated,
            selected_menus=selected_menus,
            db_path=app.config.get("DB_PATH"),
        )
        return jsonify(
            {
                **pricing_result,
                "source": "json_detections",
                "threshold_used": validated["threshold_used"],
            }
        )

    # =========================
    # CALCULATE & CHECKOUT
    # =========================

    @app.route("/api/calculate", methods=["POST"])
    def calculate():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"error": "Format JSON tidak valid."}), 400

        items = data.get("items")
        try:
            result = calculate_price(items, db_path=app.config.get("DB_PATH"))
            return jsonify({"message": "Harga berhasil dihitung", **result})
        except ValueError as error:
            return jsonify({"error": str(error)}), 400

    @app.route("/api/checkout", methods=["POST"])
    def checkout():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return jsonify({"error": "Format JSON tidak valid."}), 400

        items = data.get("items")
        try:
            result = calculate_price(items, db_path=app.config.get("DB_PATH"))
        except ValueError as error:
            return jsonify({"error": str(error)}), 400

        conn = _get_db()
        try:
            cursor = conn.cursor()
            cursor.execute(
                """
                INSERT INTO transactions (total_price)
                VALUES (?)
                """,
                (result["total_price"],),
            )
            transaction_id = cursor.lastrowid

            for item in result["items"]:
                cursor.execute(
                    """
                    INSERT INTO transaction_items
                    (transaction_id, menu_id, quantity, subtotal)
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        transaction_id,
                        item["menu_id"],
                        item["quantity"],
                        item["subtotal"],
                    ),
                )

            conn.commit()
            return jsonify(
                {
                    "message": "Transaksi berhasil disimpan.",
                    "transaction_id": transaction_id,
                    "items": result["items"],
                    "total": result["total"],
                    "total_price": result["total_price"],
                }
            ), 201
        except sqlite3.Error:
            conn.rollback()
            raise
        finally:
            conn.close()

    @app.route("/api/transactions", methods=["GET"])
    def get_transactions():
        conn = _get_db()
        try:
            rows = conn.execute(
                """
                SELECT
                    t.id,
                    t.total_price,
                    t.created_at,
                    COALESCE(SUM(ti.quantity), 0) AS total_items
                FROM transactions t
                LEFT JOIN transaction_items ti ON ti.transaction_id = t.id
                GROUP BY t.id
                ORDER BY t.id DESC
                """
            ).fetchall()
            return jsonify([dict(row) for row in rows])
        finally:
            conn.close()

    # =========================
    # ERROR HANDLERS
    # =========================

    @app.errorhandler(DetectionValidationError)
    def handle_detection_validation_error(error):
        return jsonify({"error": str(error)}), 400

    @app.errorhandler(ModelNotAvailableError)
    def handle_model_not_available(error):
        return jsonify({"error": str(error), "model_ready": False}), 503

    @app.errorhandler(413)
    def handle_file_too_large(_error):
        max_mb = MAX_UPLOAD_BYTES // (1024 * 1024)
        return jsonify(
            {"error": f"Ukuran upload melebihi batas maksimum {max_mb} MB."}
        ), 413

    @app.errorhandler(sqlite3.Error)
    def handle_database_error(error):
        logger.exception("Kesalahan database SQLite: %s", error)
        return jsonify(
            {"error": "Terjadi gangguan pada layanan database."}
        ), 503

    @app.errorhandler(Exception)
    def handle_unexpected_error(error):
        logger.exception("Kesalahan internal server: %s", error)
        return jsonify(
            {"error": "Terjadi kesalahan internal pada server."}
        ), 500

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
