# Database Design

## Overview

The Student Placement Management System is designed using a relational database model. The database consists of seven main tables that are connected using Primary Keys and Foreign Keys.

---

## 1. Students

Purpose:
Stores the details of students participating in campus placements.

Attributes:
- student_id
- first_name
- last_name
- email
- phone
- gender
- dob
- cgpa
- graduation_year
- department_id

---

## 2. Departments

Purpose:
Stores department information.

Attributes:
- department_id
- department_name

---

## 3. Companies

Purpose:
Stores company information.

Attributes:
- company_id
- company_name
- industry
- location
- package_lpa

---

## 4. Placement_Drives

Purpose:
Stores placement drive details.

Attributes:
- drive_id
- company_id
- drive_date
- eligibility_cgpa

---

## 5. Applications

Purpose:
Stores which student applied for which placement drive.

Attributes:
- application_id
- student_id
- drive_id
- application_date
- status

---

## 6. Interviews

Purpose:
Stores interview information.

Attributes:
- interview_id
- application_id
- round_name
- interview_date
- result

---

## 7. Offers

Purpose:
Stores final job offers.

Attributes:
- offer_id
- application_id
- offer_date
- salary_lpa
- offer_status