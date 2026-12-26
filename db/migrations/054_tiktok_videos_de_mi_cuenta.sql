-- TikTok: además de subir videos, se pueden elegir videos ya publicados en tu cuenta (item_id). Esos no tienen video_id propio.
ALTER TABLE tiktok_videos ADD COLUMN IF NOT EXISTS item_id text;
ALTER TABLE tiktok_videos ADD COLUMN IF NOT EXISTS identity_id text;
ALTER TABLE tiktok_videos ALTER COLUMN video_id DROP NOT NULL;
