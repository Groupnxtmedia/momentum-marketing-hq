CREATE TABLE `channels` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`short_label` text NOT NULL,
	`active` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `daily_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`log_date` text NOT NULL,
	`total_assigned` integer NOT NULL,
	`completed_count` integer NOT NULL,
	`planned_minutes` integer NOT NULL,
	`actual_minutes` integer NOT NULL,
	`snapshot` text DEFAULT '[]' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_daily_logs_date` ON `daily_logs` (`log_date`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`scheduled_date` text,
	`status` text DEFAULT 'backlog' NOT NULL,
	`estimate_minutes` integer DEFAULT 30 NOT NULL,
	`actual_minutes` integer,
	`discrepancy_reason` text DEFAULT '' NOT NULL,
	`kpi_code` text,
	`kpi_units` integer DEFAULT 1 NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`completed_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_tasks_scheduled_status` ON `tasks` (`scheduled_date`,`status`);--> statement-breakpoint
CREATE INDEX `idx_tasks_status_created` ON `tasks` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_tasks_completed_at` ON `tasks` (`completed_at`);