-- ============================================================================
-- Placely — Linux-Compatible MySQL 8.0 Full Baseline Schema Provisioning
-- ============================================================================
-- Purpose:
--   Provision a brand-new, EMPTY MySQL 8.0 database (staging or production)
--   with lowercase table names compatible with Linux (`lower_case_table_names = 0`)
--   and configurable database names (no hardcoded `USE` statements).
--
-- Scope:
--   - Consolidates `sql/02_create_tables.sql` (converted to lowercase) plus
--     historical migrations `001` through `006` and the `student_placement_details`
--     view into a single clean, managed-MySQL-safe script (no `CREATE PROCEDURE`
--     or `DELIMITER` blocks that require elevated binlog privileges).
--   - Uses strict `CREATE TABLE` (without `IF NOT EXISTS`) so running this
--     script accidentally against an already-populated database fails loudly.
--   - DO NOT run against an existing populated database.
--
-- Usage:
--   mysql --ssl-mode=VERIFY_CA --ssl-ca=/path/to/ca.pem \
--     -h <DB_HOST> -P <DB_PORT> -u <DB_USER> -p <TARGET_DB_NAME> \
--     < sql/provision/00_full_schema_linux_mysql8.sql
-- ============================================================================

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- ----------------------------------------------------------------------------
-- 1. Schema Migrations Tracking Table (Migration 001)
-- ----------------------------------------------------------------------------
CREATE TABLE schema_migrations (
    migration_id INT AUTO_INCREMENT PRIMARY KEY,
    migration_name VARCHAR(120) NOT NULL,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_schema_migrations_name UNIQUE (migration_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 2. Departments Table (Base Schema)
-- ----------------------------------------------------------------------------
CREATE TABLE departments (
    department_id INT AUTO_INCREMENT PRIMARY KEY,
    department_name VARCHAR(100) NOT NULL UNIQUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 3. Unified Users Table (Migration 001 + Index 005)
-- ----------------------------------------------------------------------------
CREATE TABLE users (
    user_id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(100) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('student', 'recruiter', 'admin') NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_users_email UNIQUE (email),
    INDEX idx_users_role_active (role, is_active)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 4. Companies Table (Base Schema + Migrations 002 & 005)
--    New companies default to 'Pending' verification.
-- ----------------------------------------------------------------------------
CREATE TABLE companies (
    company_id INT AUTO_INCREMENT PRIMARY KEY,
    company_name VARCHAR(100) NOT NULL,
    industry VARCHAR(100) NULL DEFAULT NULL,
    location VARCHAR(100) NULL DEFAULT NULL,
    package_lpa DECIMAL(5,2) NULL DEFAULT NULL,
    website VARCHAR(255) NULL DEFAULT NULL,
    description TEXT NULL,
    company_size VARCHAR(50) NULL DEFAULT NULL,
    verification_status ENUM('Legacy', 'Pending', 'Verified', 'Rejected') NOT NULL DEFAULT 'Pending',
    verified_by INT NULL DEFAULT NULL,
    verified_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_companies_verified_by FOREIGN KEY (verified_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_companies_verification_status (verification_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 5. Recruiters Table (Migrations 001 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE recruiters (
    recruiter_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    company_id INT NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    designation VARCHAR(100) NULL DEFAULT NULL,
    phone VARCHAR(15) NULL DEFAULT NULL,
    verification_status ENUM('Pending', 'Verified', 'Rejected') NOT NULL DEFAULT 'Pending',
    verified_by INT NULL DEFAULT NULL,
    verified_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_recruiters_user UNIQUE (user_id),
    CONSTRAINT fk_recruiters_user FOREIGN KEY (user_id)
        REFERENCES users(user_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_recruiters_company FOREIGN KEY (company_id)
        REFERENCES companies(company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_recruiters_verified_by FOREIGN KEY (verified_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_recruiters_company_verification (company_id, verification_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 6. Placement Officers (Admin) Table (Migration 001)
-- ----------------------------------------------------------------------------
CREATE TABLE placement_officers (
    officer_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    full_name VARCHAR(100) NOT NULL,
    designation VARCHAR(100) NOT NULL DEFAULT 'Placement Officer',
    phone VARCHAR(15) NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_placement_officers_user UNIQUE (user_id),
    CONSTRAINT fk_placement_officers_user FOREIGN KEY (user_id)
        REFERENCES users(user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 7. Students Table (Base Schema + Migrations 002 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE students (
    student_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NULL DEFAULT NULL,
    roll_number VARCHAR(30) NULL DEFAULT NULL,
    first_name VARCHAR(50) NOT NULL,
    last_name VARCHAR(50) NULL DEFAULT NULL,
    email VARCHAR(100) NOT NULL UNIQUE,
    phone VARCHAR(15) NULL UNIQUE,
    gender ENUM('Male', 'Female', 'Other') NULL DEFAULT NULL,
    dob DATE NULL DEFAULT NULL,
    cgpa DECIMAL(3,2) NULL DEFAULT NULL,
    graduation_year YEAR NULL DEFAULT NULL,
    current_semester TINYINT UNSIGNED NULL DEFAULT NULL,
    tenth_percentage DECIMAL(5,2) NULL DEFAULT NULL,
    twelfth_percentage DECIMAL(5,2) NULL DEFAULT NULL,
    active_backlogs TINYINT UNSIGNED NULL DEFAULT NULL,
    bio TEXT NULL,
    linkedin_url VARCHAR(255) NULL DEFAULT NULL,
    github_url VARCHAR(255) NULL DEFAULT NULL,
    portfolio_url VARCHAR(255) NULL DEFAULT NULL,
    profile_visible_to_recruiters BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    department_id INT NULL DEFAULT NULL,
    CONSTRAINT uq_students_user UNIQUE (user_id),
    CONSTRAINT uq_students_roll_number UNIQUE (roll_number),
    CONSTRAINT chk_students_cgpa CHECK (cgpa IS NULL OR (cgpa BETWEEN 0 AND 10)),
    CONSTRAINT chk_students_tenth_pct CHECK (tenth_percentage IS NULL OR (tenth_percentage BETWEEN 0 AND 100)),
    CONSTRAINT chk_students_twelfth_pct CHECK (twelfth_percentage IS NULL OR (twelfth_percentage BETWEEN 0 AND 100)),
    CONSTRAINT fk_students_department FOREIGN KEY (department_id)
        REFERENCES departments(department_id),
    CONSTRAINT fk_students_user FOREIGN KEY (user_id)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_student_cgpa (cgpa),
    INDEX idx_students_eligibility_search (department_id, graduation_year, cgpa, active_backlogs, profile_visible_to_recruiters)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 8. Master Skills Table (Migration 003)
-- ----------------------------------------------------------------------------
CREATE TABLE skills (
    skill_id INT AUTO_INCREMENT PRIMARY KEY,
    skill_name VARCHAR(80) NOT NULL,
    category VARCHAR(50) NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_skills_name UNIQUE (skill_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 9. Student Skills Junction Table (Migration 003)
-- ----------------------------------------------------------------------------
CREATE TABLE student_skills (
    student_id INT NOT NULL,
    skill_id INT NOT NULL,
    proficiency ENUM('Beginner', 'Intermediate', 'Advanced') NOT NULL DEFAULT 'Intermediate',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (student_id, skill_id),
    CONSTRAINT fk_student_skills_student FOREIGN KEY (student_id)
        REFERENCES students(student_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_student_skills_skill FOREIGN KEY (skill_id)
        REFERENCES skills(skill_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 10. Student Projects Table (Migration 003)
-- ----------------------------------------------------------------------------
CREATE TABLE student_projects (
    project_id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    title VARCHAR(150) NOT NULL,
    description TEXT NULL,
    tech_stack VARCHAR(255) NULL DEFAULT NULL,
    project_url VARCHAR(255) NULL DEFAULT NULL,
    repo_url VARCHAR(255) NULL DEFAULT NULL,
    start_date DATE NULL DEFAULT NULL,
    end_date DATE NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_student_projects_student FOREIGN KEY (student_id)
        REFERENCES students(student_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 11. Student Resumes Table (Migrations 003 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE student_resumes (
    resume_id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    original_filename VARCHAR(255) NOT NULL,
    stored_filename VARCHAR(255) NOT NULL,
    file_path VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size_bytes INT UNSIGNED NOT NULL,
    is_primary BOOLEAN NOT NULL DEFAULT TRUE,
    uploaded_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_student_resumes_stored UNIQUE (stored_filename),
    CONSTRAINT fk_student_resumes_student FOREIGN KEY (student_id)
        REFERENCES students(student_id) ON DELETE CASCADE ON UPDATE CASCADE,
    INDEX idx_student_resumes_student_primary (student_id, is_primary)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 12. Placement Drives Table (Base Schema + Migrations 002 & 005)
--     New drives default to approval_status='Pending' and status='Open'.
-- ----------------------------------------------------------------------------
CREATE TABLE placement_drives (
    drive_id INT AUTO_INCREMENT PRIMARY KEY,
    company_id INT NOT NULL,
    recruitment_type ENUM('Campus', 'Direct') NOT NULL DEFAULT 'Campus',
    recruiter_id INT NULL DEFAULT NULL,
    job_title VARCHAR(150) NULL DEFAULT NULL,
    job_description TEXT NULL,
    job_type ENUM('Full-Time', 'Internship', 'Intern-to-Hire') NULL DEFAULT NULL,
    work_mode ENUM('On-Site', 'Remote', 'Hybrid') NULL DEFAULT NULL,
    location VARCHAR(100) NULL DEFAULT NULL,
    package_lpa DECIMAL(5,2) NULL DEFAULT NULL,
    stipend_monthly DECIMAL(10,2) NULL DEFAULT NULL,
    openings INT UNSIGNED NULL DEFAULT NULL,
    drive_date DATE NULL DEFAULT NULL,
    eligibility_cgpa DECIMAL(3,2) NULL DEFAULT NULL,
    max_backlogs TINYINT UNSIGNED NULL DEFAULT NULL,
    min_graduation_year YEAR NULL DEFAULT NULL,
    max_graduation_year YEAR NULL DEFAULT NULL,
    application_deadline DATE NULL DEFAULT NULL,
    venue VARCHAR(150) NULL DEFAULT NULL,
    approval_status ENUM('Legacy', 'Pending', 'Approved', 'Rejected') NOT NULL DEFAULT 'Pending',
    approved_by INT NULL DEFAULT NULL,
    approved_at TIMESTAMP NULL DEFAULT NULL,
    status ENUM('Legacy', 'Draft', 'Open', 'Closed', 'Cancelled') NOT NULL DEFAULT 'Open',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_drives_company FOREIGN KEY (company_id)
        REFERENCES companies(company_id),
    CONSTRAINT fk_drives_recruiter FOREIGN KEY (recruiter_id)
        REFERENCES recruiters(recruiter_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_drives_approved_by FOREIGN KEY (approved_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_drives_visibility_filter (approval_status, status, recruitment_type, application_deadline),
    INDEX idx_drives_company_recruiter (company_id, recruiter_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 13. Drive Eligible Departments Junction Table (Migration 003)
-- ----------------------------------------------------------------------------
CREATE TABLE drive_eligible_departments (
    drive_id INT NOT NULL,
    department_id INT NOT NULL,
    PRIMARY KEY (drive_id, department_id),
    CONSTRAINT fk_drive_depts_drive FOREIGN KEY (drive_id)
        REFERENCES placement_drives(drive_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_drive_depts_department FOREIGN KEY (department_id)
        REFERENCES departments(department_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 14. Drive Required Skills Junction Table (Migration 003)
-- ----------------------------------------------------------------------------
CREATE TABLE drive_required_skills (
    drive_id INT NOT NULL,
    skill_id INT NOT NULL,
    is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (drive_id, skill_id),
    CONSTRAINT fk_drive_skills_drive FOREIGN KEY (drive_id)
        REFERENCES placement_drives(drive_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_drive_skills_skill FOREIGN KEY (skill_id)
        REFERENCES skills(skill_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 15. Applications Table (Base Schema + Migrations 002, 003 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE applications (
    application_id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    drive_id INT NOT NULL,
    application_date DATE NULL DEFAULT NULL,
    status ENUM(
        'Applied',
        'Under Review',
        'Shortlisted',
        'Interview Scheduled',
        'Selected',
        'Rejected',
        'Withdrawn'
    ) DEFAULT 'Applied',
    resume_id INT NULL DEFAULT NULL,
    cover_note TEXT NULL,
    reviewed_by INT NULL DEFAULT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_applications_student_drive UNIQUE (student_id, drive_id),
    CONSTRAINT fk_applications_student FOREIGN KEY (student_id)
        REFERENCES students(student_id),
    CONSTRAINT fk_applications_drive FOREIGN KEY (drive_id)
        REFERENCES placement_drives(drive_id),
    CONSTRAINT fk_applications_resume FOREIGN KEY (resume_id)
        REFERENCES student_resumes(resume_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_applications_reviewed_by FOREIGN KEY (reviewed_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_applications_drive_status (drive_id, status),
    INDEX idx_applications_student_status (student_id, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 16. Interviews Table (Base Schema + Migrations 002 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE interviews (
    interview_id INT AUTO_INCREMENT PRIMARY KEY,
    application_id INT NOT NULL,
    round_name VARCHAR(50) NULL DEFAULT NULL,
    interview_date DATE NULL DEFAULT NULL,
    interview_time TIME NULL DEFAULT NULL,
    interview_mode ENUM('In-Person', 'Online', 'Phone') NULL DEFAULT NULL,
    meeting_link_or_venue VARCHAR(255) NULL DEFAULT NULL,
    interviewer_name VARCHAR(100) NULL DEFAULT NULL,
    result ENUM('Pass', 'Fail', 'Pending') NULL DEFAULT NULL,
    feedback TEXT NULL,
    scheduled_by INT NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_interviews_application FOREIGN KEY (application_id)
        REFERENCES applications(application_id),
    CONSTRAINT fk_interviews_scheduled_by FOREIGN KEY (scheduled_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_interviews_application_date (application_id, interview_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 17. Offers Table (Base Schema + Migrations 002 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE offers (
    offer_id INT AUTO_INCREMENT PRIMARY KEY,
    application_id INT NOT NULL,
    offer_date DATE NULL DEFAULT NULL,
    salary_lpa DECIMAL(5,2) NULL DEFAULT NULL,
    offer_status ENUM('Accepted', 'Rejected', 'Pending') NULL DEFAULT NULL,
    joining_date DATE NULL DEFAULT NULL,
    response_deadline DATE NULL DEFAULT NULL,
    offer_letter_path VARCHAR(255) NULL DEFAULT NULL,
    issued_by INT NULL DEFAULT NULL,
    responded_at TIMESTAMP NULL DEFAULT NULL,
    remarks TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_offers_application FOREIGN KEY (application_id)
        REFERENCES applications(application_id),
    CONSTRAINT fk_offers_issued_by FOREIGN KEY (issued_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_offers_status_date (offer_status, offer_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 18. Sessions Table (Migrations 004 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE sessions (
    session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    expires INT UNSIGNED NOT NULL,
    data MEDIUMTEXT COLLATE utf8mb4_bin NULL,
    PRIMARY KEY (session_id),
    INDEX idx_sessions_expires (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- ----------------------------------------------------------------------------
-- 19. In-App Notifications Table (Migrations 004 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE notifications (
    notification_id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    title VARCHAR(150) NOT NULL,
    message TEXT NOT NULL,
    type VARCHAR(50) NULL DEFAULT NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_notifications_user FOREIGN KEY (user_id)
        REFERENCES users(user_id) ON DELETE CASCADE ON UPDATE CASCADE,
    INDEX idx_notifications_user_unread (user_id, is_read, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 20. Security & Administrative Audit Logs Table (Migrations 004 & 005)
-- ----------------------------------------------------------------------------
CREATE TABLE audit_logs (
    log_id INT AUTO_INCREMENT PRIMARY KEY,
    actor_user_id INT NULL DEFAULT NULL,
    action VARCHAR(100) NOT NULL,
    entity_type VARCHAR(50) NULL DEFAULT NULL,
    entity_id INT NULL DEFAULT NULL,
    details JSON NULL,
    ip_address VARCHAR(45) NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_audit_logs_actor FOREIGN KEY (actor_user_id)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_audit_logs_entity_created (entity_type, entity_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 21. Student Semester-Wise Academic Records (Migration 006)
-- ----------------------------------------------------------------------------
CREATE TABLE student_semester_records (
    record_id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    semester_number TINYINT UNSIGNED NOT NULL,
    sgpa DECIMAL(4,2) NULL DEFAULT NULL,
    cgpa_upto_semester DECIMAL(4,2) NULL DEFAULT NULL,
    percentage DECIMAL(5,2) NULL DEFAULT NULL,
    backlogs_in_semester TINYINT UNSIGNED NOT NULL DEFAULT 0,
    academic_year VARCHAR(20) NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_student_semester UNIQUE (student_id, semester_number),
    CONSTRAINT chk_semester_number CHECK (semester_number BETWEEN 1 AND 12),
    CONSTRAINT chk_semester_sgpa CHECK (sgpa IS NULL OR (sgpa BETWEEN 0 AND 10)),
    CONSTRAINT chk_semester_cgpa CHECK (cgpa_upto_semester IS NULL OR (cgpa_upto_semester BETWEEN 0 AND 10)),
    CONSTRAINT chk_semester_percentage CHECK (percentage IS NULL OR (percentage BETWEEN 0 AND 100)),
    CONSTRAINT fk_semester_records_student FOREIGN KEY (student_id)
        REFERENCES students(student_id) ON DELETE CASCADE ON UPDATE CASCADE,
    INDEX idx_semester_records_student_year (student_id, academic_year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 22. Official Placement Office Announcements (Migration 006)
-- ----------------------------------------------------------------------------
CREATE TABLE announcements (
    announcement_id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(180) NOT NULL,
    content TEXT NOT NULL,
    audience ENUM('Public', 'Student', 'Recruiter', 'All') NOT NULL DEFAULT 'Public',
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    created_by INT NULL DEFAULT NULL,
    published_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_announcements_publish_state CHECK (
        (is_published = FALSE AND published_at IS NULL)
        OR (is_published = TRUE AND published_at IS NOT NULL)
    ),
    CONSTRAINT fk_announcements_created_by FOREIGN KEY (created_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_announcements_feed (is_published, audience, is_pinned, published_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 23. Student Placement Preparation Resources (Migration 006)
-- ----------------------------------------------------------------------------
CREATE TABLE preparation_resources (
    resource_id INT AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(180) NOT NULL,
    category VARCHAR(60) NOT NULL,
    description TEXT NULL,
    resource_url VARCHAR(500) NULL DEFAULT NULL,
    is_published BOOLEAN NOT NULL DEFAULT FALSE,
    created_by INT NULL DEFAULT NULL,
    published_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT chk_prep_resources_publish_state CHECK (
        (is_published = FALSE AND published_at IS NULL)
        OR (is_published = TRUE AND published_at IS NOT NULL)
    ),
    CONSTRAINT fk_prep_resources_created_by FOREIGN KEY (created_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_prep_resources_published_category (is_published, category, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 24. Public Contact & Support Inquiries (Migration 006)
-- ----------------------------------------------------------------------------
CREATE TABLE contact_inquiries (
    inquiry_id INT AUTO_INCREMENT PRIMARY KEY,
    full_name VARCHAR(100) NOT NULL,
    email VARCHAR(100) NOT NULL,
    organization VARCHAR(120) NULL DEFAULT NULL,
    subject VARCHAR(180) NOT NULL,
    message TEXT NOT NULL,
    status ENUM('New', 'Reviewed', 'Resolved') NOT NULL DEFAULT 'New',
    reviewed_by INT NULL DEFAULT NULL,
    reviewed_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_contact_inquiries_reviewed_by FOREIGN KEY (reviewed_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_contact_inquiries_status_created (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ----------------------------------------------------------------------------
-- 25. Configurable Institution Settings (Migration 006)
-- ----------------------------------------------------------------------------
CREATE TABLE institution_settings (
    setting_key VARCHAR(80) PRIMARY KEY,
    setting_value TEXT NULL,
    updated_by INT NULL DEFAULT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_institution_settings_updated_by FOREIGN KEY (updated_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO institution_settings (setting_key, setting_value)
VALUES ('public_analytics_min_cohort_size', '5');

-- ----------------------------------------------------------------------------
-- 26. Reporting View (Lowercase Table References for Linux MySQL 8.0)
-- ----------------------------------------------------------------------------
CREATE VIEW student_placement_details AS
SELECT
    s.student_id,
    CONCAT(s.first_name, ' ', COALESCE(s.last_name, '')) AS student_name,
    d.department_name,
    c.company_name,
    o.salary_lpa,
    o.offer_status
FROM students s
JOIN departments d
    ON s.department_id = d.department_id
JOIN applications a
    ON s.student_id = a.student_id
JOIN placement_drives pd
    ON a.drive_id = pd.drive_id
JOIN companies c
    ON pd.company_id = c.company_id
LEFT JOIN offers o
    ON a.application_id = o.application_id;

-- ----------------------------------------------------------------------------
-- 27. Record Historical Baseline Migrations (001 through 006)
--     Ensures startup diagnostics and future migrations (007+) align cleanly.
-- ----------------------------------------------------------------------------
INSERT INTO schema_migrations (migration_name) VALUES
    ('001_create_auth_and_roles.sql'),
    ('002_extend_core_tables.sql'),
    ('003_create_student_portfolio_and_eligibility.sql'),
    ('004_create_sessions_notifications_audit.sql'),
    ('005_add_indexes_and_constraints.sql'),
    ('006_placely_extensions.sql');
