ALTER TABLE scene_assets ADD COLUMN preview_sha256 VARCHAR(64);
ALTER TABLE scene_assets ADD COLUMN preview_file_size BIGINT;
ALTER TABLE scene_assets ADD COLUMN preview_point_count BIGINT;
