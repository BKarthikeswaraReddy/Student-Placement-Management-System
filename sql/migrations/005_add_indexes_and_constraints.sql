-- ============================================================================
-- Migration 005: Preflight Duplicate Check, Unique Constraints & Indexes
-- Database: student_placement_management
-- Strategy:
--   1. Runs a non-destructive preflight check for duplicate (student_id, drive_id)
--      rows in `applications`.
--   2. If ANY duplicates exist, reports them and HALTS migration immediately
--      with SQLSTATE 45000 WITHOUT deleting, merging, or modifying any records.
--   3. Only if zero duplicates exist, adds UNIQUE(student_id, drive_id) and
--      performance indexes across the expanded schema.
-- Dependencies: Migrations 001-004
-- ============================================================================

USE student_placement_management;

-- ----------------------------------------------------------------------------
-- 1. Preflight Check: Detect Duplicate (student_id, drive_id) in `applications`
-- ----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS sp_preflight_check_duplicate_applications;

DELIMITER $$

CREATE PROCEDURE sp_preflight_check_duplicate_applications()
BEGIN
    DECLARE duplicate_pair_count INT DEFAULT 0;

    SELECT COUNT(*) INTO duplicate_pair_count
    FROM (
        SELECT student_id, drive_id
        FROM applications
        GROUP BY student_id, drive_id
        HAVING COUNT(*) > 1
    ) AS dup_pairs;

    IF duplicate_pair_count > 0 THEN
        -- Report duplicates for manual review (read-only; no rows modified)
        SELECT
            student_id,
            drive_id,
            COUNT(*) AS duplicate_count,
            GROUP_CONCAT(application_id ORDER BY application_id) AS application_ids
        FROM applications
        GROUP BY student_id, drive_id
        HAVING COUNT(*) > 1;

        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'MIGRATION 005 HALTED: Duplicate (student_id, drive_id) rows in applications. Resolve manually before re-running.';
    END IF;
END $$

DELIMITER ;

-- Execute preflight check (halts script here if duplicates exist)
CALL sp_preflight_check_duplicate_applications();

-- Clean up temporary preflight procedure after successful check
DROP PROCEDURE IF EXISTS sp_preflight_check_duplicate_applications;

-- ----------------------------------------------------------------------------
-- 2. Add Unique Constraint on `applications(student_id, drive_id)`
--    (Reached ONLY when preflight check passes with 0 duplicates)
-- ----------------------------------------------------------------------------
ALTER TABLE applications
    ADD CONSTRAINT uq_applications_student_drive UNIQUE (student_id, drive_id);

-- ----------------------------------------------------------------------------
-- 3. Performance Indexes for Search, Filtering, Approvals & Analytics
-- ----------------------------------------------------------------------------
CREATE INDEX idx_users_role_active
    ON users(role, is_active);

CREATE INDEX idx_companies_verification_status
    ON companies(verification_status);

CREATE INDEX idx_recruiters_company_verification
    ON recruiters(company_id, verification_status);

CREATE INDEX idx_drives_visibility_filter
    ON placement_drives(approval_status, status, recruitment_type, application_deadline);

CREATE INDEX idx_drives_company_recruiter
    ON placement_drives(company_id, recruiter_id);

CREATE INDEX idx_students_eligibility_search
    ON students(department_id, graduation_year, cgpa, active_backlogs, profile_visible_to_recruiters);

CREATE INDEX idx_applications_drive_status
    ON applications(drive_id, status);

CREATE INDEX idx_applications_student_status
    ON applications(student_id, status);

CREATE INDEX idx_interviews_application_date
    ON interviews(application_id, interview_date);

CREATE INDEX idx_offers_status_date
    ON offers(offer_status, offer_date);

CREATE INDEX idx_student_resumes_student_primary
    ON student_resumes(student_id, is_primary);

CREATE INDEX idx_notifications_user_unread
    ON notifications(user_id, is_read, created_at);

CREATE INDEX idx_audit_logs_entity_created
    ON audit_logs(entity_type, entity_id, created_at);

CREATE INDEX idx_sessions_expires
    ON sessions(expires);

-- Record completion of Migration 005
INSERT INTO schema_migrations (migration_name)
VALUES ('005_add_indexes_and_constraints.sql');
