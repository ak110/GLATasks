ALTER TABLE `client_operation` MODIFY COLUMN `request_id` varchar(41) NOT NULL;
--> statement-breakpoint
-- DDLの途中で停止しても、移し終えた表を飛ばして残りの要求IDを移せるようにする。
IF EXISTS (SELECT 1 FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'calorie_item' AND column_name = 'request_id') THEN
  INSERT INTO client_operation (user_id, request_id, target_id, created)
  SELECT i.user_id, CONCAT('item:', i.request_id), i.id, i.created
  FROM calorie_item i JOIN `user` u ON u.id = i.user_id
  WHERE i.request_id IS NOT NULL
  ON DUPLICATE KEY UPDATE target_id = client_operation.target_id;
  ALTER TABLE calorie_item DROP INDEX calorie_item_user_request_unique, DROP COLUMN request_id;
END IF;
--> statement-breakpoint
IF EXISTS (SELECT 1 FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'calorie_auto_record' AND column_name = 'request_id') THEN
  INSERT INTO client_operation (user_id, request_id, target_id, created)
  SELECT a.user_id, CONCAT('auto:', a.request_id), a.id, a.created
  FROM calorie_auto_record a JOIN `user` u ON u.id = a.user_id
  WHERE a.request_id IS NOT NULL
  ON DUPLICATE KEY UPDATE target_id = client_operation.target_id;
  ALTER TABLE calorie_auto_record DROP INDEX calorie_auto_record_user_request_unique, DROP COLUMN request_id;
END IF;
--> statement-breakpoint
-- 0023より前の記録にも要求IDがある。既に操作履歴があればそちらを優先する。
IF EXISTS (SELECT 1 FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'calorie_record' AND column_name = 'request_id') THEN
  INSERT INTO client_operation (user_id, request_id, target_id, created)
  SELECT r.user_id, r.request_id, r.id, r.created
  FROM calorie_record r JOIN `user` u ON u.id = r.user_id
  WHERE r.request_id IS NOT NULL
  ON DUPLICATE KEY UPDATE target_id = client_operation.target_id;
  ALTER TABLE calorie_record DROP INDEX calorie_record_user_request_unique, DROP COLUMN request_id;
END IF;
