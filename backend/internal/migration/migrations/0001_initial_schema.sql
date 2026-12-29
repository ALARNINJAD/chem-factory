-- 0001_initial_schema.sql
-- Creates the ten application tables for a fresh database. Existing tables are
-- left untouched (IF NOT EXISTS) so legacy databases are upgraded by 0002.

CREATE TABLE IF NOT EXISTS `inventory` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `material_id` bigint unsigned NOT NULL,
  `amount` bigint NOT NULL,
  `date_time` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uni_inventory_id` (`id`),
  KEY `idx_inventory_user_id` (`user_id`),
  KEY `idx_inventory_material_id` (`material_id`),
  CONSTRAINT `chk_inventory_amount` CHECK (`amount` >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `inventory_slots` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `slot_index` bigint NOT NULL,
  `capacity` bigint NOT NULL DEFAULT '10',
  `material_id` bigint unsigned DEFAULT NULL,
  `amount` bigint NOT NULL DEFAULT '0',
  `date_time` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_inventory_slots_user_slot` (`user_id`,`slot_index`),
  UNIQUE KEY `uni_inventory_slots_id` (`id`),
  KEY `idx_inventory_slots_user_id` (`user_id`),
  KEY `idx_inventory_slots_material_id` (`material_id`),
  CONSTRAINT `chk_inventory_slots_amount` CHECK (((`material_id` IS NULL) AND (`amount` = 0)) OR ((`material_id` IS NOT NULL) AND (`amount` >= 1))),
  CONSTRAINT `chk_inventory_slots_capacity` CHECK (`capacity` IN (10,20)),
  CONSTRAINT `chk_inventory_slots_slot_index` CHECK (`slot_index` >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `market` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL,
  `material_id` bigint unsigned NOT NULL,
  `amount` bigint NOT NULL,
  `date_time` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `npc_buy_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uni_market_id` (`id`),
  UNIQUE KEY `idx_market_user_material` (`user_id`,`material_id`),
  KEY `idx_market_user_id` (`user_id`),
  KEY `idx_market_material_id` (`material_id`),
  KEY `idx_market_npc_buy_at` (`npc_buy_at`),
  CONSTRAINT `chk_market_amount` CHECK (`amount` >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `market_slots` (
  `user_id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `total` bigint NOT NULL DEFAULT '10',
  PRIMARY KEY (`user_id`),
  CONSTRAINT `chk_market_slots_total` CHECK (`total` IN (10,20))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `material_favorites` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `material_id` bigint unsigned NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_favorites_user_material` (`user_id`,`material_id`),
  UNIQUE KEY `uni_material_favorites_id` (`id`),
  KEY `idx_material_favorites_user_id` (`user_id`),
  KEY `idx_material_favorites_material_id` (`material_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `materials` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned DEFAULT NULL,
  `first_ingredient_id` bigint unsigned DEFAULT NULL,
  `second_ingredient_id` bigint unsigned DEFAULT NULL,
  `name` varchar(191) NOT NULL,
  `price` bigint NOT NULL,
  `mix_time` bigint DEFAULT NULL,
  `type` varchar(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin NOT NULL DEFAULT 'solid',
  `logo` varchar(4096) NOT NULL DEFAULT '',
  `sold_count` bigint NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uni_materials_id` (`id`),
  UNIQUE KEY `uni_materials_name` (`name`),
  UNIQUE KEY `idx_materials_ingredients` (`first_ingredient_id`,`second_ingredient_id`),
  KEY `idx_materials_user_id` (`user_id`),
  KEY `idx_materials_first_ingredient_id` (`first_ingredient_id`),
  KEY `idx_materials_second_ingredient_id` (`second_ingredient_id`),
  CONSTRAINT `chk_materials_first_ingredient_id` CHECK (`first_ingredient_id` <= `second_ingredient_id`),
  CONSTRAINT `chk_materials_mix_time` CHECK (`mix_time` >= 0),
  CONSTRAINT `chk_materials_price` CHECK (`price` >= 0),
  CONSTRAINT `chk_materials_second_ingredient_id` CHECK (`first_ingredient_id` <= `second_ingredient_id`),
  CONSTRAINT `chk_materials_sold_count` CHECK (`sold_count` >= 0),
  CONSTRAINT `chk_materials_type` CHECK (`type` IN ('solid','gas','liquid'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mixers` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `slot_index` bigint NOT NULL,
  `tier` bigint NOT NULL DEFAULT '0',
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `upgraded_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `idx_mixers_user_slot` (`user_id`,`slot_index`),
  UNIQUE KEY `uni_mixers_id` (`id`),
  KEY `idx_mixers_user_id` (`user_id`),
  CONSTRAINT `chk_mixers_slot_index` CHECK (`slot_index` >= 1 AND `slot_index` <= 4),
  CONSTRAINT `chk_mixers_tier` CHECK (`tier` >= 0 AND `tier` <= 7)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `mixes` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `first_ingredient_id` bigint unsigned DEFAULT NULL,
  `second_ingredient_id` bigint unsigned DEFAULT NULL,
  `amount` bigint NOT NULL,
  `date_time` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `mixer_id` bigint unsigned DEFAULT NULL,
  `duration_seconds` bigint NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uni_mixes_id` (`id`),
  UNIQUE KEY `idx_mixes_mixer_active` (`mixer_id`),
  KEY `idx_mixes_user_id` (`user_id`),
  KEY `idx_mixes_first_ingredient_id` (`first_ingredient_id`),
  KEY `idx_mixes_second_ingredient_id` (`second_ingredient_id`),
  KEY `idx_mixes_mixer_id` (`mixer_id`),
  CONSTRAINT `chk_mixes_amount` CHECK (10 >= `amount` AND `amount` >= 1),
  CONSTRAINT `chk_mixes_duration_seconds` CHECK (`duration_seconds` >= 0),
  CONSTRAINT `chk_mixes_first_ingredient_id` CHECK (`first_ingredient_id` <= `second_ingredient_id`),
  CONSTRAINT `chk_mixes_second_ingredient_id` CHECK (`first_ingredient_id` <= `second_ingredient_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `robot_events` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint unsigned NOT NULL,
  `material_id` bigint unsigned NOT NULL,
  `market_id` bigint unsigned NOT NULL,
  `amount` bigint NOT NULL,
  `price` bigint NOT NULL,
  `created_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  `acknowledged_at` datetime(6) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uni_robot_events_id` (`id`),
  KEY `idx_robot_events_user_ack` (`user_id`,`acknowledged_at`),
  KEY `idx_robot_events_material_id` (`material_id`),
  CONSTRAINT `chk_robot_events_amount` CHECK (`amount` >= 1),
  CONSTRAINT `chk_robot_events_price` CHECK (`price` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `id` bigint unsigned NOT NULL AUTO_INCREMENT,
  `username` varchar(191) NOT NULL,
  `password` longtext NOT NULL,
  `balance` bigint DEFAULT '0',
  `xp` bigint DEFAULT '0',
  `level` bigint DEFAULT '1',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uni_users_id` (`id`),
  UNIQUE KEY `uni_users_username` (`username`),
  CONSTRAINT `chk_users_balance` CHECK (`balance` >= 0),
  CONSTRAINT `chk_users_level` CHECK (`level` >= 1),
  CONSTRAINT `chk_users_xp` CHECK (`xp` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
