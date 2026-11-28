ALTER TABLE `calorie_auto_record` ADD `request_id` varchar(36);--> statement-breakpoint
ALTER TABLE `calorie_record` ADD `request_id` varchar(36);--> statement-breakpoint
ALTER TABLE `calorie_auto_record` ADD CONSTRAINT `calorie_auto_record_user_request_unique` UNIQUE(`user_id`,`request_id`);--> statement-breakpoint
ALTER TABLE `calorie_record` ADD CONSTRAINT `calorie_record_user_request_unique` UNIQUE(`user_id`,`request_id`);
