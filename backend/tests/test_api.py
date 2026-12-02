import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app import create_app  # noqa: E402
from database import initialize_database  # noqa: E402


class PadangScanBackendTestCase(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp_dir.name) / "test_padang.db"
        initialize_database(self.db_path)
        self.app = create_app(db_path=self.db_path, init_db=False)
        self.app.config["TESTING"] = True
        self.client = self.app.test_client()

    def tearDown(self):
        self.temp_dir.cleanup()

    def test_health_and_frontend_ui(self):
        res = self.client.get("/")
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["status"], "success")
        self.assertIn("model_ready", data)

        ui_res = self.client.get("/ui")
        self.assertEqual(ui_res.status_code, 200)
        self.assertIn(b"PadangScan AI", ui_res.data)
        ui_res.close()

    def test_legacy_menu_calculate_and_checkout(self):
        menu_res = self.client.get("/api/menu")
        self.assertEqual(menu_res.status_code, 200)
        menus = menu_res.get_json()
        self.assertEqual(len(menus), 22)

        # Tambah menu baru dan perbarui harganya
        add_res = self.client.post(
            "/api/menu",
            json={"name": "Dendeng Balado", "price": 24000},
        )
        self.assertEqual(add_res.status_code, 201)
        new_id = add_res.get_json()["id"]

        put_res = self.client.put(f"/api/menu/{new_id}", json={"price": 25000})
        self.assertEqual(put_res.status_code, 200)

        # Calculate
        calc_res = self.client.post(
            "/api/calculate",
            json={"items": [{"name": "Rendang Daging Sapi", "quantity": 2}]},
        )
        self.assertEqual(calc_res.status_code, 200)
        calc_data = calc_res.get_json()
        self.assertEqual(calc_data["total"], 44000)
        self.assertEqual(calc_data["total_price"], 44000)

        # Checkout & history
        checkout_res = self.client.post(
            "/api/checkout",
            json={"items": [{"name": "Rendang Daging Sapi", "quantity": 1}]},
        )
        self.assertEqual(checkout_res.status_code, 201)
        self.assertEqual(checkout_res.get_json()["total_price"], 22000)

        tx_res = self.client.get("/api/transactions")
        self.assertEqual(tx_res.status_code, 200)
        txs = tx_res.get_json()
        self.assertEqual(len(txs), 1)
        self.assertEqual(txs[0]["total_price"], 22000)
        self.assertEqual(txs[0]["total_items"], 1)

    def test_detect_invalid_json_and_non_list(self):
        empty_res = self.client.post("/api/detect", data="", content_type="application/json")
        self.assertEqual(empty_res.status_code, 400)

        bad_json = self.client.post("/api/detect", data="{invalid", content_type="application/json")
        self.assertEqual(bad_json.status_code, 400)

        not_list = self.client.post("/api/detect", json={"detections": "rendang"})
        self.assertEqual(not_list.status_code, 400)

    def test_detect_unknown_class_and_invalid_confidence(self):
        unknown_cls = self.client.post(
            "/api/detect",
            json={"detections": [{"class_name": "pizza_keju", "confidence": 0.9}]},
        )
        self.assertEqual(unknown_cls.status_code, 400)

        for bad_conf in ["0.9", True, -0.1, 1.2]:
            res = self.client.post(
                "/api/detect",
                json={"detections": [{"class_name": "rendang", "confidence": bad_conf}]},
            )
            self.assertEqual(res.status_code, 400)

        # NaN / Infinity ditolak
        nan_res = self.client.post(
            "/api/detect",
            data='{"detections": [{"class_name": "rendang", "confidence": NaN}]}',
            content_type="application/json",
        )
        self.assertEqual(nan_res.status_code, 400)

    def test_detect_below_threshold(self):
        res = self.client.post(
            "/api/detect",
            json={"detections": [{"class_name": "rendang", "confidence": 0.15}]},
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertTrue(data["needs_confirmation"])
        self.assertIsNone(data["pricing"]["total_price"])
        self.assertEqual(len(data["ignored_low_confidence"]), 1)

    def test_detect_package_no_double_counting(self):
        res = self.client.post(
            "/api/detect",
            json={
                "detections": [
                    {"class_name": "rendang", "confidence": 0.95},
                    {"class_name": "nasi", "confidence": 0.92},
                    {"class_name": "daun_singkong", "confidence": 0.88},
                    {"class_name": "sayur_nangka", "confidence": 0.85},
                    {"class_name": "sambal", "confidence": 0.83},
                ]
            },
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertFalse(data["needs_confirmation"])
        self.assertEqual(data["pricing"]["total_price"], 22000)

        nasi_item = next(f for f in data["detected_foods"] if f["class_name"] == "nasi")
        self.assertTrue(nasi_item["included_in_package"])
        self.assertEqual(nasi_item["subtotal"], 0)

    def test_detect_quantity_from_instances_and_gulai_cincang_warning(self):
        res = self.client.post(
            "/api/detect",
            json={
                "detections": [
                    {"class_name": "ati_ampela", "confidence": 0.91},
                    {"class_name": "ati_ampela", "confidence": 0.88},
                ]
            },
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertEqual(data["detected_foods"][0]["quantity"], 2)
        self.assertEqual(data["pricing"]["total_price"], 26000)
        self.assertTrue(data["needs_confirmation"])

        gulai_res = self.client.post(
            "/api/detect",
            json={"detections": [{"class_name": "gulai_cincang", "confidence": 0.85}]},
        )
        self.assertEqual(gulai_res.status_code, 200)
        gulai_data = gulai_res.get_json()
        self.assertTrue(gulai_data["needs_confirmation"])
        self.assertEqual(gulai_data["pricing"]["total_price"], 23000)

    def test_detect_unpriced_item_requires_confirmation(self):
        res = self.client.post(
            "/api/detect",
            json={
                "detections": [
                    {"class_name": "ayam_potong_8", "confidence": 0.90},
                    {"class_name": "perkedel", "confidence": 0.87},
                ]
            },
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertTrue(data["needs_confirmation"])
        self.assertIsNone(data["pricing"]["total_price"])

    def test_detect_variant_override_selection(self):
        res = self.client.post(
            "/api/detect",
            json={
                "detections": [
                    {"class_name": "ayam_potong_8", "confidence": 0.92},
                    {"class_name": "nasi", "confidence": 0.91},
                ],
                "selected_menus": {"ayam_potong_8": "Ayam Bakar (Potong 8)"},
            },
        )
        self.assertEqual(res.status_code, 200)
        data = res.get_json()
        self.assertFalse(data["needs_confirmation"])
        self.assertEqual(data["pricing"]["total_price"], 13000)
        self.assertEqual(data["suggested_checkout_items"][0]["name"], "Ayam Bakar (Potong 8)")

    def test_database_unavailable_returns_clean_json(self):
        missing_db_app = create_app(
            db_path=Path(self.temp_dir.name) / "nonexistent_dir" / "missing.db",
            init_db=False,
        )
        client = missing_db_app.test_client()
        res = client.get("/api/menu")
        self.assertEqual(res.status_code, 503)
        data = res.get_json()
        self.assertIn("error", data)
        self.assertNotIn("Traceback", json.dumps(data))

    def test_image_upload_validation_and_mocked_yolo(self):
        # Ekstensi tidak didukung -> 400
        bad_ext = self.client.post(
            "/api/detect",
            data={"image": (io.BytesIO(b"hello"), "notes.txt")},
            content_type="multipart/form-data",
        )
        self.assertEqual(bad_ext.status_code, 400)

        # Gambar valid tapi best.pt belum tersedia -> 503
        img_buf = io.BytesIO()
        Image.new("RGB", (64, 64), color=(200, 120, 80)).save(img_buf, format="JPEG")
        img_buf.seek(0)

        with patch("detection.resolve_model_path", return_value=Path(self.temp_dir.name) / "missing_best.pt"):
            missing_model_res = self.client.post(
                "/api/detect",
                data={"image": (img_buf, "plate.jpg")},
                content_type="multipart/form-data",
            )
            self.assertEqual(missing_model_res.status_code, 503)

        # Mocked YOLO inference -> 200 dengan hasil harga dari DB
        img_buf2 = io.BytesIO()
        Image.new("RGB", (64, 64), color=(200, 120, 80)).save(img_buf2, format="JPEG")
        img_buf2.seek(0)
        mocked_inference = {
            "detections": [
                {"class_name": "ikan_nila", "confidence": 0.95, "bbox": [10, 10, 50, 50]},
                {"class_name": "nasi", "confidence": 0.92, "bbox": [5, 5, 60, 60]},
            ],
            "has_segmentation_masks": True,
            "annotated_image": "data:image/jpeg;base64,ZmFrZQ==",
            "threshold_used": 0.25,
        }
        with patch("app.predict_image_bytes", return_value=mocked_inference):
            ok_res = self.client.post(
                "/api/detect",
                data={"image": (img_buf2, "plate.jpg")},
                content_type="multipart/form-data",
            )
            self.assertEqual(ok_res.status_code, 200)
            ok_data = ok_res.get_json()
            self.assertEqual(ok_data["source"], "yolo_image")
            self.assertTrue(ok_data["has_segmentation_masks"])
            self.assertEqual(ok_data["pricing"]["total_price"], 17000)
            self.assertTrue(ok_data["needs_confirmation"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
