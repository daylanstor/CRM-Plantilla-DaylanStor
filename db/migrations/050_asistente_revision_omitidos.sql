-- Cuántos chats no se revisaron y por qué (juguetes no se revisan; chats sin producto definido).
ALTER TABLE assistant_review_runs ADD COLUMN IF NOT EXISTS skipped_toys integer NOT NULL DEFAULT 0;
ALTER TABLE assistant_review_runs ADD COLUMN IF NOT EXISTS skipped_no_product integer NOT NULL DEFAULT 0;
