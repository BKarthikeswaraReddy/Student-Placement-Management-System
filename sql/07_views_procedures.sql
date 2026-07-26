USE student_placement_management;

-- ==========================================
-- View: Student Placement Details
-- ==========================================

CREATE VIEW Student_Placement_Details AS
SELECT
    s.student_id,
    CONCAT(s.first_name, ' ', s.last_name) AS student_name,
    d.department_name,
    c.company_name,
    o.salary_lpa,
    o.offer_status
FROM Students s
JOIN Departments d
    ON s.department_id = d.department_id
JOIN Applications a
    ON s.student_id = a.student_id
JOIN Placement_Drives pd
    ON a.drive_id = pd.drive_id
JOIN Companies c
    ON pd.company_id = c.company_id
LEFT JOIN Offers o
    ON a.application_id = o.application_id;
SELECT * FROM Student_Placement_Details;
DELIMITER $$

CREATE PROCEDURE GetStudentsByDepartment
(
    IN dept_name VARCHAR(100)
)
BEGIN

SELECT
    s.student_id,
    s.first_name,
    s.last_name,
    s.cgpa
FROM Students s
JOIN Departments d
ON s.department_id = d.department_id
WHERE d.department_name = dept_name;

END $$

DELIMITER ;
CALL GetStudentsByDepartment('Data Science');
CREATE INDEX idx_student_cgpa
ON Students(cgpa);