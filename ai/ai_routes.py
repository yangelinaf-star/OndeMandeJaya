
from flask import Blueprint, request, jsonify
from PIL import Image, UnidentifiedImageError
from io import BytesIO

from ai_inference import predict_food

ai_bp = Blueprint("ai", __name__)


@ai_bp.route("/api/predict", methods=["POST"])
def predict():
    # Periksa apakah gambar dikirim
    if "image" not in request.files:
        return jsonify({
            "success": False,
            "message": "Gambar tidak ditemukan"
        }), 400

    file = request.files["image"]

    if not file.filename:
        return jsonify({
            "success": False,
            "message": "File belum dipilih"
        }), 400

    try:
        image = Image.open(
            BytesIO(file.read())
        ).convert("RGB")

        result = predict_food(image)

        return jsonify(result), 200

    except UnidentifiedImageError:
        return jsonify({
            "success": False,
            "message": "File bukan gambar yang valid"
        }), 400

    except Exception:
        return jsonify({
            "success": False,
            "message": "Terjadi kesalahan saat memproses gambar"
        }), 500
