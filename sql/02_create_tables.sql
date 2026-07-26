-- =====================================================
-- Student Placement Management System
-- Create Tables
-- =====================================================

USE student_placement_management;

-- =====================================================
-- 1. Departments Table
-- =====================================================

CREATE TABLE Departments (
    department_id INT AUTO_INCREMENT PRIMARY KEY,
    department_name VARCHAR(100) NOT NULL UNIQUE
);

-- =====================================================
-- 2. Students Table
-- =====================================================

CREATE TABLE Students (
    student_id INT AUTO_INCREMENT PRIMARY KEY,
    first_name VARCHAR(50) NOT NULL,
    last_name VARCHAR(50),
    email VARCHAR(100) NOT NULL UNIQUE,
    phone VARCHAR(15) UNIQUE,
    gender ENUM('Male','Female','Other'),
    dob DATE,
    cgpa DECIMAL(3,2) CHECK (cgpa BETWEEN 0 AND 10),
    graduation_year YEAR,
    department_id INT,
    FOREIGN KEY (department_id)
        REFERENCES Departments(department_id)
);

-- =====================================================
-- 3. Companies Table
-- =====================================================

CREATE TABLE Companies (
    company_id INT AUTO_INCREMENT PRIMARY KEY,
    company_name VARCHAR(100) NOT NULL,
    industry VARCHAR(100),
    location VARCHAR(100),
    package_lpa DECIMAL(5,2)
);

-- =====================================================
-- 4. Placement Drives Table
-- =====================================================

CREATE TABLE Placement_Drives (
    drive_id INT AUTO_INCREMENT PRIMARY KEY,
    company_id INT NOT NULL,
    drive_date DATE,
    eligibility_cgpa DECIMAL(3,2),
    FOREIGN KEY (company_id)
        REFERENCES Companies(company_id)
);

-- =====================================================
-- 5. Applications Table
-- =====================================================

CREATE TABLE Applications (
    application_id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    drive_id INT NOT NULL,
    application_date DATE,
    status ENUM('Applied','Shortlisted','Rejected') DEFAULT 'Applied',

    FOREIGN KEY (student_id)
        REFERENCES Students(student_id),

    FOREIGN KEY (drive_id)
        REFERENCES Placement_Drives(drive_id)
);

-- =====================================================
-- 6. Interviews Table
-- =====================================================

CREATE TABLE Interviews (
    interview_id INT AUTO_INCREMENT PRIMARY KEY,
    application_id INT NOT NULL,
    round_name VARCHAR(50),
    interview_date DATE,
    result ENUM('Pass','Fail','Pending'),

    FOREIGN KEY (application_id)
        REFERENCES Applications(application_id)
);

-- =====================================================
-- 7. Offers Table
-- =====================================================

CREATE TABLE Offers (
    offer_id INT AUTO_INCREMENT PRIMARY KEY,
    application_id INT NOT NULL,
    offer_date DATE,
    salary_lpa DECIMAL(5,2),
    offer_status ENUM('Accepted','Rejected','Pending'),

    FOREIGN KEY (application_id)
        REFERENCES Applications(application_id)
);