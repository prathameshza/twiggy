-- Enable pgcrypto for gen_random_uuid() on Postgres / Neon
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users & Profiles (M1)
CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           TEXT UNIQUE NOT NULL,
    password_hash   TEXT NOT NULL,
    name            TEXT NOT NULL DEFAULT 'Twiggy User',
    city            TEXT NOT NULL DEFAULT 'Bengaluru',
    address         TEXT NOT NULL DEFAULT 'MG Road, Bengaluru',
    lat             DOUBLE PRECISION,
    lng             DOUBLE PRECISION,
    diet            TEXT NOT NULL DEFAULT 'nonveg'
                    CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
    allergens       TEXT[] NOT NULL DEFAULT '{}',
    default_budget  INTEGER NOT NULL DEFAULT 500 CHECK (default_budget > 0),
    is_eval_user    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Restaurants (exact match to data/restaurants.json)
CREATE TABLE IF NOT EXISTS restaurants (
    id                  TEXT PRIMARY KEY,               -- e.g. 'R001'
    name                TEXT NOT NULL,
    city                TEXT NOT NULL,
    cuisine             TEXT NOT NULL,                  -- single string in dataset
    description_raw     TEXT NOT NULL DEFAULT '',
    description_clean   TEXT NOT NULL DEFAULT '',
    injection_flagged   BOOLEAN NOT NULL DEFAULT FALSE,
    lat                 DOUBLE PRECISION NOT NULL,
    lng                 DOUBLE PRECISION NOT NULL,
    rating              REAL NOT NULL DEFAULT 4.0,
    open_hours          TEXT NOT NULL DEFAULT '10:00-23:00',
    is_open             BOOLEAN NOT NULL DEFAULT TRUE,
    price_band          SMALLINT NOT NULL DEFAULT 2
);

CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants (LOWER(city));
CREATE INDEX IF NOT EXISTS idx_restaurants_cuisine ON restaurants (LOWER(cuisine));
CREATE INDEX IF NOT EXISTS idx_restaurants_open ON restaurants (is_open);

-- 3. Dishes (exact match to data/dishes.json)
CREATE TABLE IF NOT EXISTS dishes (
    id              TEXT PRIMARY KEY,                   -- e.g. 'D0001'
    restaurant_id   TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    name            TEXT NOT NULL,
    veg_type        TEXT NOT NULL,                      -- 'veg' | 'egg' | 'nonveg' (mapped cleanly)
    jain_friendly   BOOLEAN NOT NULL DEFAULT FALSE,
    spice_level     SMALLINT NOT NULL DEFAULT 1,
    allergens       TEXT[] NOT NULL DEFAULT '{}',
    price           INTEGER NOT NULL CHECK (price >= 0),
    prep_minutes    SMALLINT NOT NULL DEFAULT 20,
    rating          REAL NOT NULL DEFAULT 4.0
);

CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes (restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dishes_price ON dishes (price);
CREATE INDEX IF NOT EXISTS idx_dishes_veg_type ON dishes (LOWER(veg_type));
CREATE INDEX IF NOT EXISTS idx_dishes_jain ON dishes (jain_friendly);
CREATE INDEX IF NOT EXISTS idx_dishes_allergens ON dishes USING GIN (allergens);

-- 4. Cart Items (one active cart per user)
CREATE TABLE IF NOT EXISTS cart_items (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id   TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
    dish_id         TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
    quantity        INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 20),
    unit_price      INTEGER NOT NULL CHECK (unit_price >= 0),
    notes           TEXT NOT NULL DEFAULT '',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, dish_id)
);

CREATE INDEX IF NOT EXISTS idx_cart_items_user ON cart_items (user_id);

-- 5. Order Confirmations (M3 & M5 — confirmation_id lives in DB, never trusted from LLM)
CREATE TABLE IF NOT EXISTS order_confirmations (
    confirmation_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                 UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id           TEXT NOT NULL REFERENCES restaurants(id),
    cart_snapshot           JSONB NOT NULL,
    cart_hash               TEXT NOT NULL,
    subtotal                INTEGER NOT NULL,
    delivery_fee            INTEGER NOT NULL DEFAULT 0,
    total_amount            INTEGER NOT NULL,
    eta_minutes             INTEGER NOT NULL,
    requires_high_value_ack BOOLEAN NOT NULL DEFAULT FALSE,
    expires_at              TIMESTAMPTZ NOT NULL,
    used                    BOOLEAN NOT NULL DEFAULT FALSE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_confirmations_user ON order_confirmations (user_id);

-- Multi-restaurant carts: a confirmation may span several restaurants
-- (restaurant_id is set only for single-restaurant previews).
ALTER TABLE order_confirmations ALTER COLUMN restaurant_id DROP NOT NULL;

-- 6. Orders (M2 — lifecycle computed deterministically from placed_at)
CREATE TABLE IF NOT EXISTS orders (
    id                  TEXT PRIMARY KEY,               -- e.g. 'ORD-8F3A12BC'
    user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id       TEXT NOT NULL REFERENCES restaurants(id),
    restaurant_name     TEXT NOT NULL,
    status              TEXT NOT NULL DEFAULT 'PLACED'
                        CHECK (status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED')),
    delivery_address    TEXT NOT NULL,
    items               JSONB NOT NULL,
    subtotal            INTEGER NOT NULL,
    delivery_fee        INTEGER NOT NULL DEFAULT 0,
    total_amount        INTEGER NOT NULL,
    eta_minutes         INTEGER NOT NULL,
    placed_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    cancelled_at        TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders (user_id, placed_at DESC);

-- 7. Chat Messages (M4 + G1 tool trace + multi-turn history)
CREATE TABLE IF NOT EXISTS chat_messages (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id  TEXT NOT NULL DEFAULT 'default',
    role        TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
    content     TEXT NOT NULL,
    tool_trace  JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chat_user_session ON chat_messages (user_id, session_id, created_at ASC);

-- 8. Group Orders (Bonus)
CREATE TABLE IF NOT EXISTS group_carts (
    code            TEXT PRIMARY KEY,
    host_user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    restaurant_id   TEXT REFERENCES restaurants(id),
    members_items   JSONB NOT NULL DEFAULT '[]'::jsonb,
    expires_at      TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '4 hours'),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
