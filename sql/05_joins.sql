USE student_placement_management;

-- ===========================================
-- INNER JOIN
-- Students with their Department
-- ===========================================

SELECT
    s.student_id,
    s.first_name,
    s.last_name,
    d.department_name,
    s.cgpa
FROM Students s
INNER JOIN Departments d
ON s.department_id = d.department_id;
-- ===========================================
-- Placement Drives with Company Names
-- ===========================================

SELECT
    pd.drive_id,
    c.company_name,
    pd.drive_date,
    pd.eligibility_cgpa
FROM Placement_Drives pd
INNER JOIN Companies c
ON pd.company_id = c.company_id;
-- ===========================================
-- Students Applied to Companies
-- ===========================================

SELECT
    s.first_name,
    s.last_name,
    c.company_name,
    a.status
FROM Applications a
INNER JOIN Students s
ON a.student_id = s.student_id
INNER JOIN Placement_Drives pd
ON a.drive_id = pd.drive_id
INNER JOIN Companies c
ON pd.company_id = c.company_id;
-- ===========================================
-- Interview Results
-- ===========================================

SELECT
    s.first_name,
    c.company_name,
    i.round_name,
    i.result
FROM Interviews i
INNER JOIN Applications a
ON i.application_id = a.application_id
INNER JOIN Students s
ON a.student_id = s.student_id
INNER JOIN Placement_Drives pd
ON a.drive_id = pd.drive_id
INNER JOIN Companies c
ON pd.company_id = c.company_id;
-- ===========================================
-- Students Who Received Offers
-- ===========================================

SELECT
    s.first_name,
    c.company_name,
    o.salary_lpa,
    o.offer_status
FROM Offers o
INNER JOIN Applications a
ON o.application_id = a.application_id
INNER JOIN Students s
ON a.student_id = s.student_id
INNER JOIN Placement_Drives pd
ON a.drive_id = pd.drive_id
INNER JOIN Companies c
ON pd.company_id = c.company_id;
