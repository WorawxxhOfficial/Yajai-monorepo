CREATE TABLE "patient_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"patient_id" uuid NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"morning" time NOT NULL,
	"noon" time NOT NULL,
	"evening" time NOT NULL,
	"bedtime" time NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "patient_schedules" ADD CONSTRAINT "patient_schedules_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_schedules" ADD CONSTRAINT "patient_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "patient_schedules_patient_idx" ON "patient_schedules" USING btree ("patient_id","effective_at");