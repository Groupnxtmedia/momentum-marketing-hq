CREATE TABLE `task_parts` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`title` text NOT NULL,
	`scheduled_date` text,
	`status` text DEFAULT 'backlog' NOT NULL,
	`estimate_minutes` integer DEFAULT 30 NOT NULL,
	`actual_minutes` integer,
	`discrepancy_reason` text DEFAULT '' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`completed_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_task_parts_task_order` ON `task_parts` (`task_id`,`sort_order`);--> statement-breakpoint
CREATE INDEX `idx_task_parts_scheduled_status` ON `task_parts` (`scheduled_date`,`status`);--> statement-breakpoint
CREATE INDEX `idx_task_parts_completed_at` ON `task_parts` (`completed_at`);