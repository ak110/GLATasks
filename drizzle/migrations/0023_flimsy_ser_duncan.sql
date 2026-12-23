CREATE TABLE `client_operation` (
	`user_id` int NOT NULL,
	`request_id` varchar(36) NOT NULL,
	`target_id` int,
	`created` timestamp NOT NULL,
	CONSTRAINT `client_operation_user_id_request_id_pk` PRIMARY KEY(`user_id`,`request_id`)
);
--> statement-breakpoint
ALTER TABLE `client_operation` ADD CONSTRAINT `client_operation_user_id_user_id_fk` FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON DELETE cascade ON UPDATE no action;
