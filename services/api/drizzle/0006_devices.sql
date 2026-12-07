CREATE TYPE "public"."device_command_type" AS ENUM('dispense', 'pair_confirm', 'refill_goto', 'refill_end', 'skip_slot', 'snooze_until', 'home', 'test_sound', 'reload_config');--> statement-breakpoint
CREATE TABLE "device_commands" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" text NOT NULL,
	"type" "device_command_type" NOT NULL,
	"payload" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone,
	"acked_at" timestamp with time zone,
	"result" text,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" text NOT NULL,
	"boot_id" text NOT NULL,
	"seq" integer NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"claim_code_hash" text NOT NULL,
	"secret_hash" text NOT NULL,
	"patient_id" uuid,
	"fw" text,
	"last_seen_at" timestamp with time zone,
	"slot" smallint,
	"tray_has_pills" boolean DEFAULT false NOT NULL,
	"rssi" smallint,
	"config_version" integer DEFAULT 1 NOT NULL,
	"claim_failures" smallint DEFAULT 0 NOT NULL,
	"claim_window_start" timestamp with time zone,
	"claim_locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "devices_id_format" CHECK ("devices"."id" ~ '^YJ-[0-9A-Z]{4}$'),
	CONSTRAINT "devices_slot_range" CHECK ("devices"."slot" between 0 and 28)
);
--> statement-breakpoint
CREATE TABLE "pairing_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_id" text NOT NULL,
	"patient_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "refill_cycles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"start_date" date NOT NULL,
	"plan" smallint[] NOT NULL,
	"slot_pills" smallint[] NOT NULL,
	"step" smallint DEFAULT 0 NOT NULL,
	"ready_slot" smallint,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_events" ADD CONSTRAINT "device_events_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pairing_requests" ADD CONSTRAINT "pairing_requests_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pairing_requests" ADD CONSTRAINT "pairing_requests_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pairing_requests" ADD CONSTRAINT "pairing_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refill_cycles" ADD CONSTRAINT "refill_cycles_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refill_cycles" ADD CONSTRAINT "refill_cycles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "device_commands_pending_idx" ON "device_commands" USING btree ("device_id","acked_at","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "device_events_dedupe" ON "device_events" USING btree ("device_id","boot_id","seq");--> statement-breakpoint
CREATE INDEX "device_events_received_idx" ON "device_events" USING btree ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_patient_unique" ON "devices" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "pairing_requests_device_idx" ON "pairing_requests" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "refill_cycles_patient_idx" ON "refill_cycles" USING btree ("patient_id","completed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "refill_cycles_one_open" ON "refill_cycles" USING btree ("patient_id") WHERE "refill_cycles"."completed_at" is null and "refill_cycles"."cancelled_at" is null;