
from pathlib import Path
from ultralytics import YOLO

BASE_DIR = Path(__file__).resolve().parent
MODEL_PATH = BASE_DIR / "models" / "best.pt"
DATASET_DIR = BASE_DIR / "dataset" / "Image"
OUTPUT_DIR = BASE_DIR / "test_results"

OUTPUT_DIR.mkdir(exist_ok=True)

model = YOLO(str(MODEL_PATH))

test_classes = [
    "ikan_nila",
    "ayam_potong_4",
    "rendang",
    "sayur_nangka",
    "tunjang"
]

for class_name in test_classes:
    class_dir = DATASET_DIR / class_name

    images = [
        p for p in class_dir.iterdir()
        if p.suffix.lower() in [".jpg", ".jpeg", ".png"]
    ]

    if not images:
        print(f"Gambar tidak ditemukan: {class_name}")
        continue

    image_path = images[0]

    results = model.predict(
        source=str(image_path),
        imgsz=640,
        conf=0.25,
        device=0,
        retina_masks=True,
        save=False,
        verbose=False
    )

    output_path = OUTPUT_DIR / f"{class_name}_result.jpg"

    annotated_image = results[0].plot()
    from PIL import Image
    Image.fromarray(annotated_image[:, :, ::-1]).save(output_path)

    print(f"Berhasil: {output_path}")

print("\nVisualisasi selesai!")
