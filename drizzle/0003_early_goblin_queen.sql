CREATE TABLE `assistant_usage` (
	`scope` varchar(32) NOT NULL,
	`bucket` varchar(16) NOT NULL,
	`count` int unsigned NOT NULL DEFAULT 0,
	`updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `assistant_usage_scope_bucket_pk` PRIMARY KEY(`scope`,`bucket`)
);
