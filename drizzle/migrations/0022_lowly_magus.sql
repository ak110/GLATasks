CREATE TABLE `mcp_refresh_token` (
	`token_hash` varchar(64) NOT NULL,
	`family_id` varchar(36) NOT NULL,
	`user_id` int NOT NULL,
	`expires_at` timestamp NOT NULL,
	`used_at` timestamp,
	CONSTRAINT `mcp_refresh_token_token_hash` PRIMARY KEY(`token_hash`)
);
--> statement-breakpoint
ALTER TABLE `mcp_refresh_token` ADD CONSTRAINT `mcp_refresh_token_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `mcp_refresh_token_family_idx` ON `mcp_refresh_token` (`family_id`);--> statement-breakpoint
CREATE INDEX `mcp_refresh_token_expires_idx` ON `mcp_refresh_token` (`expires_at`);
