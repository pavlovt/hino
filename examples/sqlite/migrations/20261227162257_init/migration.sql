CREATE TABLE `bookings` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`workshop_id` integer NOT NULL,
	`email` text NOT NULL,
	`confirmed_at` integer,
	CONSTRAINT `fk_bookings_workshop_id_workshops_id_fk` FOREIGN KEY (`workshop_id`) REFERENCES `workshops`(`id`),
	CONSTRAINT `bookings_workshop_email` UNIQUE(`workshop_id`,`email`)
);
--> statement-breakpoint
CREATE TABLE `outbox_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`message_id` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`payload` text,
	`options` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`tried` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`due_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `workshops` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`title` text NOT NULL,
	`seats` integer NOT NULL,
	`version` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `outbox_messages_kind_tried_due_at_id_index` ON `outbox_messages` (`kind`,`tried`,`due_at`,`id`);