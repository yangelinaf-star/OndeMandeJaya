
from flask import Flask, request, jsonify
from flask_cors import CORS
import sqlite3

from database import (
    initialize_database,
    get_connection
)

from pricing import calculate_price
from recognition import InvalidPhoto, MAX_PHOTO_BYTES, model_available, predict_photo


app = Flask(__name__)
CORS(app)

# Initialise DB on startup
with app.app_context():
    initialize_database()


# =========================
# HOME / TEST BACKEND
# =========================

@app.route("/", methods=["GET"])
def home():
    return jsonify({
        "message": "PadangScan AI Backend is Running!",
        "status": "success"
    })


# =========================
# GET ALL MENU
# =========================

@app.route("/api/menu", methods=["GET"])
def get_menu():
    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT * FROM menu WHERE is_active = 1 ORDER BY name")

    menus = [dict(row) for row in cursor.fetchall()]

    conn.close()

    return jsonify(menus)


# =========================
# ADD NEW MENU
# =========================

@app.route("/api/menu", methods=["POST"])
def add_menu():
    data = request.get_json(silent=True) or {}

    name = data.get("name")
    price = data.get("price")

    if not isinstance(name, str) or not name.strip():
        return jsonify({"error": "Nama makanan wajib diisi"}), 400

    if type(price) is not int or price < 0:
        return jsonify({"error": "Harga harus berupa angka positif"}), 400

    conn = get_connection()

    try:
        cursor = conn.cursor()

        cursor.execute("""
            INSERT INTO menu (name, price)
            VALUES (?, ?)
        """, (name.strip(), price))

        conn.commit()

        return jsonify({
            "message": "Menu berhasil ditambahkan"
        }), 201

    except sqlite3.IntegrityError:
        return jsonify({
            "error": "Nama makanan sudah tersedia"
        }), 409

    finally:
        conn.close()


# =========================
# UPDATE FOOD PRICE
# =========================

@app.route("/api/menu/<int:menu_id>", methods=["PUT"])
def update_menu(menu_id):
    data = request.get_json(silent=True) or {}

    price = data.get("price")

    if type(price) is not int or price < 0:
        return jsonify({"error": "Harga tidak valid"}), 400

    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("""
        UPDATE menu
        SET price = ?
        WHERE id = ?
    """, (price, menu_id))

    conn.commit()

    updated = cursor.rowcount
    conn.close()

    if updated == 0:
        return jsonify({"error": "Menu tidak ditemukan"}), 404

    return jsonify({
        "message": "Harga berhasil diperbarui"
    })


# =========================
# CALCULATE FOOD PRICE
# =========================

@app.route("/api/calculate", methods=["POST"])
def calculate():
    data = request.get_json(silent=True) or {}
    items = data.get("items")

    if not isinstance(items, list) or not items:
        return jsonify({
            "error": "Daftar makanan tidak boleh kosong"
        }), 400

    try:
        result = calculate_price(items)

        return jsonify({
            "message": "Harga berhasil dihitung",
            **result
        })

    except ValueError as error:
        return jsonify({
            "error": str(error)
        }), 400


# =========================
# CHECKOUT AND SAVE TRANSACTION
# =========================

@app.route("/api/checkout", methods=["POST"])
def checkout():
    data = request.get_json(silent=True) or {}
    items = data.get("items")

    if not isinstance(items, list) or not items:
        return jsonify({
            "error": "Tidak ada makanan untuk checkout"
        }), 400

    try:
        result = calculate_price(items)

        conn = get_connection()
        cursor = conn.cursor()

        cursor.execute("""
            INSERT INTO transactions (total_price)
            VALUES (?)
        """, (result["total"],))

        transaction_id = cursor.lastrowid

        for item in result["items"]:
            cursor.execute("""
                INSERT INTO transaction_items
                (transaction_id, menu_id, quantity, subtotal)
                VALUES (?, ?, ?, ?)
            """, (
                transaction_id,
                item["menu_id"],
                item["quantity"],
                item["subtotal"]
            ))

        conn.commit()
        conn.close()

        return jsonify({
            "message": "Transaksi berhasil disimpan",
            "transaction_id": transaction_id,
            "items": result["items"],
            "total": result["total"]
        }), 201

    except ValueError as error:
        return jsonify({"error": str(error)}), 400


# =========================
# PHOTO RECOGNITION
# =========================

@app.get("/api/recognize")
def recognition_status():
    return jsonify({"available": model_available()})


@app.post("/api/recognize")
def recognize():
    too_large = "Ukuran foto maksimal 8 MB."
    if request.content_length is not None and request.content_length > MAX_PHOTO_BYTES:
        return jsonify({"error": too_large}), 413

    photo = request.stream.read(MAX_PHOTO_BYTES + 1)
    if len(photo) > MAX_PHOTO_BYTES:
        return jsonify({"error": too_large}), 413
    if not photo:
        return jsonify({"error": "Pilih foto JPG, PNG, atau WebP."}), 400
    if not model_available():
        return jsonify({"error": "Model AI belum tersedia di server."}), 503

    try:
        return jsonify({"detections": predict_photo(photo)})
    except InvalidPhoto as error:
        return jsonify({"error": str(error)}), 400
    except Exception:
        app.logger.exception("Photo recognition failed")
        return jsonify({"error": "Model AI gagal memindai foto. Coba lagi atau pilih menu secara manual."}), 503


@app.route("/api/mock-recognize", methods=["POST"])
def mock_recognize():
    """
    Demo-mode recognition endpoint used by the frontend when no AI model is set.
    Receives ?sample=<dish name> and returns { "dishId": <id> } so the frontend
    can look up the dish in the live menu.
    """
    sample_name = request.args.get("sample", "").strip()

    if not sample_name:
        return jsonify({"dishId": None})

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT id FROM menu WHERE name = ? AND is_active = 1",
        (sample_name,)
    )
    row = cursor.fetchone()
    conn.close()

    return jsonify({"dishId": row["id"] if row else None})


# =========================
# GET TRANSACTION HISTORY
# =========================

@app.route("/api/transactions", methods=["GET"])
def get_transactions():
    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("""
        SELECT * FROM transactions
        ORDER BY created_at DESC
    """)

    transactions = [
        dict(row) for row in cursor.fetchall()
    ]

    conn.close()

    return jsonify(transactions)


# =========================
# RUN SERVER
# =========================

if __name__ == "__main__":
    app.run(debug=False)
