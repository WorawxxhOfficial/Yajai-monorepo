-- Patients created before schedule history existed get their current schedule as the first version.
INSERT INTO "patient_schedules" ("patient_id", "effective_at", "morning", "noon", "evening", "bedtime", "created_by")
SELECT "id", "created_at", "schedule_morning", "schedule_noon", "schedule_evening", "schedule_bedtime", "created_by"
FROM "patients" p
WHERE NOT EXISTS (SELECT 1 FROM "patient_schedules" s WHERE s."patient_id" = p."id");
