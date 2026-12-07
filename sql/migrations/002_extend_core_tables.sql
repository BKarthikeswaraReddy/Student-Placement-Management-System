-- ============================================================================
-- Migration 002: Extend Existing Core Tables (Additive & Legacy-Safe)
-- Database: student_placement_management
-- Strategy:
--   - Preserves all existing columns, constraints, views, procedures, and rows.
--   - Legacy students remain unlinked (user_id = NULL) until claimed/linked.
--   - Legacy companies are NOT auto-verified (verification_status = 'Legacy',
--     then default switched to 'Pending' for new records).
--   - Legacy placement drives are NOT auto-approved (approval_status = 'Legacy',
--     status = 'Legacy', job_title = NULL; then defaults switched to 'Pending'
--     and 'Open' for new records).
--   - Note: applications.resume_id is intentionally added in Migration 003
--     after student_resumes is created.
-- Dependencies: Migration 001 (`users`, `recruiters`)
-- ============================================================================

USE student_placement_management;

-- ----------------------------------------------------------------------------
-- 1. Extend `students`
-- ----------------------------------------------------------------------------
ALTER TABLE students
    ADD COLUMN user_id INT NULL DEFAULT NULL AFTER student_id,
    ADD COLUMN roll_number VARCHAR(30) NULL DEFAULT NULL AFTER user_id,
    ADD COLUMN current_semester TINYINT UNSIGNED NULL DEFAULT NULL AFTER graduation_year,
    ADD COLUMN tenth_percentage DECIMAL(5,2) NULL DEFAULT NULL AFTER current_semester,
    ADD COLUMN twelfth_percentage DECIMAL(5,2) NULL DEFAULT NULL AFTER tenth_percentage,
    -- NULL for existing legacy students; new student registrations require explicit backlog count (0 only when confirmed no active backlogs)
    ADD COLUMN active_backlogs TINYINT UNSIGNED NULL DEFAULT NULL AFTER twelfth_percentage,
    ADD COLUMN bio TEXT NULL AFTER active_backlogs,
    ADD COLUMN linkedin_url VARCHAR(255) NULL DEFAULT NULL AFTER bio,
    ADD COLUMN github_url VARCHAR(255) NULL DEFAULT NULL AFTER linkedin_url,
    ADD COLUMN portfolio_url VARCHAR(255) NULL DEFAULT NULL AFTER github_url,
    ADD COLUMN profile_visible_to_recruiters BOOLEAN NOT NULL DEFAULT FALSE AFTER portfolio_url,
    ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER profile_visible_to_recruiters,
    ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at,
    ADD CONSTRAINT uq_students_user UNIQUE (user_id),
    ADD CONSTRAINT uq_students_roll_number UNIQUE (roll_number),
    ADD CONSTRAINT chk_students_tenth_pct CHECK (tenth_percentage IS NULL OR (tenth_percentage BETWEEN 0 AND 100)),
    ADD CONSTRAINT chk_students_twelfth_pct CHECK (twelfth_percentage IS NULL OR (twelfth_percentage BETWEEN 0 AND 100)),
    ADD CONSTRAINT fk_students_user FOREIGN KEY (user_id)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE;

-- ----------------------------------------------------------------------------
-- 2. Extend `companies`
-- ----------------------------------------------------------------------------
ALTER TABLE companies
    ADD COLUMN website VARCHAR(255) NULL DEFAULT NULL AFTER package_lpa,
    ADD COLUMN description TEXT NULL AFTER website,
    ADD COLUMN company_size VARCHAR(50) NULL DEFAULT NULL AFTER description,
    ADD COLUMN verification_status ENUM('Legacy', 'Pending', 'Verified', 'Rejected') NOT NULL DEFAULT 'Legacy' AFTER company_size,
    ADD COLUMN verified_by INT NULL DEFAULT NULL AFTER verification_status,
    ADD COLUMN verified_at TIMESTAMP NULL DEFAULT NULL AFTER verified_by,
    ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER verified_at,
    ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at,
    ADD CONSTRAINT fk_companies_verified_by FOREIGN KEY (verified_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE;

-- Switch default to 'Pending' so all newly created companies require Admin verification
ALTER TABLE companies
    ALTER COLUMN verification_status SET DEFAULT 'Pending';

-- ----------------------------------------------------------------------------
-- 3. Extend `placement_drives` (Unified Campus Drives & Direct Recruitment Jobs)
-- ----------------------------------------------------------------------------
ALTER TABLE placement_drives
    ADD COLUMN recruitment_type ENUM('Campus', 'Direct') NOT NULL DEFAULT 'Campus' AFTER company_id,
    ADD COLUMN recruiter_id INT NULL DEFAULT NULL AFTER recruitment_type,
    ADD COLUMN job_title VARCHAR(150) NULL DEFAULT NULL AFTER recruiter_id,
    ADD COLUMN job_description TEXT NULL AFTER job_title,
    ADD COLUMN job_type ENUM('Full-Time', 'Internship', 'Intern-to-Hire') NULL DEFAULT NULL AFTER job_description,
    ADD COLUMN work_mode ENUM('On-Site', 'Remote', 'Hybrid') NULL DEFAULT NULL AFTER job_type,
    ADD COLUMN location VARCHAR(100) NULL DEFAULT NULL AFTER work_mode,
    ADD COLUMN package_lpa DECIMAL(5,2) NULL DEFAULT NULL AFTER location,
    ADD COLUMN stipend_monthly DECIMAL(10,2) NULL DEFAULT NULL AFTER package_lpa,
    ADD COLUMN openings INT UNSIGNED NULL DEFAULT NULL AFTER stipend_monthly,
    ADD COLUMN max_backlogs TINYINT UNSIGNED NULL DEFAULT NULL AFTER eligibility_cgpa,
    ADD COLUMN min_graduation_year YEAR NULL DEFAULT NULL AFTER max_backlogs,
    ADD COLUMN max_graduation_year YEAR NULL DEFAULT NULL AFTER min_graduation_year,
    ADD COLUMN application_deadline DATE NULL DEFAULT NULL AFTER max_graduation_year,
    ADD COLUMN venue VARCHAR(150) NULL DEFAULT NULL AFTER application_deadline,
    ADD COLUMN approval_status ENUM('Legacy', 'Pending', 'Approved', 'Rejected') NOT NULL DEFAULT 'Legacy' AFTER venue,
    ADD COLUMN approved_by INT NULL DEFAULT NULL AFTER approval_status,
    ADD COLUMN approved_at TIMESTAMP NULL DEFAULT NULL AFTER approved_by,
    ADD COLUMN status ENUM('Legacy', 'Draft', 'Open', 'Closed', 'Cancelled') NOT NULL DEFAULT 'Legacy' AFTER approved_at,
    ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER status,
    ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at,
    ADD CONSTRAINT fk_drives_recruiter FOREIGN KEY (recruiter_id)
        REFERENCES recruiters(recruiter_id) ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT fk_drives_approved_by FOREIGN KEY (approved_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE;

-- Switch defaults so all newly created jobs/drives (Campus and Direct) start as Pending approval
ALTER TABLE placement_drives
    ALTER COLUMN approval_status SET DEFAULT 'Pending',
    ALTER COLUMN status SET DEFAULT 'Open';

-- ----------------------------------------------------------------------------
-- 4. Extend `applications` (resume_id is added in Migration 003)
-- ----------------------------------------------------------------------------
ALTER TABLE applications
    MODIFY COLUMN status ENUM(
        'Applied',
        'Under Review',
        'Shortlisted',
        'Interview Scheduled',
        'Selected',
        'Rejected',
        'Withdrawn'
    ) DEFAULT 'Applied',
    ADD COLUMN cover_note TEXT NULL AFTER status,
    ADD COLUMN reviewed_by INT NULL DEFAULT NULL AFTER cover_note,
    ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER reviewed_by,
    ADD CONSTRAINT fk_applications_reviewed_by FOREIGN KEY (reviewed_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE;

-- ----------------------------------------------------------------------------
-- 5. Extend `interviews`
-- ----------------------------------------------------------------------------
ALTER TABLE interviews
    ADD COLUMN interview_time TIME NULL DEFAULT NULL AFTER interview_date,
    ADD COLUMN interview_mode ENUM('In-Person', 'Online', 'Phone') NULL DEFAULT NULL AFTER interview_time,
    ADD COLUMN meeting_link_or_venue VARCHAR(255) NULL DEFAULT NULL AFTER interview_mode,
    ADD COLUMN interviewer_name VARCHAR(100) NULL DEFAULT NULL AFTER meeting_link_or_venue,
    ADD COLUMN feedback TEXT NULL AFTER result,
    ADD COLUMN scheduled_by INT NULL DEFAULT NULL AFTER feedback,
    ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER scheduled_by,
    ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at,
    ADD CONSTRAINT fk_interviews_scheduled_by FOREIGN KEY (scheduled_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE;

-- ----------------------------------------------------------------------------
-- 6. Extend `offers`
-- ----------------------------------------------------------------------------
ALTER TABLE offers
    ADD COLUMN joining_date DATE NULL DEFAULT NULL AFTER offer_status,
    ADD COLUMN response_deadline DATE NULL DEFAULT NULL AFTER joining_date,
    ADD COLUMN offer_letter_path VARCHAR(255) NULL DEFAULT NULL AFTER response_deadline,
    ADD COLUMN issued_by INT NULL DEFAULT NULL AFTER offer_letter_path,
    ADD COLUMN responded_at TIMESTAMP NULL DEFAULT NULL AFTER issued_by,
    ADD COLUMN remarks TEXT NULL AFTER responded_at,
    ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER remarks,
    ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP AFTER created_at,
    ADD CONSTRAINT fk_offers_issued_by FOREIGN KEY (issued_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE;

-- Record completion of Migration 002
INSERT INTO schema_migrations (migration_name)
VALUES ('002_extend_core_tables.sql');
