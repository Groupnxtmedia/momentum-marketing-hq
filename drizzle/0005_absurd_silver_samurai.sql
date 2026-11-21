ALTER TABLE `recurring_tasks` ADD `kpi_links` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
UPDATE `recurring_tasks`
SET `kpi_links` = json_array(json_object('code', `kpi_code`, 'units', MAX(1, `kpi_units`)))
WHERE `kpi_code` IS NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `kpi_links` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
UPDATE `tasks`
SET `kpi_links` = json_array(json_object('code', `kpi_code`, 'units', MAX(1, `kpi_units`)))
WHERE `kpi_code` IS NOT NULL;
