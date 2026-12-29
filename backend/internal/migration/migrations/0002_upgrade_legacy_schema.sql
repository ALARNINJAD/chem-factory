-- 0002_upgrade_legacy_schema.sql
-- Idempotently upgrades the legacy five-table schema (users, materials,
-- inventory, market, mixes) to the current schema. Each statement is guarded
-- by information_schema so the file is a no-op on a fresh database and safe to
-- re-run. Legacy tables with rows are altered additively; users and inventory
-- are intentionally untouched.
--
-- Uses session variables and PREPARE/EXECUTE, which require all statements of a
-- migration file to run on the same connection.

-- materials: add gameplay columns in fresh-schema order.
SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'materials' AND column_name = 'type'),
  'DO 0',
  'ALTER TABLE `materials` ADD COLUMN `type` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL DEFAULT ''solid'' AFTER `mix_time`'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'materials' AND column_name = 'logo'),
  'DO 0',
  'ALTER TABLE `materials` ADD COLUMN `logo` varchar(4096) NOT NULL DEFAULT '''' AFTER `type`'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'materials' AND column_name = 'sold_count'),
  'DO 0',
  'ALTER TABLE `materials` ADD COLUMN `sold_count` bigint NOT NULL DEFAULT ''0'' AFTER `logo`'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'materials' AND index_name = 'idx_materials_ingredients'),
  'DO 0',
  'ALTER TABLE `materials` ADD UNIQUE KEY `idx_materials_ingredients` (`first_ingredient_id`,`second_ingredient_id`)'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.table_constraints WHERE constraint_schema = DATABASE() AND table_name = 'materials' AND constraint_name = 'chk_materials_sold_count' AND constraint_type = 'CHECK'),
  'DO 0',
  'ALTER TABLE `materials` ADD CONSTRAINT `chk_materials_sold_count` CHECK (`sold_count` >= 0)'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.table_constraints WHERE constraint_schema = DATABASE() AND table_name = 'materials' AND constraint_name = 'chk_materials_type' AND constraint_type = 'CHECK'),
  'DO 0',
  'ALTER TABLE `materials` ADD CONSTRAINT `chk_materials_type` CHECK (`type` IN (''solid'',''gas'',''liquid''))'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- market: add NPC buyout timestamp, unique user/material listing and lookup index.
SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'market' AND column_name = 'npc_buy_at'),
  'DO 0',
  'ALTER TABLE `market` ADD COLUMN `npc_buy_at` datetime(6) DEFAULT NULL AFTER `date_time`'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'market' AND index_name = 'idx_market_user_material'),
  'DO 0',
  'ALTER TABLE `market` ADD UNIQUE KEY `idx_market_user_material` (`user_id`,`material_id`)'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'market' AND index_name = 'idx_market_npc_buy_at'),
  'DO 0',
  'ALTER TABLE `market` ADD KEY `idx_market_npc_buy_at` (`npc_buy_at`)'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- mixes: add mixer columns, active-mix unique index and duration check.
SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'mixes' AND column_name = 'mixer_id'),
  'DO 0',
  'ALTER TABLE `mixes` ADD COLUMN `mixer_id` bigint unsigned DEFAULT NULL AFTER `date_time`'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'mixes' AND column_name = 'duration_seconds'),
  'DO 0',
  'ALTER TABLE `mixes` ADD COLUMN `duration_seconds` bigint NOT NULL DEFAULT ''0'' AFTER `mixer_id`'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'mixes' AND index_name = 'idx_mixes_mixer_active'),
  'DO 0',
  'ALTER TABLE `mixes` ADD UNIQUE KEY `idx_mixes_mixer_active` (`mixer_id`)'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'mixes' AND index_name = 'idx_mixes_mixer_id'),
  'DO 0',
  'ALTER TABLE `mixes` ADD KEY `idx_mixes_mixer_id` (`mixer_id`)'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @stmt = IF(
  EXISTS(SELECT 1 FROM information_schema.table_constraints WHERE constraint_schema = DATABASE() AND table_name = 'mixes' AND constraint_name = 'chk_mixes_duration_seconds' AND constraint_type = 'CHECK'),
  'DO 0',
  'ALTER TABLE `mixes` ADD CONSTRAINT `chk_mixes_duration_seconds` CHECK (`duration_seconds` >= 0)'
);
PREPARE stmt FROM @stmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
