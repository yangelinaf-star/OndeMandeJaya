
from pathlib import Path
from PIL import Image
from ultralytics import YOLO


# Lokasi model
BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "models" / "best.pt"

# Load model satu kali saat aplikasi dijalankan
if not MODEL_PATH.exists():
    raise FileNotFoundError(f"Model tidak ditemukan: {MODEL_PATH}")

model = YOLO(str(MODEL_PATH))


def predict_food(image, confidence=0.25):
    """
    Mendeteksi dan melakukan segmentasi makanan.
    image: PIL Image
    """

    results = model.predict(
        source=image,
        imgsz=640,
        conf=confidence,
        device=0,
        retina_masks=True,
        verbose=False
    )

    result = results[0]

    image_width, image_height = image.size
    foods = []

    if result.boxes is None:
        return {
            "success": True,
            "image_width": image_width,
            "image_height": image_height,
            "foods": []
        }

    for i, box in enumerate(result.boxes):
        class_id = int(box.cls.item())
        class_name = model.names[class_id]
        score = float(box.conf.item())

        # Koordinat bounding box
        x1, y1, x2, y2 = box.xyxy[0].tolist()

        # Koordinat polygon segmentasi dalam piksel
        segmentation = []

        if result.masks is not None:
            polygon = result.masks.xy[i]

            segmentation = [
                [round(float(x), 2), round(float(y), 2)]
                for x, y in polygon
            ]

        foods.append({
            "class_id": class_id,
            "class_name": class_name,
            "confidence": round(score, 4),
            "bbox": {
                "x1": round(x1, 2),
                "y1": round(y1, 2),
                "x2": round(x2, 2),
                "y2": round(y2, 2)
            },
            "segmentation": segmentation
        })

    return {
        "success": True,
        "image_width": image_width,
        "image_height": image_height,
        "foods": foods
    }

