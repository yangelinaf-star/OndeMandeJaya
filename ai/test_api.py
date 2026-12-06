
import requests
from pathlib import Path

URL = "http://127.0.0.1:5000/api/predict"

BASE_DIR = Path(__file__).resolve().parent
DATASET_DIR = BASE_DIR / "dataset" / "Image"

TEST_CLASSES = [
    "ikan_nila",
    "ayam_potong_4",
    "rendang",
    "sayur_nangka",
    "tunjang"
]

print("\n===== FINAL TEST YOLO11n-seg =====\n")

for class_name in TEST_CLASSES:
    class_dir = DATASET_DIR / class_name
    images = []

    if class_dir.exists():
        images = [
            p for p in class_dir.iterdir()
            if p.suffix.lower() in [".jpg", ".jpeg", ".png"]
        ]

    if not images:
        print(f"{class_name}: GAMBAR TIDAK DITEMUKAN")
        continue

    image_path = images[0]

    try:
        with open(image_path, "rb") as image:
            response = requests.post(
                URL,
                files={
                    "image": (
                        image_path.name,
                        image,
                        "image/jpeg"
                    )
                }
            )

        print(f"Kelas dataset : {class_name}")
        print(f"Status API    : {response.status_code}")

        data = response.json()

        if data.get("success"):
            foods = data.get("foods", [])
            print(f"Jumlah deteksi: {len(foods)}")

            for food in foods:
                print(
                    f"- {food['class_name']} "
                    f"(confidence: {food['confidence']})"
                )
        else:
            print("Prediksi gagal:", data)

    except Exception as e:
        print("ERROR:", e)

    print("-" * 45)

print("\n===== PENGUJIAN SELESAI =====")
