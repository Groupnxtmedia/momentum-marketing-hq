CREATE TABLE `recurring_task_occurrences` (
	`id` text PRIMARY KEY NOT NULL,
	`recurring_task_id` text NOT NULL,
	`task_id` text NOT NULL,
	`occurrence_date` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`recurring_task_id`) REFERENCES `recurring_tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_recurring_occurrence_date` ON `recurring_task_occurrences` (`recurring_task_id`,`occurrence_date`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_recurring_occurrence_task` ON `recurring_task_occurrences` (`task_id`);--> statement-breakpoint
CREATE TABLE `recurring_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`cadence` text NOT NULL,
	`days_of_week` text DEFAULT '[]' NOT NULL,
	`starts_on` text NOT NULL,
	`estimate_minutes` integer DEFAULT 30 NOT NULL,
	`kpi_code` text,
	`kpi_units` integer DEFAULT 1 NOT NULL,
	`priority` text DEFAULT 'medium' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_recurring_tasks_active_start` ON `recurring_tasks` (`active`,`starts_on`);