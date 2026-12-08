-- ============================================================================
-- Migration 006: Placely Platform Extension Tables (Additive Only)
-- Database: student_placement_management
-- Target Server: MySQL 8.0.43 (InnoDB, utf8mb4)
--
-- MANUAL PRE-EXECUTION VERIFICATION (Run BEFORE executing this script):
--   SELECT migration_id, migration_name, applied_at
--   FROM student_placement_management.schema_migrations
--   WHERE migration_name = '006_placely_extensions.sql';
--   -- Expected result: 0 rows. Do NOT run this script if a row is returned.
--
-- Strategy:
--   1. Strict CREATE TABLE and CREATE INDEX (no IF NOT EXISTS) so genuine
--      schema conflicts or partial remnants fail loudly.
--   2. Zero stored procedures created; zero ALTER TABLE statements on
--      existing tables; zero changes to existing legacy records, views,
--      or stored procedures.
--   3. Announcements and preparation resources enforce publishing consistency
--      via CHECK constraints:
--        - Unpublished (is_published = FALSE) => published_at IS NULL
--        - Published   (is_published = TRUE)  => published_at IS NOT NULL
--   4. Seeds default public analytics cohort privacy threshold
--      (`public_analytics_min_cohort_size = '5'`) in `institution_settings`.
--
-- Dependencies: Existing tables `students`, `users`, `schema_migrations`
--               (Migrations 001-005 must already be completed)
-- ============================================================================

USE student_placement_management;

-- ----------------------------------------------------------------------------
-- 1. Student Semester-Wise Academic Records
--    Stores per-semester SGPA, cumulative CGPA (DECIMAL(4,2) supports 10.00
--    without altering legacy students.cgpa), percentage, and semester backlogs.
--    FK: student_id (signed INT) -> students.student_id (signed INT)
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
        REFERENCES students(student_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 2. Official Placement Office Announcements
--    Defaults to unpublished (is_published = FALSE, published_at = NULL).
--    Publishing consistency is enforced at the database level:
--      - Publish   => SET is_published = TRUE,  published_at = CURRENT_TIMESTAMP
--      - Unpublish => SET is_published = FALSE, published_at = NULL
--    FK: created_by (signed INT NULL) -> users.user_id (signed INT)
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
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 3. Student Placement Preparation Resources
--    Defaults to unpublished (is_published = FALSE, published_at = NULL).
--    Publishing consistency is enforced at the database level:
--      - Publish   => SET is_published = TRUE,  published_at = CURRENT_TIMESTAMP
--      - Unpublish => SET is_published = FALSE, published_at = NULL
--    FK: created_by (signed INT NULL) -> users.user_id (signed INT)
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
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 4. Public Contact & Support Inquiries
--    Stores rate-limited submissions from the public Contact page for Admin
--    review and status tracking.
--    FK: reviewed_by (signed INT NULL) -> users.user_id (signed INT)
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
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 5. Configurable Institution Identity & Placement Rules (Multi-University Ready)
--    Key-value governance table supporting configurable university branding,
--    academic year, and privacy thresholds without code changes.
--    FK: updated_by (signed INT NULL) -> users.user_id (signed INT)
-- ----------------------------------------------------------------------------
CREATE TABLE institution_settings (
    setting_key VARCHAR(80) PRIMARY KEY,
    setting_value TEXT NULL,
    updated_by INT NULL DEFAULT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_institution_settings_updated_by FOREIGN KEY (updated_by)
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;

-- Default system privacy threshold for public aggregate analytics
-- (Cohorts smaller than this threshold are suppressed from public breakdowns)
INSERT INTO institution_settings (setting_key, setting_value)
VALUES ('public_analytics_min_cohort_size', '5');

-- ----------------------------------------------------------------------------
-- 6. Performance Indexes for Stage 1 Queries
-- ----------------------------------------------------------------------------
CREATE INDEX idx_semester_records_student_year
    ON student_semester_records(student_id, academic_year);

CREATE INDEX idx_announcements_feed
    ON announcements(is_published, audience, is_pinned, published_at);

CREATE INDEX idx_prep_resources_published_category
    ON preparation_resources(is_published, category, created_at);

CREATE INDEX idx_contact_inquiries_status_created
    ON contact_inquiries(status, created_at);

-- ----------------------------------------------------------------------------
-- 7. Record Completion in `schema_migrations`
--    Matches exact schema from Migration 001: migration_name VARCHAR(120) UNIQUE
-- ----------------------------------------------------------------------------
INSERT INTO schema_migrations (migration_name)
VALUES ('006_placely_extensions.sql');
