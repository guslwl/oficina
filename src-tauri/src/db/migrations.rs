pub const CURRENT_SCHEMA_VERSION: u32 = 3;

pub const MIGRATION_V1_SQL: &str = r"
CREATE TABLE IF NOT EXISTS clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    document TEXT,
    email TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    archived_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_clients_archived_at ON clients(archived_at);

CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
    plate TEXT NOT NULL UNIQUE,
    brand TEXT NOT NULL,
    model TEXT NOT NULL,
    year INTEGER,
    color TEXT,
    mileage INTEGER CHECK (mileage IS NULL OR mileage >= 0),
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    archived_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_vehicles_client_id ON vehicles(client_id);
CREATE INDEX IF NOT EXISTS idx_vehicles_archived_at ON vehicles(archived_at);

CREATE TABLE IF NOT EXISTS service_orders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE RESTRICT,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'in_progress', 'waiting_parts', 'completed', 'canceled')),
    description TEXT NOT NULL,
    diagnosis TEXT,
    discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
    footer_notes TEXT,
    opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    due_at TEXT,
    completed_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    archived_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_service_orders_vehicle_id ON service_orders(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_service_orders_status ON service_orders(status);
CREATE INDEX IF NOT EXISTS idx_service_orders_archived_at ON service_orders(archived_at);

CREATE TABLE IF NOT EXISTS service_order_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_order_id INTEGER NOT NULL REFERENCES service_orders(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('service', 'part')),
    description TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
    discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0)
);

CREATE INDEX IF NOT EXISTS idx_service_order_items_order_id
    ON service_order_items(service_order_id);

CREATE TABLE IF NOT EXISTS workshop_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    legal_name TEXT NOT NULL DEFAULT '',
    trade_name TEXT,
    cnpj TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    phone TEXT NOT NULL DEFAULT '',
    email TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO workshop_settings (
    id,
    legal_name,
    trade_name,
    cnpj,
    address,
    phone,
    email,
    updated_at
) VALUES (
    1,
    '',
    NULL,
    '',
    '',
    '',
    NULL,
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);
";

pub const MIGRATION_V2_SQL: &str = r"
ALTER TABLE service_order_items
    ADD COLUMN parent_item_id INTEGER REFERENCES service_order_items(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_service_order_items_parent_item_id
    ON service_order_items(parent_item_id);
";

pub const MIGRATION_V3_SQL: &str = r"
ALTER TABLE service_order_items ADD COLUMN side TEXT
    CHECK (side IS NULL OR (kind = 'service' AND side IN ('right', 'left', 'both')));
ALTER TABLE service_order_items ADD COLUMN position TEXT
    CHECK (position IS NULL OR (kind = 'service' AND position IN ('front', 'rear')));
ALTER TABLE service_order_items ADD COLUMN customer_supplied INTEGER NOT NULL DEFAULT 0
    CHECK (customer_supplied = 0 OR (kind = 'part' AND customer_supplied = 1));
ALTER TABLE service_order_items ADD COLUMN is_used INTEGER NOT NULL DEFAULT 0
    CHECK (is_used = 0 OR (kind = 'part' AND is_used = 1));
";
