import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = BASE_DIR.parent

DATABASE_PATH = Path(
    os.environ.get("PADANGSCAN_DB_PATH", str(BASE_DIR / "padang.db"))
)

DEFAULT_MODEL_CANDIDATES = [
    PROJECT_ROOT / "model" / "best.pt",
    PROJECT_ROOT / "runs" / "segment" / "runs" / "food_segmentation" / "yolo11n_v4" / "weights" / "best.pt",
]


def resolve_model_path() -> Path:
    """Return the configured model path, checking env override and known locations."""
    env_path = os.environ.get("PADANGSCAN_MODEL_PATH")
    if env_path:
        return Path(env_path)

    for candidate in DEFAULT_MODEL_CANDIDATES:
        if candidate.exists():
            return candidate

    return DEFAULT_MODEL_CANDIDATES[0]


# Nilai default dari notebook AI_Food_Price_Predictor_AI_Pipeline.ipynb
CONFIDENCE_THRESHOLD = float(os.environ.get("PADANGSCAN_CONF_THRESHOLD", "0.25"))
LOW_CONFIDENCE_THRESHOLD = float(os.environ.get("PADANGSCAN_LOW_CONF_THRESHOLD", "0.50"))
YOLO_IMAGE_SIZE = int(os.environ.get("PADANGSCAN_IMG_SIZE", "640"))

ALLOWED_IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}
MAX_UPLOAD_BYTES = int(os.environ.get("PADANGSCAN_MAX_UPLOAD_BYTES", str(10 * 1024 * 1024)))

DEFAULT_CORS_ORIGINS = [
    "http://127.0.0.1:5000",
    "http://localhost:5000",
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "null",
]


def get_cors_origins():
    """Return allowed CORS origins from env or safe local development defaults."""
    raw = os.environ.get("PADANGSCAN_CORS_ORIGINS")
    if not raw:
        return DEFAULT_CORS_ORIGINS
    return [origin.strip() for origin in raw.split(",") if origin.strip()]
