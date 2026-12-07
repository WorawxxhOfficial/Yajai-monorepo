CREATE TYPE "public"."action_channel" AS ENUM('device', 'app', 'line_private', 'line_group', 'system');--> statement-breakpoint
CREATE TYPE "public"."actor_type" AS ENUM('user', 'line', 'system', 'device', 'operator');--> statement-breakpoint
CREATE TYPE "public"."food_timing" AS ENUM('before', 'after', 'none');--> statement-breakpoint
CREATE TYPE "public"."member_role" AS ENUM('patient', 'caregiver');--> statement-breakpoint
CREATE TYPE "public"."round_key" AS ENUM('morning', 'noon', 'evening', 'bedtime');--> statement-breakpoint
CREATE TYPE "public"."round_outcome" AS ENUM('on_time', 'late', 'confirmed', 'skipped', 'missed');--> statement-breakpoint
CREATE TYPE "public"."skip_reason" AS ENUM('doctor', 'hospital', 'away');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor_id" text,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "escalation_settings" (
	"patient_id" uuid PRIMARY KEY NOT NULL,
	"repeat_patient" smallint NOT NULL,
	"caregiver" smallint NOT NULL,
	"group_delay" smallint NOT NULL,
	"final_caregiver" smallint NOT NULL,
	"close_after" smallint NOT NULL,
	"night_start" time NOT NULL,
	"night_end" time NOT NULL,
	"hide_drug_names" boolean NOT NULL,
	"notify_group_on_taken" boolean NOT NULL,
	"low_stock_rounds" smallint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "escalation_group_delay" CHECK ("escalation_settings"."group_delay" in (20, 30, 45))
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"key" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"route" text NOT NULL,
	"request_hash" text NOT NULL,
	"status_code" integer,
	"response" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_user_id_key_pk" PRIMARY KEY("user_id","key")
);
--> statement-breakpoint
CREATE TABLE "login_failures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "medications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"name" text NOT NULL,
	"dose" text,
	"per_dose" smallint NOT NULL,
	"rounds" "round_key"[] NOT NULL,
	"food" "food_timing" NOT NULL,
	"note" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "medications_per_dose" CHECK ("medications"."per_dose" between 1 and 4),
	CONSTRAINT "medications_rounds_not_empty" CHECK (cardinality("medications"."rounds") > 0)
);
--> statement-breakpoint
CREATE TABLE "patient_members" (
	"patient_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "member_role" NOT NULL,
	"is_self" boolean DEFAULT false NOT NULL,
	"relation" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_members_patient_id_user_id_pk" PRIMARY KEY("patient_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "patients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"display_name" text NOT NULL,
	"initial" text NOT NULL,
	"age" smallint,
	"phone" text,
	"health_note_enc" text,
	"schedule_morning" time NOT NULL,
	"schedule_noon" time NOT NULL,
	"schedule_evening" time NOT NULL,
	"schedule_bedtime" time NOT NULL,
	"consent_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patients_schedule_order" CHECK ("patients"."schedule_noon" - "patients"."schedule_morning" >= interval '60 minutes'
    and "patients"."schedule_evening" - "patients"."schedule_noon" >= interval '60 minutes'
    and "patients"."schedule_bedtime" - "patients"."schedule_evening" >= interval '60 minutes')
);
--> statement-breakpoint
CREATE TABLE "round_records" (
	"patient_id" uuid NOT NULL,
	"date" date NOT NULL,
	"round" "round_key" NOT NULL,
	"outcome" "round_outcome",
	"outcome_at" timestamp with time zone,
	"by_user_id" uuid,
	"by_line_user_id" text,
	"via" "action_channel",
	"skip_reason" "skip_reason",
	"snoozes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"claimed_by_line_user_id" text,
	"claimed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "round_records_patient_id_date_round_pk" PRIMARY KEY("patient_id","date","round"),
	CONSTRAINT "round_records_skip_reason" CHECK (("round_records"."outcome" = 'skipped') = ("round_records"."skip_reason" is not null)),
	CONSTRAINT "round_records_outcome_at" CHECK (("round_records"."outcome" is null) = ("round_records"."outcome_at" is null))
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text,
	"password_hash" text,
	"google_sub" text,
	"display_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_lower" CHECK ("users"."email" = lower("users"."email"))
);
--> statement-breakpoint
ALTER TABLE "escalation_settings" ADD CONSTRAINT "escalation_settings_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medications" ADD CONSTRAINT "medications_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_members" ADD CONSTRAINT "patient_members_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_members" ADD CONSTRAINT "patient_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_records" ADD CONSTRAINT "round_records_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "round_records" ADD CONSTRAINT "round_records_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_log_target_idx" ON "audit_log" USING btree ("target_type","target_id","at");--> statement-breakpoint
CREATE INDEX "idempotency_keys_created_idx" ON "idempotency_keys" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "login_failures_email_at_idx" ON "login_failures" USING btree ("email","at");--> statement-breakpoint
CREATE INDEX "medications_patient_idx" ON "medications" USING btree ("patient_id");--> statement-breakpoint
CREATE INDEX "patient_members_user_idx" ON "patient_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_unique" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_unique" ON "users" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "users_google_sub_unique" ON "users" USING btree ("google_sub");