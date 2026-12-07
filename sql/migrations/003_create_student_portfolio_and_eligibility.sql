-- ============================================================================
-- Migration 003: Student Portfolio, Resumes & Job Eligibility Tables
-- Database: student_placement_management
-- Strategy:
--   - Creates skills, student_skills, student_projects, student_resumes,
--     drive_eligible_departments, and drive_required_skills.
--   - Adds applications.resume_id FK AFTER student_resumes exists.
-- Dependencies: Existing tables (`students`, `departments`, `placement_drives`,
--               `applications`) and Migrations 001-002
-- ============================================================================

USE student_placement_management;

-- ----------------------------------------------------------------------------
-- 1. Master Skills Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS skills (
    skill_id INT AUTO_INCREMENT PRIMARY KEY,
    skill_name VARCHAR(80) NOT NULL,
    category VARCHAR(50) NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_skills_name UNIQUE (skill_name)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 2. Student Skills Junction Table (M:N)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS student_skills (
    student_id INT NOT NULL,
    skill_id INT NOT NULL,
    proficiency ENUM('Beginner', 'Intermediate', 'Advanced') NOT NULL DEFAULT 'Intermediate',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (student_id, skill_id),
    CONSTRAINT fk_student_skills_student FOREIGN KEY (student_id)
        REFERENCES students(student_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_student_skills_skill FOREIGN KEY (skill_id)
        REFERENCES skills(skill_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 3. Student Projects Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS student_projects (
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
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 4. Student Resumes Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS student_resumes (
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
        REFERENCES students(student_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 5. Link `applications.resume_id` to `student_resumes` (Ordered After Creation)
-- ----------------------------------------------------------------------------
ALTER TABLE applications
    ADD COLUMN resume_id INT NULL DEFAULT NULL AFTER status,
    ADD CONSTRAINT fk_applications_resume FOREIGN KEY (resume_id)
        REFERENCES student_resumes(resume_id) ON DELETE SET NULL ON UPDATE CASCADE;

-- ----------------------------------------------------------------------------
-- 6. Drive Eligible Departments Junction Table (M:N)
--    (Zero rows for a drive means all departments are eligible)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS drive_eligible_departments (
    drive_id INT NOT NULL,
    department_id INT NOT NULL,
    PRIMARY KEY (drive_id, department_id),
    CONSTRAINT fk_drive_depts_drive FOREIGN KEY (drive_id)
        REFERENCES placement_drives(drive_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_drive_depts_department FOREIGN KEY (department_id)
        REFERENCES departments(department_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 7. Drive Required Skills Junction Table (M:N)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS drive_required_skills (
    drive_id INT NOT NULL,
    skill_id INT NOT NULL,
    is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (drive_id, skill_id),
    CONSTRAINT fk_drive_skills_drive FOREIGN KEY (drive_id)
        REFERENCES placement_drives(drive_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_drive_skills_skill FOREIGN KEY (skill_id)
        REFERENCES skills(skill_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB;

-- Record completion of Migration 003
INSERT INTO schema_migrations (migration_name)
VALUES ('003_create_student_portfolio_and_eligibility.sql');
