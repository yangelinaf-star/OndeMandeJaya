"""Business logic for menu calculation, package rules, and detection pricing."""

from __future__ import annotations

from collections import OrderedDict
from pathlib import Path
from typing import Any

from database import fetch_menus_by_names, get_connection
from food_mapping import get_class_mapping


def calculate_price(items: list[dict[str, Any]], db_path: Path | str | None = None) -> dict[str, Any]:
    """Calculate item subtotals and total price from active database menu rows."""
    if not isinstance(items, list) or len(items) == 0:
        raise ValueError("Daftar menu tidak boleh kosong.")

    connection = get_connection(db_path)
    cursor = connection.cursor()

    results = []
    total_price = 0

    try:
        for item in items:
            if not isinstance(item, dict):
                raise ValueError("Format item menu tidak valid.")

            name = item.get("name")
            quantity = item.get("quantity", 1)

            if not isinstance(name, str) or not name.strip():
                raise ValueError("Nama menu tidak valid.")

            if (
                isinstance(quantity, bool)
                or not isinstance(quantity, int)
                or quantity <= 0
            ):
                raise ValueError("Jumlah menu harus berupa bilangan bulat positif.")

            clean_name = name.strip()
            cursor.execute(
                """
                SELECT id, name, price
                FROM menu
                WHERE name = ? AND is_active = 1
                """,
                (clean_name,),
            )
            menu = cursor.fetchone()

            if menu is None:
                raise ValueError(f"Menu '{clean_name}' tidak ditemukan.")

            subtotal = menu["price"] * quantity
            total_price += subtotal

            results.append(
                {
                    "menu_id": menu["id"],
                    "name": menu["name"],
                    "quantity": quantity,
                    "price": menu["price"],
                    "subtotal": subtotal,
                }
            )

        return {
            "items": results,
            "total": total_price,
            "total_price": total_price,
        }
    finally:
        connection.close()


def _group_detections(accepted: list[dict[str, Any]]) -> OrderedDict[str, dict[str, Any]]:
    """Group accepted detections by class_name while counting detected instances."""
    grouped: OrderedDict[str, dict[str, Any]] = OrderedDict()
    for det in accepted:
        cls = det["class_name"]
        if cls not in grouped:
            grouped[cls] = {
                "class_name": cls,
                "instance_count": 0,
                "confidences": [],
                "has_low_confidence": False,
            }
        grouped[cls]["instance_count"] += 1
        grouped[cls]["confidences"].append(det["confidence"])
        if det.get("low_confidence"):
            grouped[cls]["has_low_confidence"] = True
    return grouped


def calculate_detection_pricing(
    validated_detections: dict[str, Any],
    selected_menus: dict[str, str] | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """Map validated AI detections to DB prices and apply Padang package rules."""
    accepted = validated_detections.get("accepted", [])
    below_threshold = validated_detections.get("below_threshold", [])
    selected_menus = selected_menus if isinstance(selected_menus, dict) else {}

    warnings: list[str] = []
    needs_confirmation = False

    if below_threshold:
        needs_confirmation = True
        ignored_names = ", ".join(
            f"{item['class_name']} ({item['confidence']:.2f})"
            for item in below_threshold
        )
        warnings.append(
            f"Deteksi di bawah threshold confidence diabaikan dari perhitungan: {ignored_names}."
        )

    if not accepted:
        needs_confirmation = True
        warnings.append("Tidak ada makanan yang lolos threshold confidence.")
        return {
            "status": "success",
            "detected_foods": [],
            "ignored_low_confidence": below_threshold,
            "pricing": {
                "package": None,
                "items_subtotal": None,
                "total_price": None,
            },
            "suggested_checkout_items": [],
            "needs_confirmation": True,
            "warnings": warnings,
        }

    grouped = _group_detections(accepted)

    # Kumpulkan seluruh kandidat nama menu untuk diambil sekaligus dari SQLite
    candidate_names: list[str] = []
    has_main_dish = False
    main_dish_instances = 0

    for cls, group in grouped.items():
        mapping = get_class_mapping(cls)
        if mapping is None:
            continue
        if mapping["role"] in {"package_main", "package_main_variant"}:
            has_main_dish = True
            main_dish_instances += group["instance_count"]
        candidate_names.extend(mapping["menu_candidates"])

    for override_name in selected_menus.values():
        if isinstance(override_name, str) and override_name.strip():
            candidate_names.append(override_name.strip())

    unique_candidates = list(dict.fromkeys(candidate_names))

    connection = get_connection(db_path)
    try:
        db_menus = fetch_menus_by_names(connection, unique_candidates)
    finally:
        connection.close()

    detected_foods: list[dict[str, Any]] = []
    suggested_checkout_items: list[dict[str, Any]] = []
    has_unresolved_price = False
    known_subtotal_sum = 0
    package_labels: list[str] = []

    for cls, group in grouped.items():
        mapping = get_class_mapping(cls)
        qty = group["instance_count"]
        top_confidence = max(group["confidences"])

        if group["has_low_confidence"]:
            needs_confirmation = True
            warnings.append(
                f"Confidence untuk '{cls}' masih rendah ({min(group['confidences']):.2f}); mohon verifikasi."
            )

        if mapping is None:
            has_unresolved_price = True
            needs_confirmation = True
            warnings.append(f"Kelas '{cls}' tidak memiliki konfigurasi mapping menu.")
            detected_foods.append(
                {
                    "class_name": cls,
                    "menu_name": None,
                    "role": "unknown",
                    "confidence": top_confidence,
                    "quantity": qty,
                    "unit_price": None,
                    "subtotal": None,
                    "included_in_package": False,
                    "candidate_menus": [],
                    "needs_confirmation": True,
                }
            )
            continue

        role = mapping["role"]

        if mapping.get("low_validation_metric"):
            needs_confirmation = True
            warnings.append(mapping["notes"])

        # 1. Komponen Paket (nasi, daun_singkong, sayur_nangka, sambal) -> cegah double-counting
        if role == "package_component":
            if has_main_dish:
                detected_foods.append(
                    {
                        "class_name": cls,
                        "menu_name": f"{mapping['display_name']} (Termasuk Paket)",
                        "role": role,
                        "confidence": top_confidence,
                        "quantity": qty,
                        "unit_price": 0,
                        "subtotal": 0,
                        "included_in_package": True,
                        "candidate_menus": [],
                        "needs_confirmation": False,
                    }
                )
            else:
                has_unresolved_price = True
                needs_confirmation = True
                detected_foods.append(
                    {
                        "class_name": cls,
                        "menu_name": mapping["display_name"],
                        "role": role,
                        "confidence": top_confidence,
                        "quantity": qty,
                        "unit_price": None,
                        "subtotal": None,
                        "included_in_package": False,
                        "candidate_menus": [],
                        "needs_confirmation": True,
                    }
                )
            continue

        # 2. Kelas AI yang belum punya harga di padang.db (babat, perkedel, peyek, kerupuk_rambak)
        if role == "unpriced":
            has_unresolved_price = True
            needs_confirmation = True
            warnings.append(mapping["notes"])
            detected_foods.append(
                {
                    "class_name": cls,
                    "menu_name": None,
                    "role": role,
                    "confidence": top_confidence,
                    "quantity": qty,
                    "unit_price": None,
                    "subtotal": None,
                    "included_in_package": False,
                    "candidate_menus": [],
                    "needs_confirmation": True,
                }
            )
            continue

        # 3. Lauk utama paket (1-ke-1 atau multi-varian)
        override = selected_menus.get(cls)
        if isinstance(override, str) and override.strip() in db_menus:
            chosen = db_menus[override.strip()]
            subtotal = chosen["price"] * qty
            known_subtotal_sum += subtotal
            package_labels.append(f"Paket {chosen['name']} x{qty}" if qty > 1 else f"Paket {chosen['name']}")
            suggested_checkout_items.append(
                {"menu_id": chosen["id"], "name": chosen["name"], "quantity": qty}
            )
            detected_foods.append(
                {
                    "class_name": cls,
                    "menu_name": chosen["name"],
                    "role": role,
                    "confidence": top_confidence,
                    "quantity": qty,
                    "unit_price": chosen["price"],
                    "subtotal": subtotal,
                    "included_in_package": False,
                    "candidate_menus": [
                        {"name": c, "price": db_menus[c]["price"]}
                        for c in mapping["menu_candidates"]
                        if c in db_menus
                    ],
                    "needs_confirmation": bool(mapping.get("low_validation_metric")),
                }
            )
            continue

        matched_candidates = [
            db_menus[name] for name in mapping["menu_candidates"] if name in db_menus
        ]

        if not matched_candidates:
            has_unresolved_price = True
            needs_confirmation = True
            warnings.append(
                f"Menu database untuk kelas '{cls}' tidak ditemukan atau belum aktif."
            )
            detected_foods.append(
                {
                    "class_name": cls,
                    "menu_name": None,
                    "role": role,
                    "confidence": top_confidence,
                    "quantity": qty,
                    "unit_price": None,
                    "subtotal": None,
                    "included_in_package": False,
                    "candidate_menus": [],
                    "needs_confirmation": True,
                }
            )
            continue

        if len(matched_candidates) == 1:
            chosen = matched_candidates[0]
            subtotal = chosen["price"] * qty
            known_subtotal_sum += subtotal
            package_labels.append(f"Paket {chosen['name']} x{qty}" if qty > 1 else f"Paket {chosen['name']}")
            item_needs_confirm = bool(mapping.get("needs_confirmation"))
            if item_needs_confirm and not mapping.get("low_validation_metric"):
                needs_confirmation = True
                warnings.append(mapping["notes"])

            suggested_checkout_items.append(
                {"menu_id": chosen["id"], "name": chosen["name"], "quantity": qty}
            )
            detected_foods.append(
                {
                    "class_name": cls,
                    "menu_name": chosen["name"],
                    "role": role,
                    "confidence": top_confidence,
                    "quantity": qty,
                    "unit_price": chosen["price"],
                    "subtotal": subtotal,
                    "included_in_package": False,
                    "candidate_menus": [
                        {"name": chosen["name"], "price": chosen["price"]}
                    ],
                    "needs_confirmation": item_needs_confirm,
                }
            )
            continue

        # Multi-varian (contoh: ayam_potong_8 -> Bakar / Goreng / Gulai)
        distinct_prices = {c["price"] for c in matched_candidates}
        needs_confirmation = True
        warnings.append(mapping["notes"])

        if len(distinct_prices) == 1:
            common_price = matched_candidates[0]["price"]
            subtotal = common_price * qty
            known_subtotal_sum += subtotal
            default_candidate = matched_candidates[0]
            package_labels.append(
                f"Paket {mapping['display_name']} x{qty}" if qty > 1 else f"Paket {mapping['display_name']}"
            )
            suggested_checkout_items.append(
                {
                    "menu_id": default_candidate["id"],
                    "name": default_candidate["name"],
                    "quantity": qty,
                }
            )
        else:
            common_price = None
            subtotal = None
            has_unresolved_price = True

        detected_foods.append(
            {
                "class_name": cls,
                "menu_name": mapping["display_name"],
                "role": role,
                "confidence": top_confidence,
                "quantity": qty,
                "unit_price": common_price,
                "subtotal": subtotal,
                "included_in_package": False,
                "candidate_menus": [
                    {"name": c["name"], "price": c["price"]} for c in matched_candidates
                ],
                "needs_confirmation": True,
            }
        )

    if not has_main_dish:
        warnings.append(
            "Hanya komponen nasi/sayur/sambal atau pelengkap yang terdeteksi tanpa lauk utama."
        )
    elif main_dish_instances > 1:
        needs_confirmation = True
        warnings.append(
            "Terdeteksi lebih dari satu lauk utama. Mohon konfirmasi apakah dihitung sebagai beberapa paket atau ada lauk tambahan."
        )

    # Deduplicate warnings while preserving order
    unique_warnings = list(dict.fromkeys(warnings))

    final_total = None if has_unresolved_price else known_subtotal_sum
    package_summary = " + ".join(package_labels) if package_labels else None

    return {
        "status": "success",
        "detected_foods": detected_foods,
        "ignored_low_confidence": below_threshold,
        "pricing": {
            "package": package_summary,
            "items_subtotal": final_total,
            "total_price": final_total,
        },
        "suggested_checkout_items": suggested_checkout_items,
        "needs_confirmation": needs_confirmation,
        "warnings": unique_warnings,
    }
