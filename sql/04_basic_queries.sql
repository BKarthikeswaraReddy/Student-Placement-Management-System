-- ===========================================
-- WHERE Clause
-- ===========================================

-- Students with CGPA greater than 8.5
SELECT *
FROM Students
WHERE cgpa > 8.5;

-- Companies located in Bangalore
SELECT *
FROM Companies
WHERE location = 'Bangalore';

-- ===========================================
-- ORDER BY
-- ===========================================

-- Students ordered by CGPA (Highest First)
SELECT *
FROM Students
ORDER BY cgpa DESC;

-- Companies ordered by Package
SELECT *
FROM Companies
ORDER BY package_lpa DESC;

-- ===========================================
-- LIMIT
-- ===========================================

-- Top 5 Students
SELECT *
FROM Students
LIMIT 5;

-- ===========================================
-- DISTINCT
-- ===========================================

-- Different Company Locations
SELECT DISTINCT location
FROM Companies;

-- ===========================================
-- LIKE
-- ===========================================

-- Students whose first name starts with 'A'
SELECT *
FROM Students
WHERE first_name LIKE 'A%';

-- ===========================================
-- BETWEEN
-- ===========================================

-- Students with CGPA between 8 and 9
SELECT *
FROM Students
WHERE cgpa BETWEEN 8.0 AND 9.0;

-- ===========================================
-- IN
-- ===========================================

-- Companies in Bangalore or Hyderabad
SELECT *
FROM Companies
WHERE location IN ('Bangalore','Hyderabad');