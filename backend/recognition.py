from functools import cache
from importlib.util import find_spec
from io import BytesIO
from os import environ
from pathlib import Path
from threading import Lock

try:
    from PIL import Image, ImageOps
except ImportError:
    open_photo = None
else:
    # Keep Pillow's decoder before Ultralytics adds its optional HEIF loader.
    open_photo = Image.open


MAX_PHOTO_BYTES = 8 * 1024 * 1024
MAX_PHOTO_PIXELS = 36_000_000
CHECKPOINT = Path(environ.get("PADANG_MODEL_PATH") or Path(__file__).with_name("best.pt")).expanduser()
prediction_lock = Lock()


class InvalidPhoto(ValueError):
    pass


def model_available():
    return open_photo is not None and CHECKPOINT.is_file() and find_spec("ultralytics") is not None


@cache
def load_model():
    environ.setdefault("YOLO_AUTOINSTALL", "false")
    from ultralytics import YOLO

    return YOLO(CHECKPOINT)


def predict_photo(data):
    try:
        with open_photo(BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as image:
            if image.width * image.height > MAX_PHOTO_PIXELS:
                raise InvalidPhoto("Ukuran foto maksimal 36 megapiksel.")
            photo = ImageOps.exif_transpose(image).convert("RGB")
    except Image.DecompressionBombError as error:
        raise InvalidPhoto("Ukuran foto maksimal 36 megapiksel.") from error
    except (OSError, SyntaxError) as error:
        raise InvalidPhoto("Foto tidak dapat dibaca. Pilih foto JPG, PNG, atau WebP.") from error

    # Ultralytics reuses a mutable predictor between inference calls.
    with prediction_lock:
        result = load_model().predict(
            photo, device="cpu", imgsz=640, conf=0.25, iou=0.7, max_det=30, verbose=False,
        )[0]
        return [
            {"className": result.names[int(category)], "confidence": score}
            for category, score in zip(result.boxes.cls.tolist(), result.boxes.conf.tolist())
        ]
