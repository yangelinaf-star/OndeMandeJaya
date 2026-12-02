"""Centralized mapping between the 20 YOLO11n-seg classes and database menus."""

# Urutan kelas resmi sesuai notebook AI_Food_Price_Predictor_AI_Pipeline.ipynb
CLASS_NAMES = [
    "ati_ampela",
    "ayam_potong_4",
    "ayam_potong_8",
    "babat",
    "daun_singkong",
    "gulai_cincang",
    "ikan_bawal",
    "ikan_lele",
    "ikan_nila",
    "kembung_bakar",
    "kerupuk_rambak",
    "nasi",
    "perkedel",
    "peyek",
    "rendang",
    "sambal",
    "sayur_nangka",
    "telur_ceplok",
    "telur_dadar",
    "tunjang",
]

CLASS_SET = set(CLASS_NAMES)

# Kategori role:
# - package_component: bagian dari paket nasi + sayur (tidak dihitung dobel saat ada lauk utama)
# - package_main: lauk utama dengan mapping 1-ke-1 ke menu paket database
# - package_main_variant: lauk utama yang memiliki lebih dari satu varian olahan di database
# - unpriced: kelas AI yang belum memiliki data harga aktif di padang.db
FOOD_CLASS_MAPPING = {
    "nasi": {
        "display_name": "Nasi Putih",
        "role": "package_component",
        "menu_candidates": [],
        "needs_confirmation": False,
        "notes": "Termasuk dalam paket nasi + sayur bila ada lauk utama.",
    },
    "daun_singkong": {
        "display_name": "Daun Singkong",
        "role": "package_component",
        "menu_candidates": [],
        "needs_confirmation": False,
        "notes": "Termasuk dalam paket nasi + sayur bila ada lauk utama.",
    },
    "sayur_nangka": {
        "display_name": "Sayur Nangka",
        "role": "package_component",
        "menu_candidates": [],
        "needs_confirmation": False,
        "notes": "Termasuk dalam paket nasi + sayur bila ada lauk utama.",
    },
    "sambal": {
        "display_name": "Sambal",
        "role": "package_component",
        "menu_candidates": [],
        "needs_confirmation": False,
        "notes": "Pelengkap paket nasi + sayur bila ada lauk utama.",
    },
    "ati_ampela": {
        "display_name": "Ati Ampela",
        "role": "package_main",
        "menu_candidates": ["Ati Ampela"],
        "needs_confirmation": False,
        "notes": "Paket nasi + sayur dengan ati ampela.",
    },
    "telur_ceplok": {
        "display_name": "Telur Ceplok",
        "role": "package_main",
        "menu_candidates": ["Telur Ceplok"],
        "needs_confirmation": False,
        "notes": "Paket nasi + sayur dengan telur ceplok.",
    },
    "telur_dadar": {
        "display_name": "Telur Dadar / Barendo",
        "role": "package_main_variant",
        "menu_candidates": ["Telur Barendo"],
        "needs_confirmation": True,
        "notes": "Dipetakan sementara ke Telur Barendo; mohon konfirmasi kasir.",
    },
    "ayam_potong_8": {
        "display_name": "Ayam Potong 8",
        "role": "package_main_variant",
        "menu_candidates": [
            "Ayam Bakar (Potong 8)",
            "Ayam Goreng (Potong 8)",
            "Ayam Gulai (Potong 8)",
        ],
        "needs_confirmation": True,
        "notes": "Pilih varian olahan ayam potong 8 (bakar/goreng/gulai).",
    },
    "ayam_potong_4": {
        "display_name": "Ayam Potong 4",
        "role": "package_main_variant",
        "menu_candidates": [
            "Ayam Bakar (Potong 4)",
            "Ayam Goreng (Potong 4)",
            "Ayam Gulai (Potong 4)",
        ],
        "needs_confirmation": True,
        "notes": "Pilih varian olahan ayam potong 4 (bakar/goreng/gulai).",
    },
    "ikan_nila": {
        "display_name": "Ikan Nila",
        "role": "package_main_variant",
        "menu_candidates": ["Ikan Nila Goreng", "Ikan Nila Bakar"],
        "needs_confirmation": True,
        "notes": "Pilih varian olahan ikan nila (goreng/bakar).",
    },
    "ikan_bawal": {
        "display_name": "Ikan Bawal",
        "role": "package_main_variant",
        "menu_candidates": ["Ikan Bawal Goreng", "Ikan Bawal Bakar"],
        "needs_confirmation": True,
        "notes": "Pilih varian olahan ikan bawal (goreng/bakar).",
    },
    "ikan_lele": {
        "display_name": "Ikan Lele",
        "role": "package_main",
        "menu_candidates": ["Ikan Lele Goreng"],
        "needs_confirmation": False,
        "notes": "Paket nasi + sayur dengan ikan lele goreng.",
    },
    "kembung_bakar": {
        "display_name": "Ikan Kembung Bakar",
        "role": "package_main",
        "menu_candidates": ["Ikan Kembung Bakar"],
        "needs_confirmation": False,
        "notes": "Paket nasi + sayur dengan ikan kembung bakar.",
    },
    "rendang": {
        "display_name": "Rendang",
        "role": "package_main",
        "menu_candidates": ["Rendang Daging Sapi"],
        "needs_confirmation": False,
        "notes": "Paket nasi + sayur dengan rendang daging sapi.",
    },
    "gulai_cincang": {
        "display_name": "Gulai Cincang",
        "role": "package_main",
        "menu_candidates": ["Gulai Cincang (Isi 5)"],
        "needs_confirmation": True,
        "low_validation_metric": True,
        "notes": "Notebook AI mencatat metrik validasi rendah untuk gulai_cincang; perlu konfirmasi kasir.",
    },
    "tunjang": {
        "display_name": "Tunjang",
        "role": "package_main",
        "menu_candidates": ["Tunjang"],
        "needs_confirmation": False,
        "notes": "Paket / menu tunjang.",
    },
    "babat": {
        "display_name": "Babat",
        "role": "unpriced",
        "menu_candidates": [],
        "needs_confirmation": True,
        "notes": "Belum ada menu dan harga untuk babat di database.",
    },
    "kerupuk_rambak": {
        "display_name": "Kerupuk Rambak",
        "role": "unpriced",
        "menu_candidates": [],
        "needs_confirmation": True,
        "notes": "Belum ada menu dan harga untuk kerupuk rambak di database.",
    },
    "perkedel": {
        "display_name": "Perkedel",
        "role": "unpriced",
        "menu_candidates": [],
        "needs_confirmation": True,
        "notes": "Belum ada menu dan harga aktif untuk perkedel di database.",
    },
    "peyek": {
        "display_name": "Peyek",
        "role": "unpriced",
        "menu_candidates": [],
        "needs_confirmation": True,
        "notes": "Belum ada menu dan harga untuk peyek di database.",
    },
}


def get_class_mapping(class_name: str):
    """Return mapping metadata for a known AI class or None if unknown."""
    return FOOD_CLASS_MAPPING.get(class_name)


def find_missing_menu_targets(active_menu_names: set[str]) -> dict[str, list[str]]:
    """Verify every mapped target menu exists in the active database menu set."""
    missing = {}
    for class_name, info in FOOD_CLASS_MAPPING.items():
        absent = [
            target
            for target in info["menu_candidates"]
            if target not in active_menu_names
        ]
        if absent:
            missing[class_name] = absent
    return missing
