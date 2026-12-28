ALTER TABLE `timer` ADD `run_number` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `timer` ADD `started_by_tab_id` varchar(36);
