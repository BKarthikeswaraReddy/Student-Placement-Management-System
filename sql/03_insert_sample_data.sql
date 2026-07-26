USE student_placement_management;

-- =====================================
-- Insert Departments
-- =====================================

INSERT INTO Departments (department_name)
VALUES
('Computer Science'),
('Data Science'),
('Artificial Intelligence'),
('Information Technology'),
('Electronics');
-- =====================================
-- Insert Students
-- =====================================

INSERT INTO Students
(first_name, last_name, email, phone, gender, dob, cgpa, graduation_year, department_id)
VALUES
('Karthik','Reddy','karthik.reddy@gmail.com','9876543210','Male','2004-08-15',8.70,2027,2),
('Rahul','Sharma','rahul.sharma@gmail.com','9876543211','Male','2004-04-18',8.20,2027,1),
('Priya','Singh','priya.singh@gmail.com','9876543212','Female','2004-01-20',9.10,2027,3),
('Sneha','Patel','sneha.patel@gmail.com','9876543213','Female','2004-11-11',8.95,2027,2),
('Arjun','Kumar','arjun.kumar@gmail.com','9876543214','Male','2004-06-22',7.90,2027,4),
('Anjali','Verma','anjali.verma@gmail.com','9876543215','Female','2004-02-14',8.50,2027,5),
('Rohit','Yadav','rohit.yadav@gmail.com','9876543216','Male','2004-10-10',7.80,2027,1),
('Neha','Rao','neha.rao@gmail.com','9876543217','Female','2004-09-09',9.25,2027,2),
('Vikram','Joshi','vikram.joshi@gmail.com','9876543218','Male','2004-03-25',8.15,2027,3),
('Aisha','Khan','aisha.khan@gmail.com','9876543219','Female','2004-05-30',9.00,2027,4);
-- =====================================
-- Insert Companies
-- =====================================

INSERT INTO Companies
(company_name, industry, location, package_lpa)
VALUES
('TCS','IT Services','Bangalore',7.20),
('Infosys','IT Services','Hyderabad',8.00),
('Wipro','IT Services','Chennai',6.80),
('Accenture','Consulting','Bangalore',9.50),
('Capgemini','IT Services','Pune',7.80),
('Cognizant','IT Services','Hyderabad',8.40),
('Deloitte','Consulting','Bangalore',12.00),
('IBM','Technology','Bangalore',10.50);
-- =====================================
-- Insert Placement Drives
-- =====================================

INSERT INTO Placement_Drives
(company_id, drive_date, eligibility_cgpa)
VALUES
(1,'2026-08-01',7.00),
(2,'2026-08-05',7.50),
(3,'2026-08-10',6.50),
(4,'2026-08-15',8.00),
(5,'2026-08-20',7.20),
(6,'2026-08-25',7.80),
(7,'2026-09-01',8.50),
(8,'2026-09-05',8.00);
-- =====================================
-- Insert Applications
-- =====================================

INSERT INTO Applications
(student_id, drive_id, application_date, status)
VALUES
(1,1,'2026-07-20','Applied'),
(2,2,'2026-07-21','Shortlisted'),
(3,3,'2026-07-22','Applied'),
(4,4,'2026-07-23','Shortlisted'),
(5,5,'2026-07-24','Rejected'),
(6,6,'2026-07-25','Applied'),
(7,7,'2026-07-26','Shortlisted'),
(8,8,'2026-07-27','Applied'),
(9,1,'2026-07-28','Applied'),
(10,2,'2026-07-29','Shortlisted');
-- =====================================
-- Insert Interviews
-- =====================================

INSERT INTO Interviews
(application_id, round_name, interview_date, result)
VALUES
(1,'Technical','2026-08-02','Pass'),
(2,'Technical','2026-08-06','Pass'),
(3,'Technical','2026-08-11','Pending'),
(4,'HR','2026-08-16','Pass'),
(5,'Technical','2026-08-21','Fail'),
(6,'Technical','2026-08-26','Pending'),
(7,'HR','2026-09-02','Pass'),
(8,'Technical','2026-09-06','Pending'),
(9,'HR','2026-08-03','Pass'),
(10,'Technical','2026-08-07','Pass');
-- =====================================
-- Insert Offers
-- =====================================

INSERT INTO Offers
(application_id, offer_date, salary_lpa, offer_status)
VALUES
(1,'2026-08-05',7.20,'Accepted'),
(2,'2026-08-08',8.00,'Accepted'),
(4,'2026-08-18',9.50,'Accepted'),
(7,'2026-09-04',12.00,'Pending'),
(9,'2026-08-06',7.20,'Accepted'),
(10,'2026-08-10',8.00,'Pending');