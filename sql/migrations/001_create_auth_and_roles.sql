-- ============================================================================
-- Migration 001: Create Authentication & Role Profile Tables
-- Database: student_placement_management
-- Strategy: Additive only (no existing tables or records are modified)
-- Dependencies: Existing tables `companies`
-- ============================================================================

USE student_placement_management;

-- ----------------------------------------------------------------------------
-- 0. Schema Migrations Tracking Table
--    Records each migration ONLY after all statements in that file succeed.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_migrations (
    migration_id INT AUTO_INCREMENT PRIMARY KEY,
    migration_name VARCHAR(120) NOT NULL,
    applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_schema_migrations_name UNIQUE (migration_name)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 1. Unified Users Table (Authentication & RBAC)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    user_id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(100) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('student', 'recruiter', 'admin') NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT uq_users_email UNIQUE (email)
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 2. Recruiters Profile Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recruiters (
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
        REFERENCES users(user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB;

-- ----------------------------------------------------------------------------
-- 3. Placement Officers (Admin) Profile Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS placement_officers (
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
) ENGINE=InnoDB;

-- Record completion of Migration 001
INSERT INTO schema_migrations (migration_name)
VALUES ('001_create_auth_and_roles.sql');
