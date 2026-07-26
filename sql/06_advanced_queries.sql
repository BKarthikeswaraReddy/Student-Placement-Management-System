USE student_placement_management;

-- ==========================================
-- COUNT()
-- ==========================================

SELECT COUNT(*) AS Total_Students
FROM Students;
-- ==========================================
-- AVG()
-- ==========================================

SELECT AVG(cgpa) AS Average_CGPA
FROM Students;
-- ==========================================
-- MAX()
-- ==========================================

SELECT MAX(package_lpa) AS Highest_Package
FROM Companies;
-- ==========================================
-- MIN()
-- ==========================================

SELECT MIN(package_lpa) AS Lowest_Package
FROM Companies;
-- ==========================================
-- Students per Department
-- ==========================================

SELECT
    d.department_name,
    COUNT(s.student_id) AS Total_Students
FROM Departments d
JOIN Students s
ON d.department_id = s.department_id
GROUP BY d.department_name;
-- ==========================================
-- Departments having more than one student
-- ==========================================

SELECT
    d.department_name,
    COUNT(s.student_id) AS Total_Students
FROM Departments d
JOIN Students s
ON d.department_id = s.department_id
GROUP BY d.department_name
HAVING COUNT(s.student_id) > 1;
-- ==========================================
-- Students having above average CGPA
-- ==========================================

SELECT
    first_name,
    last_name,
    cgpa
FROM Students
WHERE cgpa >
(
    SELECT AVG(cgpa)
    FROM Students
);
