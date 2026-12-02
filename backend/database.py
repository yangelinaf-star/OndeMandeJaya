import sqlite3
from pathlib import Path

from config import DATABASE_PATH

DEFAULT_MENU_ITEMS = [
    ("Ayam Bakar (Potong 8)", 13000),
    ("Ayam Goreng (Potong 8)", 13000),
    ("Ayam Gulai (Potong 8)", 13000),
    ("Telur Barendo", 13000),
    ("Telur Rebus Gulai", 13000),
    ("Telur Ceplok", 13000),
    ("Ati Ampela", 13000),
    ("Ikan Nila Goreng", 17000),
    ("Ikan Nila Bakar", 17000),
    ("Ikan Kembung Goreng", 17000),
    ("Ikan Kembung Bakar", 17000),
    ("Ikan Lele Goreng", 17000),
    ("Ikan Bawal Goreng", 17000),
    ("Ikan Bawal Bakar", 17000),
    ("Ayam Bakar (Potong 4)", 22000),
    ("Ayam Goreng (Potong 4)", 22000),
    ("Ayam Gulai (Potong 4)", 22000),
    ("Rendang Daging Sapi", 22000),
    ("Gulai Cincang (Isi 5)", 23000),
    ("Tunjang", 30000),
    ("Ayam Geprek", 15000),
    ("Udang (Isi 3)", 20000),
]


def get_connection(db_path: Path | str | None = None) -> sqlite3.Connection:
    """Open a SQLite connection with row access by column name and foreign keys enabled."""
    target_path = Path(db_path) if db_path is not None else DATABASE_PATH
    connection = sqlite3.connect(str(target_path))
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialize_database(db_path: Path | str | None = None) -> None:
    """Create required tables non-destructively and ensure baseline active menus exist."""
    target_path = Path(db_path) if db_path is not None else DATABASE_PATH
    target_path.parent.mkdir(parents=True, exist_ok=True)

    connection = get_connection(target_path)
    try:
        cursor = connection.cursor()

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS menu (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT UNIQUE NOT NULL,
                price INTEGER NOT NULL,
                is_active INTEGER DEFAULT 1
            )
            """
        )

        # Migrasi aman untuk database lama yang belum memiliki kolom is_active
        columns = [
            row["name"]
            for row in cursor.execute("PRAGMA table_info(menu)").fetchall()
        ]
        if "is_active" not in columns:
            cursor.execute(
                "ALTER TABLE menu ADD COLUMN is_active INTEGER DEFAULT 1"
            )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS transactions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                total_price INTEGER NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )

        cursor.execute(
            """
            CREATE TABLE IF NOT EXISTS transaction_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                transaction_id INTEGER NOT NULL,
                menu_id INTEGER NOT NULL,
                quantity INTEGER NOT NULL,
                subtotal INTEGER NOT NULL,
                FOREIGN KEY (transaction_id) REFERENCES transactions(id),
                FOREIGN KEY (menu_id) REFERENCES menu(id)
            )
            """
        )

        # Seed / perbarui daftar menu standar tanpa menghapus menu tambahan pengguna
        cursor.executemany(
            """
            INSERT INTO menu (name, price, is_active)
            VALUES (?, ?, 1)
            ON CONFLICT(name) DO UPDATE SET
                price = excluded.price,
                is_active = 1
            """,
            DEFAULT_MENU_ITEMS,
        )

        connection.commit()
    finally:
        connection.close()


def fetch_active_menus(connection: sqlite3.Connection) -> list[dict]:
    """Return all active menu rows ordered by price then name."""
    rows = connection.execute(
        """
        SELECT id, name, price, is_active
        FROM menu
        WHERE is_active = 1
        ORDER BY price ASC, name ASC
        """
    ).fetchall()
    return [dict(row) for row in rows]


def fetch_menus_by_names(
    connection: sqlite3.Connection, names: list[str]
) -> dict[str, dict]:
    """Fetch active menu rows matching any of the supplied names using parameterized SQL."""
    if not names:
        return {}
    placeholders = ", ".join(["?"] * len(names))
    query = f"""
        SELECT id, name, price
        FROM menu
        WHERE name IN ({placeholders}) AND is_active = 1
    """
    rows = connection.execute(query, tuple(names)).fetchall()
    return {row["name"]: dict(row) for row in rows}
