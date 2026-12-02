"""AI inference adapter (YOLO11n-seg) and strict detection payload validation."""

from __future__ import annotations

import base64
import io
import math
import threading
from pathlib import Path
from typing import Any

from PIL import Image, ImageFile, UnidentifiedImageError

from config import (
    ALLOWED_IMAGE_EXTENSIONS,
    CONFIDENCE_THRESHOLD,
    LOW_CONFIDENCE_THRESHOLD,
    MAX_UPLOAD_BYTES,
    YOLO_IMAGE_SIZE,
    resolve_model_path,
)
from food_mapping import CLASS_NAMES, CLASS_SET

ImageFile.LOAD_TRUNCATED_IMAGES = False

_model_lock = threading.Lock()
_cached_model = None
_cached_model_path: str | None = None


class DetectionValidationError(ValueError):
    """Raised when detection JSON payload or uploaded image fails validation."""


class ModelNotAvailableError(RuntimeError):
    """Raised when model weights (best.pt) or AI runtime are unavailable."""


def get_model_status() -> dict[str, Any]:
    """Return current availability status and configuration for the YOLO model."""
    model_path = resolve_model_path()
    return {
        "model_ready": model_path.exists(),
        "model_path": str(model_path),
        "confidence_threshold": CONFIDENCE_THRESHOLD,
        "low_confidence_threshold": LOW_CONFIDENCE_THRESHOLD,
        "image_size": YOLO_IMAGE_SIZE,
        "supported_extensions": sorted(ALLOWED_IMAGE_EXTENSIONS),
        "classes": CLASS_NAMES,
    }


def _load_yolo_model():
    """Lazy-load and cache the YOLO11n-seg model from the resolved weights path."""
    global _cached_model, _cached_model_path

    model_path = resolve_model_path()
    if not model_path.exists():
        raise ModelNotAvailableError(
            f"File bobot model AI tidak ditemukan di '{model_path}'. "
            "Letakkan file best.pt dari AI Engineer ke folder model/best.pt "
            "atau kirim hasil deteksi JSON ke POST /api/detect."
        )

    resolved_str = str(model_path.resolve())
    with _model_lock:
        if _cached_model is not None and _cached_model_path == resolved_str:
            return _cached_model

        try:
            from ultralytics import YOLO
        except ImportError as exc:
            raise ModelNotAvailableError(
                "Library ultralytics belum terpasang pada environment Python ini."
            ) from exc

        _cached_model = YOLO(resolved_str)
        _cached_model_path = resolved_str
        return _cached_model


def validate_confidence_threshold(raw_threshold: Any) -> float:
    """Validate optional confidence threshold override in [0, 1]."""
    if raw_threshold is None:
        return CONFIDENCE_THRESHOLD
    if isinstance(raw_threshold, bool) or not isinstance(raw_threshold, (int, float)):
        raise DetectionValidationError("Threshold confidence harus berupa angka.")
    threshold = float(raw_threshold)
    if not math.isfinite(threshold) or threshold < 0.0 or threshold > 1.0:
        raise DetectionValidationError("Threshold confidence harus di antara 0 dan 1.")
    return threshold


def validate_detections_payload(
    payload: Any,
    threshold: float | None = None,
) -> dict[str, Any]:
    """Validate detection payload structure, class names, and finite confidence values."""
    if not isinstance(payload, dict):
        raise DetectionValidationError("Payload JSON harus berupa objek.")

    if "detections" not in payload:
        raise DetectionValidationError("Field 'detections' wajib disertakan.")

    raw_detections = payload.get("detections")
    if not isinstance(raw_detections, list):
        raise DetectionValidationError("Field 'detections' harus berupa list.")

    active_threshold = validate_confidence_threshold(threshold)
    accepted: list[dict[str, Any]] = []
    below_threshold: list[dict[str, Any]] = []

    for index, item in enumerate(raw_detections):
        if not isinstance(item, dict):
            raise DetectionValidationError(
                f"Deteksi pada indeks {index} harus berupa objek JSON."
            )

        # Notebook menggunakan 'class_name' pada bagian kontrak JSON dan 'class' pada batch CSV
        raw_class = item.get("class_name")
        if raw_class is None and "class" in item:
            raw_class = item.get("class")

        if not isinstance(raw_class, str) or not raw_class.strip():
            raise DetectionValidationError(
                f"Deteksi indeks {index}: 'class_name' harus berupa string tidak kosong."
            )

        class_name = raw_class.strip()
        if class_name not in CLASS_SET:
            raise DetectionValidationError(
                f"Deteksi indeks {index}: kelas AI '{class_name}' tidak dikenal."
            )

        raw_conf = item.get("confidence")
        if isinstance(raw_conf, bool) or not isinstance(raw_conf, (int, float)):
            raise DetectionValidationError(
                f"Deteksi indeks {index} ({class_name}): 'confidence' harus berupa angka."
            )

        confidence = float(raw_conf)
        if not math.isfinite(confidence) or confidence < 0.0 or confidence > 1.0:
            raise DetectionValidationError(
                f"Deteksi indeks {index} ({class_name}): 'confidence' harus finite dalam rentang 0 sampai 1."
            )

        normalized = {
            "class_name": class_name,
            "confidence": round(confidence, 4),
            "low_confidence": confidence < LOW_CONFIDENCE_THRESHOLD,
        }
        if "bbox" in item and isinstance(item["bbox"], list):
            normalized["bbox"] = item["bbox"]

        if confidence < active_threshold:
            below_threshold.append(normalized)
        else:
            accepted.append(normalized)

    return {
        "accepted": accepted,
        "below_threshold": below_threshold,
        "threshold_used": active_threshold,
    }


def validate_and_load_image(filename: str, image_bytes: bytes) -> Image.Image:
    """Validate uploaded image extension, byte size, and integrity using Pillow."""
    if not filename:
        raise DetectionValidationError("Nama file gambar tidak valid.")

    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        allowed_str = ", ".join(sorted(ALLOWED_IMAGE_EXTENSIONS))
        raise DetectionValidationError(
            f"Ekstensi file '{ext or '(kosong)'}' tidak didukung. Gunakan: {allowed_str}."
        )

    if not image_bytes:
        raise DetectionValidationError("File gambar kosong.")

    if len(image_bytes) > MAX_UPLOAD_BYTES:
        max_mb = MAX_UPLOAD_BYTES // (1024 * 1024)
        raise DetectionValidationError(
            f"Ukuran file melebihi batas maksimum {max_mb} MB."
        )

    try:
        with Image.open(io.BytesIO(image_bytes)) as verified_img:
            verified_img.verify()
        with Image.open(io.BytesIO(image_bytes)) as loaded_img:
            return loaded_img.convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise DetectionValidationError(
            "File tidak dapat dibaca sebagai gambar yang valid atau korup."
        ) from exc


def _encode_preview_jpeg(rgb_array) -> str | None:
    """Encode a plotted RGB numpy array into a base64 JPEG data URL."""
    try:
        preview_image = Image.fromarray(rgb_array)
        buffer = io.BytesIO()
        preview_image.save(buffer, format="JPEG", quality=85)
        encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
        return f"data:image/jpeg;base64,{encoded}"
    except Exception:
        return None


def predict_image_bytes(
    image_bytes: bytes,
    filename: str,
    threshold: float | None = None,
    include_preview: bool = True,
) -> dict[str, Any]:
    """Run YOLO11n-seg inference on uploaded image bytes and return normalized detections."""
    active_threshold = validate_confidence_threshold(threshold)
    rgb_image = validate_and_load_image(filename, image_bytes)
    model = _load_yolo_model()

    results = model.predict(
        source=rgb_image,
        conf=active_threshold,
        imgsz=YOLO_IMAGE_SIZE,
        verbose=False,
    )
    if not results:
        return {
            "detections": [],
            "has_segmentation_masks": False,
            "annotated_image": None,
            "threshold_used": active_threshold,
        }

    result = results[0]
    detections: list[dict[str, Any]] = []

    if result.boxes is not None:
        for box in result.boxes:
            cls_idx = int(box.cls[0])
            names = getattr(result, "names", None) or getattr(model, "names", {})
            class_name = names.get(cls_idx, str(cls_idx)) if isinstance(names, dict) else names[cls_idx]
            confidence = round(float(box.conf[0]), 4)
            bbox = [round(float(coord), 2) for coord in box.xyxy[0].tolist()]
            detections.append(
                {
                    "class_name": class_name,
                    "confidence": confidence,
                    "bbox": bbox,
                }
            )

    annotated_preview = None
    if include_preview:
        plotted_bgr = result.plot()
        annotated_preview = _encode_preview_jpeg(plotted_bgr[..., ::-1])

    return {
        "detections": detections,
        "has_segmentation_masks": result.masks is not None,
        "annotated_image": annotated_preview,
        "threshold_used": active_threshold,
    }
