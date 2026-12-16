'use strict';

const { AppError } = require('../middleware/error.middleware');
const { matchesBoundaryTerm } = require('./aiIntelligence.service');

const ALLOWED_PREP_CATEGORIES = Object.freeze([
  'technical',
  'project',
  'sql_python',
  'behavioral',
]);

const SKILL_ALIASES = Object.freeze({
  'node.js': ['nodejs', 'node js'],
  react: ['reactjs', 'react.js'],
  postgresql: ['postgres'],
  javascript: ['ecmascript'],
  kubernetes: ['k8s'],
  aws: ['amazon web services'],
  gcp: ['google cloud', 'google cloud platform'],
  mongodb: ['mongo'],
  'c++': ['cpp'],
  'c#': ['csharp'],
  '.net': ['dotnet', 'asp.net'],
  html: ['html5'],
  css: ['css3'],
  go: ['golang'],
  express: ['express.js', 'expressjs'],
  'next.js': ['nextjs'],
});

const TECHNICAL_KEYWORDS_LEXICON = Object.freeze([
  'REST API',
  'GraphQL',
  'Microservices',
  'CI/CD',
  'Unit Testing',
  'Integration Testing',
  'Agile',
  'Scrum',
  'OOP',
  'Data Structures',
  'Algorithms',
  'System Design',
  'SQL',
  'NoSQL',
  'Relational Database',
  'Database Normalization',
  'Indexing',
  'ACID',
  'Transactions',
  'Cloud',
  'Linux',
  'Git',
  'GitHub',
  'Docker',
  'Kubernetes',
  'MVC',
  'JWT',
  'OAuth',
  'Authentication',
  'Authorization',
  'RBAC',
  'Machine Learning',
  'Deep Learning',
  'NLP',
  'Data Visualization',
  'ETL',
  'Responsive Design',
  'Accessibility',
  'Performance Optimization',
  'Caching',
  'Redis',
  'WebSockets',
  'Security',
  'Encryption',
  'Debugging',
]);

const TECHNICAL_QUESTION_BANK = Object.freeze({
  javascript: [
    {
      difficulty: 'foundational',
      question:
        'Explain the JavaScript event loop, microtask queue, and macrotask queue with an example involving Promises and setTimeout.',
      answer_guidance:
        'Describe the call stack, Web/Node APIs, microtask execution priority (Promise callbacks) over macrotasks (timers), and trace a concrete execution order.',
      preparation_hints: [
        'Contrast synchronous stack frames with asynchronous callbacks.',
        'Explain why unhandled Promise rejections should always be caught.',
      ],
    },
    {
      difficulty: 'intermediate',
      question:
        'How do closures work in JavaScript, and what practical use cases or memory pitfalls should developers watch out for?',
      answer_guidance:
        'Define lexical scoping, show a practical encapsulation or factory function example, and mention avoiding unintended retained references.',
      preparation_hints: [
        'Compare var, let, and const scoping inside loops.',
        'Give a short example such as memoization or private state.',
      ],
    },
  ],
  'node.js': [
    {
      difficulty: 'intermediate',
      question:
        'How does Node.js handle concurrent I/O on a single JavaScript thread, and when can CPU-bound work block the event loop?',
      answer_guidance:
        'Explain libuv non-blocking I/O, the thread pool for certain operations, event-loop starvation from heavy synchronous work, and mitigation via worker threads or async streaming.',
      preparation_hints: [
        'Discuss streams for processing large files without exhausting memory.',
        'Mention proper error-handling middleware in Express applications.',
      ],
    },
  ],
  react: [
    {
      difficulty: 'intermediate',
      question:
        'How does React decide when to re-render a component, and how do keys, state placement, and memoization prevent unnecessary work?',
      answer_guidance:
        'Explain reconciliation, stable unique keys in lists, lifting state only as high as needed, and when useMemo/useCallback actually help vs add overhead.',
      preparation_hints: [
        'Avoid using array indices as keys for dynamic reordered lists.',
        'Explain effect cleanup in useEffect to avoid memory leaks or stale requests.',
      ],
    },
  ],
  python: [
    {
      difficulty: 'foundational',
      question:
        'What is the difference between mutable and immutable types in Python, and why are mutable default function arguments a common bug?',
      answer_guidance:
        'Contrast list/dict/set with tuple/str/int, explain default argument evaluation at function definition time, and show the standard None sentinel pattern.',
      preparation_hints: [
        'Discuss shallow vs deep copies (copy vs deepcopy).',
        'Mention time complexity differences between list lookup and set/dict lookup.',
      ],
    },
  ],
  java: [
    {
      difficulty: 'intermediate',
      question:
        'How do HashMap and ConcurrentHashMap work internally in Java, and why must equals() and hashCode() remain consistent?',
      answer_guidance:
        'Walk through hashing, bucket collisions, treeification in modern JDKs, contract between equals() and hashCode(), and thread safety trade-offs.',
      preparation_hints: [
        'Mention immutability advantages for map keys.',
        'Contrast ArrayList vs LinkedList access and insertion trade-offs.',
      ],
    },
  ],
  c: [
    {
      difficulty: 'intermediate',
      question:
        'Explain the difference between stack and heap memory in C, and how you prevent dangling pointers, buffer overflows, and memory leaks.',
      answer_guidance:
        'Compare automatic storage duration with malloc/free lifetimes, boundary checks on buffers, setting freed pointers to NULL, and using tools like Valgrind or AddressSanitizer.',
      preparation_hints: [
        'Review pointer arithmetic and array decay.',
        'Discuss undefined behavior and safe string handling functions.',
      ],
    },
  ],
  'c++': [
    {
      difficulty: 'intermediate',
      question:
        'What is RAII in C++, and how do smart pointers (unique_ptr, shared_ptr, weak_ptr) enforce safe resource ownership?',
      answer_guidance:
        'Tie resource acquisition and deterministic cleanup to object lifetimes, explain exclusive vs shared ownership, and show how weak_ptr breaks reference cycles.',
      preparation_hints: [
        'Contrast pass-by-value, pass-by-reference, and move semantics.',
        'Review virtual destructors in polymorphic base classes.',
      ],
    },
  ],
  'c#': [
    {
      difficulty: 'intermediate',
      question:
        'How do async/await and Task work in C#/.NET, and why should async void be avoided outside event handlers?',
      answer_guidance:
        'Explain non-blocking state-machine continuations, exception propagation through Task, and deadlock risks when mixing synchronous .Result/.Wait() with async code.',
      preparation_hints: [
        'Discuss dependency injection lifetimes (Transient, Scoped, Singleton).',
        'Review LINQ deferred execution vs immediate materialization.',
      ],
    },
  ],
  '.net': [
    {
      difficulty: 'intermediate',
      question:
        'How does the ASP.NET Core middleware pipeline process an HTTP request, and why does middleware ordering matter?',
      answer_guidance:
        'Trace request entry and response unwind, emphasizing ordering for exception handling, HTTPS redirection, routing, authentication, and authorization.',
      preparation_hints: [
        'Review model validation and parameterized data access.',
        'Discuss scoped vs singleton services in dependency injection.',
      ],
    },
  ],
  go: [
    {
      difficulty: 'intermediate',
      question:
        'How do goroutines, channels, and context.Context coordinate concurrent work and graceful cancellation in Go?',
      answer_guidance:
        'Explain lightweight goroutine scheduling, buffered vs unbuffered channels, select statements, and propagating timeouts/cancellations with context.',
      preparation_hints: [
        'Discuss preventing goroutine leaks and detecting races with go test -race.',
        'Contrast explicit error returns with panic/recover.',
      ],
    },
  ],
  sql: [
    {
      difficulty: 'intermediate',
      question:
        'Explain the difference between INNER JOIN, LEFT JOIN, and correlated subqueries, and how B-tree indexes speed up filtering and joins.',
      answer_guidance:
        'Compare row preservation semantics, explain index selectivity and composite index leftmost-prefix rules, and mention verifying query plans with EXPLAIN.',
      preparation_hints: [
        'Distinguish WHERE filtering from HAVING filtering on aggregates.',
        'Explain why parameterized queries prevent SQL injection.',
      ],
    },
  ],
  mysql: [
    {
      difficulty: 'intermediate',
      question:
        'How do InnoDB transactions, isolation levels, and foreign-key constraints protect data integrity during concurrent updates?',
      answer_guidance:
        'Cover ACID properties, row-level locking, SELECT ... FOR UPDATE when preventing race conditions, and rollback behavior on multi-step failures.',
      preparation_hints: [
        'Explain primary clustered index vs secondary index lookups.',
        'Discuss using EXPLAIN to diagnose full table scans.',
      ],
    },
  ],
  mongodb: [
    {
      difficulty: 'intermediate',
      question:
        'When should you embed subdocuments versus reference separate collections in MongoDB, and how do indexes affect document queries?',
      answer_guidance:
        'Evaluate read/write ratios, document growth limits, update atomicity, and compound indexing for common access patterns.',
      preparation_hints: [
        'Discuss aggregation pipeline stages ($match early to reduce work).',
        'Compare schema flexibility with application-level validation.',
      ],
    },
  ],
  docker: [
    {
      difficulty: 'foundational',
      question:
        'How do Docker images, layers, and multi-stage builds work, and what practices keep production containers small and secure?',
      answer_guidance:
        'Explain copy-on-write layer caching, separating build dependencies from runtime images, running as a non-root user, and keeping secrets out of Dockerfiles.',
      preparation_hints: [
        'Contrast containers with virtual machines.',
        'Mention .dockerignore and pinning base image versions.',
      ],
    },
  ],
  aws: [
    {
      difficulty: 'intermediate',
      question:
        'How do IAM least-privilege policies, VPC subnets, and security groups work together to secure a web application on AWS?',
      answer_guidance:
        'Explain role-based credentials instead of static keys, separating public load balancers from private application/database subnets, and stateful security group rules.',
      preparation_hints: [
        'Discuss private object storage access via pre-signed URLs or backend proxies.',
        'Mention logging and monitoring basics (CloudWatch).',
      ],
    },
  ],
  'machine learning': [
    {
      difficulty: 'intermediate',
      question:
        'How do you detect and prevent overfitting and data leakage when training and evaluating a supervised machine learning model?',
      answer_guidance:
        'Explain train/validation/test splits, fitting scalers/encoders only on training folds, cross-validation, regularization, and choosing appropriate metrics for imbalanced data.',
      preparation_hints: [
        'Contrast precision, recall, F1-score, and ROC-AUC.',
        'Discuss baseline models before trying complex architectures.',
      ],
    },
  ],
  'data structures': [
    {
      difficulty: 'foundational',
      question:
        'Compare hash tables, balanced binary search trees, and heaps in terms of lookup, insertion, and ordered traversal complexity.',
      answer_guidance:
        'State average and worst-case Big-O bounds and give one concrete scenario where each structure is the best choice.',
      preparation_hints: [
        'Practice analyzing both time and auxiliary space complexity.',
        'Mention edge cases such as empty input, duplicates, and skew.',
      ],
    },
  ],
  'system design': [
    {
      difficulty: 'applied',
      question:
        'How would you design a rate-limited REST API with pagination, input validation, and safe error handling for a multi-role web application?',
      answer_guidance:
        'Cover stateless/session authentication, RBAC middleware, parameterized queries, cursor/offset pagination limits, structured 4xx/5xx responses, and audit logging.',
      preparation_hints: [
        'Start by clarifying functional requirements, scale, and security boundaries.',
        'Discuss database indexing and avoiding N+1 query patterns.',
      ],
    },
  ],
});

const SQL_PYTHON_BANK = Object.freeze([
  {
    focus_tag: 'SQL',
    difficulty: 'intermediate',
    question:
      'Write or explain a SQL query to find the top 3 departments by average accepted salary while excluding departments with fewer than 5 students.',
    answer_guidance:
      'Use JOINs cleanly, filter accepted offers appropriately, GROUP BY department, enforce COUNT(DISTINCT student_id) >= 5 in HAVING, and ORDER BY average salary DESC LIMIT 3.',
    preparation_hints: [
      'Remember WHERE runs before aggregation and HAVING runs after GROUP BY.',
      'Handle NULL values cleanly when computing averages.',
    ],
  },
  {
    focus_tag: 'SQL',
    difficulty: 'applied',
    question:
      'Why does adding an index speed up SELECT queries but slow down INSERT/UPDATE operations, and how do you inspect whether a query uses an index?',
    answer_guidance:
      'Explain B-tree maintenance overhead on writes vs logarithmic lookup on reads, covering indexes, and reading EXPLAIN output (type, key, rows).',
    preparation_hints: [
      'Avoid wrapping indexed columns in functions inside WHERE clauses.',
      'Review composite index column order.',
    ],
  },
  {
    focus_tag: 'Python',
    difficulty: 'foundational',
    question:
      'Compare list comprehensions and generators in Python. When should you use a generator expression instead of building a full list in memory?',
    answer_guidance:
      'Explain eager allocation vs lazy iteration via yield/generator expressions, especially when streaming large files or pipelines.',
    preparation_hints: [
      'Note that generators are single-pass iterators.',
      'Mention time and space trade-offs.',
    ],
  },
  {
    focus_tag: 'Python',
    difficulty: 'intermediate',
    question:
      'How would you deduplicate a list of records in Python while preserving original order, and what is the time and space complexity of your approach?',
    answer_guidance:
      'Use a seen set (or dict.fromkeys for hashable items) for O(n) time and O(n) space rather than nested loops with O(n^2) time.',
    preparation_hints: [
      'Clarify what makes two records duplicates (full item vs key field).',
      'Discuss edge cases like empty lists or missing keys.',
    ],
  },
]);

const BEHAVIORAL_BANK = Object.freeze([
  {
    focus_tag: 'Behavioral — Debugging & Ownership',
    difficulty: 'foundational',
    question:
      'Tell me about a difficult bug or technical obstacle you encountered during coursework or a personal build. How did you diagnose and fix it?',
    answer_guidance:
      'Structure your answer with STAR (Situation, Task, Action, Result): focus on how you isolated the root cause systematically rather than guessing.',
    preparation_hints: [
      'Explain what diagnostic checks or tests confirmed the fix.',
      'Share one habit you changed afterward to prevent similar bugs.',
    ],
  },
  {
    focus_tag: 'Behavioral — Collaboration',
    difficulty: 'foundational',
    question:
      'Describe a time when you worked in a team and disagreed on a technical approach or task split. How did you reach a decision?',
    answer_guidance:
      'Highlight respectful communication, comparing trade-offs objectively, listening to teammates, and aligning on a clear outcome.',
    preparation_hints: [
      'Avoid blaming teammates; emphasize shared goals and evidence.',
      'Keep the story concise (about 90 seconds).',
    ],
  },
  {
    focus_tag: 'Behavioral — Learning Agility',
    difficulty: 'foundational',
    question:
      'Tell me about a time you had to learn a new tool, language, or concept quickly to meet a deadline. How did you approach it?',
    answer_guidance:
      'Explain how you broke the topic into fundamentals, built a small working prototype or tested assumptions early, and verified correctness.',
    preparation_hints: [
      'Mention documentation, debugging, and verification steps you relied on.',
      'Connect your learning process to how you ramp up in a new codebase.',
    ],
  },
  {
    focus_tag: 'Behavioral — Feedback & Growth',
    difficulty: 'foundational',
    question:
      'Share an example of constructive feedback you received on your code, design, or presentation, and how you applied it.',
    answer_guidance:
      'Show openness to critique, concrete changes you made in response, and measurable improvement in subsequent work.',
    preparation_hints: [
      'Be honest and specific without being overly self-critical.',
      'Highlight how code reviews improve quality for the whole team.',
    ],
  },
]);

function skillMatchesText(text, skillName) {
  if (!text || !skillName) return false;
  if (matchesBoundaryTerm(text, skillName)) return true;
  const aliases = SKILL_ALIASES[String(skillName).trim().toLowerCase()];
  if (!aliases) return false;
  return aliases.some((alias) => matchesBoundaryTerm(text, alias));
}

/**
 * Pure deterministic Resume Text Analysis.
 * Never echoes raw resume text, local file paths, or personal contact values.
 */
function analyzeResumeText({
  extractedText,
  pageCount = 1,
  pagesParsed = 1,
  truncated = false,
  catalogSkills = [],
  studentSkills = [],
  targetDrive = null,
  targetDriveSkills = [],
  activeOpenDriveSkills = [],
}) {
  const normalizedText = String(extractedText || '').replace(/\r\n/g, '\n').trim();
  const words = normalizedText ? normalizedText.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const alnumCount = (normalizedText.match(/[a-z0-9]/gi) || []).length;

  if (alnumCount < 20 || wordCount < 5) {
    throw new AppError(
      'No readable text could be extracted from this PDF resume. Please upload a text-based PDF rather than a scanned image.',
      422
    );
  }

  const profileSkillMap = new Map();
  for (const s of studentSkills) {
    profileSkillMap.set(Number(s.skill_id), {
      skill_id: Number(s.skill_id),
      skill_name: s.skill_name,
      category: s.category || null,
      proficiency: s.proficiency || 'Intermediate',
    });
  }

  // Detect skills from authoritative DB skills catalog using boundary-safe matching
  const detectedSkills = [];
  const detectedSkillIds = new Set();
  const seenCatalogIds = new Set();

  for (const skill of catalogSkills) {
    const skillId = Number(skill.skill_id);
    if (!Number.isFinite(skillId) || seenCatalogIds.has(skillId)) continue;
    seenCatalogIds.add(skillId);

    if (skillMatchesText(normalizedText, skill.skill_name)) {
      detectedSkillIds.add(skillId);
      detectedSkills.push({
        skill_id: skillId,
        skill_name: skill.skill_name,
        category: skill.category || null,
        in_student_profile: profileSkillMap.has(skillId),
      });
    }
  }

  detectedSkills.sort((a, b) => a.skill_name.localeCompare(b.skill_name));

  // Detect relevant technical keywords from curated lexicon
  const technicalKeywords = TECHNICAL_KEYWORDS_LEXICON.filter((kw) =>
    matchesBoundaryTerm(normalizedText, kw)
  ).sort((a, b) => a.localeCompare(b));

  // Profile vs resume reconciliation
  const profileSkillsNotInResume = [];
  for (const ps of profileSkillMap.values()) {
    if (!detectedSkillIds.has(ps.skill_id)) {
      profileSkillsNotInResume.push({
        skill_id: ps.skill_id,
        skill_name: ps.skill_name,
        category: ps.category,
        proficiency: ps.proficiency,
      });
    }
  }
  profileSkillsNotInResume.sort((a, b) => a.skill_name.localeCompare(b.skill_name));

  const resumeSkillsNotInProfile = detectedSkills
    .filter((s) => !s.in_student_profile)
    .map((s) => ({
      skill_id: s.skill_id,
      skill_name: s.skill_name,
      category: s.category,
    }));

  // Missing or underrepresented skills against target drive or active verified open drives
  const missingSkills = [];
  if (targetDrive && Array.isArray(targetDriveSkills)) {
    for (const rs of targetDriveSkills) {
      const skillId = Number(rs.skill_id);
      if (detectedSkillIds.has(skillId)) continue;
      missingSkills.push({
        skill_id: skillId,
        skill_name: rs.skill_name,
        category: rs.category || null,
        priority: rs.is_mandatory ? 'mandatory' : 'optional',
        demanded_by_drives: 1,
        in_student_profile: profileSkillMap.has(skillId),
      });
    }
    missingSkills.sort(
      (a, b) =>
        (a.priority === 'mandatory' ? 0 : 1) - (b.priority === 'mandatory' ? 0 : 1) ||
        a.skill_name.localeCompare(b.skill_name)
    );
  } else if (Array.isArray(activeOpenDriveSkills)) {
    for (const ds of activeOpenDriveSkills) {
      const skillId = Number(ds.skill_id);
      if (detectedSkillIds.has(skillId)) continue;
      missingSkills.push({
        skill_id: skillId,
        skill_name: ds.skill_name,
        category: ds.category || null,
        priority: Number(ds.mandatory_drives || 0) > 0 ? 'mandatory' : 'optional',
        demanded_by_drives: Number(ds.demanded_by_drives || 1),
        in_student_profile: profileSkillMap.has(skillId),
      });
    }
    missingSkills.sort(
      (a, b) =>
        (a.priority === 'mandatory' ? 0 : 1) - (b.priority === 'mandatory' ? 0 : 1) ||
        b.demanded_by_drives - a.demanded_by_drives ||
        a.skill_name.localeCompare(b.skill_name)
    );
  }

  const cappedMissingSkills = missingSkills.slice(0, 12);

  // Structural completeness checks (booleans only — zero PII or text echoed)
  const sections = {
    contact_indicators:
      /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(normalizedText) ||
      /\b(linkedin|github|portfolio|phone|mobile)\b/i.test(normalizedText) ||
      /\+?\d[\d\s\-()]{8,14}\d/.test(normalizedText),
    education:
      /\b(education|academic|university|college|b\.?\s?tech|b\.?\s?e\.?|b\.?\s?sc|m\.?\s?tech|mca|bca|cgpa|gpa|degree|graduation)\b/i.test(
        normalizedText
      ),
    skills:
      /\b(skills|technical\s+skills|technologies|tech\s+stack|core\s+competencies|programming\s+languages)\b/i.test(
        normalizedText
      ),
    projects:
      /\b(projects|academic\s+projects|personal\s+projects|capstone|key\s+projects)\b/i.test(
        normalizedText
      ),
    experience_or_internship:
      /\b(experience|work\s+experience|internship|internships|employment|industrial\s+training)\b/i.test(
        normalizedText
      ),
  };

  const signals = {
    quantified_impact:
      /(\b\d+(\.\d+)?\s?%|\b\d+\s?(x|ms|sec|seconds|users|requests|records|hours|clients)\b|\b(improved|reduced|increased|optimized|achieved|scaled|built|served)\b[^.\n]{0,50}\b\d+)/i.test(
        normalizedText
      ),
    action_verbs:
      /\b(designed|developed|implemented|built|architected|optimized|deployed|automated|tested|integrated|refactored|engineered|analyzed|created|maintained)\b/i.test(
        normalizedText
      ),
  };

  let completenessScore = 0;
  if (sections.contact_indicators) completenessScore += 15;
  if (sections.education) completenessScore += 20;
  if (sections.skills) completenessScore += 15;
  if (sections.projects) completenessScore += 20;
  if (sections.experience_or_internship) completenessScore += 10;
  if (signals.quantified_impact) completenessScore += 10;
  if (signals.action_verbs) completenessScore += 10;

  const wordCountAssessment =
    wordCount < 180 ? 'concise' : wordCount <= 850 ? 'optimal' : 'dense';

  const observations = [];
  if (sections.education) {
    observations.push('Education/academic details section detected.');
  } else {
    observations.push('No clear Education section heading or degree keywords were detected.');
  }

  if (sections.skills) {
    observations.push('Dedicated technical skills section detected.');
  } else {
    observations.push('No clear Technical Skills section heading was detected.');
  }

  if (sections.projects) {
    observations.push('Projects section detected.');
  } else {
    observations.push('No clear Projects section heading was detected.');
  }

  if (sections.experience_or_internship) {
    observations.push('Experience or internship section detected.');
  } else {
    observations.push(
      'No Experience/Internship section heading was detected (optional for freshers if projects and coursework are highlighted clearly).'
    );
  }

  if (pageCount > 2) {
    observations.push(
      `Resume spans ${pageCount} pages; campus recruitment resumes are typically strongest at 1 to 2 pages.`
    );
  }

  if (truncated) {
    observations.push(
      `Analysis was bounded to the first ${pagesParsed} page(s) to ensure reliable processing.`
    );
  }

  // Prioritized deterministic improvement suggestions (strictly grounded)
  const suggestions = [];

  if (!sections.contact_indicators) {
    suggestions.push({
      priority: 'high',
      category: 'completeness',
      message:
        'Ensure your resume clearly includes contact details (email, phone, and optional GitHub/LinkedIn links) in selectable text.',
    });
  }

  if (!sections.education) {
    suggestions.push({
      priority: 'high',
      category: 'completeness',
      message:
        'Add a clearly labeled Education section with your degree, institution, graduation year, and verified CGPA/percentage.',
    });
  }

  if (!sections.projects) {
    suggestions.push({
      priority: 'high',
      category: 'completeness',
      message:
        'Add a Projects section describing authentic academic or personal projects you actually built, including the technologies used.',
    });
  }

  if (!sections.skills) {
    suggestions.push({
      priority: 'medium',
      category: 'completeness',
      message:
        'Include a scannable Technical Skills section grouped by languages, frameworks, databases, and tools.',
    });
  }

  if (cappedMissingSkills.length > 0) {
    const topMissingNames = cappedMissingSkills
      .slice(0, 4)
      .map((s) => s.skill_name)
      .join(', ');
    suggestions.push({
      priority: cappedMissingSkills.some((s) => s.priority === 'mandatory') ? 'high' : 'medium',
      category: 'skills_alignment',
      message: targetDrive
        ? `Target drive "${targetDrive.job_title}" lists skills not detected on this resume (${topMissingNames}). Only add skills you genuinely possess or plan to build before applying.`
        : `Open placement drives frequently request skills not detected on this resume (${topMissingNames}). Only add skills you genuinely possess and can discuss in interviews.`,
    });
  }

  if (profileSkillsNotInResume.length > 0) {
    const names = profileSkillsNotInResume
      .slice(0, 4)
      .map((s) => s.skill_name)
      .join(', ');
    suggestions.push({
      priority: 'medium',
      category: 'profile_sync',
      message: `Skills on your Placely profile were not detected in this resume PDF (${names}). Consider highlighting them where relevant to your actual work.`,
    });
  }

  if (resumeSkillsNotInProfile.length > 0) {
    const names = resumeSkillsNotInProfile
      .slice(0, 4)
      .map((s) => s.skill_name)
      .join(', ');
    suggestions.push({
      priority: 'low',
      category: 'profile_sync',
      message: `Skills detected in this resume are not listed on your Placely profile (${names}). Adding them to your profile can improve deterministic drive matching.`,
    });
  }

  if (!signals.quantified_impact) {
    suggestions.push({
      priority: 'medium',
      category: 'impact',
      message:
        'Where you have real measurable outcomes (e.g., latency reduction, test coverage, dataset size, or user count), include concise numbers to clarify impact.',
    });
  }

  if (!signals.action_verbs) {
    suggestions.push({
      priority: 'low',
      category: 'clarity',
      message:
        'Start project and work bullet points with specific engineering action verbs (such as Designed, Implemented, Tested, or Optimized).',
    });
  }

  if (wordCountAssessment === 'concise') {
    suggestions.push({
      priority: 'low',
      category: 'depth',
      message:
        'The extracted text is quite brief. Expanding genuine project architectures, responsibilities, and technical stacks can make your resume more informative.',
    });
  } else if (wordCountAssessment === 'dense') {
    suggestions.push({
      priority: 'low',
      category: 'clarity',
      message:
        'The extracted text is dense. Tightening bullet points to concise 1–2 line statements improves readability for recruiters.',
    });
  }

  return {
    meta: {
      mode: 'deterministic',
      generated_insight: true,
      authoritative_db_record: false,
      disclaimer:
        'Deterministic rule-based resume analysis for student preparation only; not an authoritative hiring or eligibility decision.',
    },
    document_metrics: {
      page_count: pageCount,
      pages_parsed: pagesParsed,
      word_count: wordCount,
      analysis_truncated: Boolean(truncated),
    },
    target_drive: targetDrive
      ? {
          drive_id: Number(targetDrive.drive_id),
          job_title: targetDrive.job_title,
          company_name: targetDrive.company_name,
        }
      : null,
    detected_skills: detectedSkills,
    technical_keywords: technicalKeywords,
    missing_skills: cappedMissingSkills,
    profile_skills_not_in_resume: profileSkillsNotInResume,
    resume_skills_not_in_profile: resumeSkillsNotInProfile,
    completeness: {
      completeness_score_pct: completenessScore,
      word_count_assessment: wordCountAssessment,
      sections,
      signals,
      observations,
    },
    suggestions,
  };
}

function buildGenericTechnicalQuestion(term, sourceBasis) {
  return {
    category: 'technical',
    difficulty: 'intermediate',
    focus_tag: term,
    source_basis: sourceBasis,
    question: `Explain the core concepts and common trade-offs of ${term}, and describe how you would test or troubleshoot an issue when working with it.`,
    answer_guidance: `Define the primary problem ${term} solves, explain one real architectural or implementation trade-off, and outline concrete debugging or verification steps.`,
    preparation_hints: [
      `Review core terminology and common pitfalls for ${term}.`,
      'Prepare one concise conceptual example you can explain clearly on a whiteboard.',
    ],
  };
}

function buildProjectQuestion(project) {
  const title = String(project.title || 'your project').trim();
  const stack = project.tech_stack ? String(project.tech_stack).trim() : null;
  const stackClause = stack ? ` using ${stack}` : '';

  return {
    category: 'project',
    difficulty: 'applied',
    focus_tag: `Project: ${title}`,
    source_basis: 'student_project',
    question: `Walk through the architecture of "${title}"${stackClause}. What key design decision did you make, what edge cases did you test, and what would you improve next?`,
    answer_guidance:
      'Summarize the problem statement, data flow, your direct contribution, one failure mode or bottleneck you handled, and a realistic next improvement.',
    preparation_hints: [
      'Be ready to explain every technology listed in the project tech stack.',
      'Explain your own contribution clearly rather than speaking only in generalities.',
    ],
  };
}

/**
 * Pure deterministic Interview Preparation Question Generator.
 * Grounded strictly in verified student DB skills/projects, accessible drive requirements,
 * and student-supplied role/topic — never invents qualifications or projects.
 */
function generateInterviewPrep({
  studentSkills = [],
  studentProjects = [],
  targetDrive = null,
  targetDriveSkills = [],
  targetDriveAccess = null,
  role = null,
  topic = null,
  categories = null,
  questionCount = 8,
}) {
  const targetCount = Math.min(16, Math.max(4, Number(questionCount) || 8));
  const cleanRole = role ? String(role).trim() : null;
  const cleanTopic = topic ? String(topic).trim() : null;

  const requestedCategories =
    Array.isArray(categories) && categories.length > 0
      ? [...new Set(categories.filter((c) => ALLOWED_PREP_CATEGORIES.includes(c)))]
      : null;

  // Build ordered skill candidates with provenance (drive requirements first, then topic, then student skills)
  const skillCandidates = [];
  const seenSkillKeys = new Set();

  const pushSkillCandidate = (name, sourceBasis) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seenSkillKeys.has(key)) return;
    seenSkillKeys.add(key);
    skillCandidates.push({ name: clean, key, sourceBasis });
  };

  if (cleanTopic) {
    pushSkillCandidate(cleanTopic, 'requested_role_topic');
  }

  for (const rs of targetDriveSkills) {
    pushSkillCandidate(rs.skill_name, 'drive_requirement');
  }

  for (const ss of studentSkills) {
    pushSkillCandidate(ss.skill_name, 'student_skill');
  }

  // Determine SQL/Python provenance independently from student DB skills, drive requirements, and role/topic
  const listHasSql = (list) =>
    (Array.isArray(list) ? list : []).some((item) => {
      const name = String(item?.skill_name || '');
      return (
        matchesBoundaryTerm(name, 'sql') ||
        matchesBoundaryTerm(name, 'mysql') ||
        matchesBoundaryTerm(name, 'postgresql') ||
        matchesBoundaryTerm(name, 'postgres')
      );
    });

  const listHasPython = (list) =>
    (Array.isArray(list) ? list : []).some((item) =>
      matchesBoundaryTerm(String(item?.skill_name || ''), 'python')
    );

  const studentHasSql = listHasSql(studentSkills);
  const studentHasPython = listHasPython(studentSkills);
  const driveHasSql = listHasSql(targetDriveSkills);
  const driveHasPython = listHasPython(targetDriveSkills);

  const roleTopicText = [cleanRole || '', cleanTopic || ''].join(' ');
  const driveTitleText = targetDrive?.job_title || '';

  const roleTopicSqlRelevant =
    matchesBoundaryTerm(roleTopicText, 'sql') ||
    matchesBoundaryTerm(roleTopicText, 'mysql') ||
    matchesBoundaryTerm(roleTopicText, 'postgresql') ||
    /\b(backend|full\s*stack|data|analyst|database)\b/i.test(roleTopicText);

  const roleTopicPythonRelevant =
    matchesBoundaryTerm(roleTopicText, 'python') ||
    /\b(data|ml|machine\s+learning|analytics|automation)\b/i.test(roleTopicText);

  const driveTitleSqlRelevant =
    matchesBoundaryTerm(driveTitleText, 'sql') ||
    /\b(backend|full\s*stack|data|analyst|database)\b/i.test(driveTitleText);

  const driveTitlePythonRelevant =
    matchesBoundaryTerm(driveTitleText, 'python') ||
    /\b(data|ml|machine\s+learning|analytics)\b/i.test(driveTitleText);

  const sqlRelevant =
    studentHasSql || driveHasSql || roleTopicSqlRelevant || driveTitleSqlRelevant;
  const pythonRelevant =
    studentHasPython || driveHasPython || roleTopicPythonRelevant || driveTitlePythonRelevant;

  const activeCategories = requestedCategories || [
    'technical',
    ...(studentProjects.length > 0 ? ['project'] : []),
    ...(sqlRelevant || pythonRelevant ? ['sql_python'] : []),
    'behavioral',
  ];

  // Ensure at least technical + behavioral if auto-selection yields fewer than 2 categories
  if (!requestedCategories && activeCategories.length < 2) {
    if (!activeCategories.includes('technical')) activeCategories.unshift('technical');
    if (!activeCategories.includes('behavioral')) activeCategories.push('behavioral');
  }

  const pools = {
    technical: [],
    project: [],
    sql_python: [],
    behavioral: [],
  };

  // 1. Technical pool
  if (activeCategories.includes('technical')) {
    for (const candidate of skillCandidates) {
      const bankEntries = TECHNICAL_QUESTION_BANK[candidate.key];
      if (bankEntries) {
        for (const entry of bankEntries) {
          pools.technical.push({
            category: 'technical',
            difficulty: entry.difficulty,
            focus_tag: candidate.name,
            source_basis: candidate.sourceBasis,
            question: entry.question,
            answer_guidance: entry.answer_guidance,
            preparation_hints: [...entry.preparation_hints],
          });
        }
      } else {
        pools.technical.push(
          buildGenericTechnicalQuestion(candidate.name, candidate.sourceBasis)
        );
      }
    }

    if (cleanRole) {
      pools.technical.push({
        category: 'technical',
        difficulty: 'applied',
        focus_tag: cleanRole,
        source_basis: 'requested_role_topic',
        question: `For a ${cleanRole} role, how do you approach breaking down a new feature requirement from design and validation through testing?`,
        answer_guidance:
          'Outline requirement clarification, data/API boundary design, input validation, edge-case testing, and clear documentation.',
        preparation_hints: [
          `Tie your answer to core responsibilities expected of an entry-level ${cleanRole}.`,
          'Mention verifying both happy paths and failure cases.',
        ],
      });
    }

    if (targetDrive && !cleanRole) {
      pools.technical.push({
        category: 'technical',
        difficulty: 'applied',
        focus_tag: targetDrive.job_title,
        source_basis: 'drive_requirement',
        question: `Preparing for ${targetDrive.job_title} at ${targetDrive.company_name}, how would you structure a clean, testable solution for a core feature in this domain?`,
        answer_guidance:
          'Focus on modular architecture, clear contracts, input validation, error handling, and verifiable tests.',
        preparation_hints: [
          'Review the mandatory skills listed on this placement drive before the interview.',
          'Prepare concise examples from your verified coursework or projects.',
        ],
      });
    }

    // Fallback core CS fundamentals if student has no skills/drive/role/topic yet
    if (pools.technical.length < 3) {
      for (const fallbackKey of ['data structures', 'system design', 'sql']) {
        for (const entry of TECHNICAL_QUESTION_BANK[fallbackKey]) {
          pools.technical.push({
            category: 'technical',
            difficulty: entry.difficulty,
            focus_tag:
              fallbackKey === 'sql'
                ? 'SQL'
                : fallbackKey === 'system design'
                ? 'System Design'
                : 'Data Structures',
            source_basis: 'general_placement',
            question: entry.question,
            answer_guidance: entry.answer_guidance,
            preparation_hints: [...entry.preparation_hints],
          });
        }
      }
    }
  }

  // 2. Project pool (ONLY real DB student_projects — NEVER invented!)
  if (activeCategories.includes('project')) {
    if (studentProjects.length > 0) {
      for (const proj of studentProjects) {
        pools.project.push(buildProjectQuestion(proj));
      }
    } else {
      // Honest general technical-build question without claiming the student has any specific project
      pools.project.push({
        category: 'project',
        difficulty: 'foundational',
        focus_tag: 'Coursework & Problem Solving',
        source_basis: 'general_placement',
        question:
          'Walk through an academic assignment or technical problem you solved recently. How did you structure your approach, verify correctness, and handle edge cases?',
        answer_guidance:
          'Focus on real coursework or coding practice you have actually completed; explain your reasoning, testing steps, and what you learned.',
        preparation_hints: [
          'Add your completed projects to your Placely profile to unlock project-specific interview prompts.',
          'Never exaggerate or invent projects you cannot explain in depth.',
        ],
      });
    }
  }

  // 3. SQL / Python pool (strictly grounded source_basis attribution)
  if (activeCategories.includes('sql_python')) {
    const resolveSqlSourceBasis = () => {
      if (driveHasSql) return 'drive_requirement';
      if (studentHasSql) return 'student_skill';
      if (roleTopicSqlRelevant) return 'requested_role_topic';
      if (driveTitleSqlRelevant) return 'drive_requirement';
      return 'general_placement';
    };

    const resolvePythonSourceBasis = () => {
      if (driveHasPython) return 'drive_requirement';
      if (studentHasPython) return 'student_skill';
      if (roleTopicPythonRelevant) return 'requested_role_topic';
      if (driveTitlePythonRelevant) return 'drive_requirement';
      return 'general_placement';
    };

    const sqlQuestions = SQL_PYTHON_BANK.filter((q) => q.focus_tag === 'SQL');
    const pythonQuestions = SQL_PYTHON_BANK.filter((q) => q.focus_tag === 'Python');

    const orderedSqlPython = [];
    if (sqlRelevant && !pythonRelevant) {
      orderedSqlPython.push(...sqlQuestions);
      if (requestedCategories && requestedCategories.includes('sql_python')) {
        orderedSqlPython.push(...pythonQuestions);
      }
    } else if (pythonRelevant && !sqlRelevant) {
      orderedSqlPython.push(...pythonQuestions);
      if (requestedCategories && requestedCategories.includes('sql_python')) {
        orderedSqlPython.push(...sqlQuestions);
      }
    } else {
      orderedSqlPython.push(...SQL_PYTHON_BANK);
    }

    for (const q of orderedSqlPython) {
      const sourceBasis =
        q.focus_tag === 'SQL' ? resolveSqlSourceBasis() : resolvePythonSourceBasis();
      pools.sql_python.push({
        category: 'sql_python',
        difficulty: q.difficulty,
        focus_tag: q.focus_tag,
        source_basis: sourceBasis,
        question: q.question,
        answer_guidance: q.answer_guidance,
        preparation_hints: [...q.preparation_hints],
      });
    }
  }

  // 4. Behavioral pool
  if (activeCategories.includes('behavioral')) {
    for (const b of BEHAVIORAL_BANK) {
      pools.behavioral.push({
        category: 'behavioral',
        difficulty: b.difficulty,
        focus_tag: b.focus_tag,
        source_basis: 'general_placement',
        question: b.question,
        answer_guidance: b.answer_guidance,
        preparation_hints: [...b.preparation_hints],
      });
    }
  }

  // Deterministic round-robin selection across active categories up to targetCount
  const selected = [];
  const seenQuestions = new Set();
  const cursors = { technical: 0, project: 0, sql_python: 0, behavioral: 0 };

  let madeProgress = true;
  while (selected.length < targetCount && madeProgress) {
    madeProgress = false;
    for (const cat of activeCategories) {
      if (selected.length >= targetCount) break;
      const list = pools[cat] || [];
      while (cursors[cat] < list.length) {
        const candidate = list[cursors[cat]];
        cursors[cat] += 1;
        const qKey = candidate.question.toLowerCase();
        if (seenQuestions.has(qKey)) continue;
        seenQuestions.add(qKey);
        selected.push(candidate);
        madeProgress = true;
        break;
      }
    }
  }

  const questions = selected.map((q, idx) => ({
    id: `q${idx + 1}`,
    ...q,
  }));

  const categoriesIncluded = [...new Set(questions.map((q) => q.category))];

  return {
    meta: {
      mode: 'deterministic',
      generated_insight: true,
      authoritative_db_record: false,
      disclaimer:
        'Deterministic interview preparation questions for practice only; not an official recruiter evaluation or authoritative database record.',
    },
    context_used: {
      role: cleanRole,
      topic: cleanTopic,
      target_drive: targetDrive
        ? {
            drive_id: Number(targetDrive.drive_id),
            job_title: targetDrive.job_title,
            company_name: targetDrive.company_name,
            ...(targetDriveAccess
              ? {
                  drive_status: targetDriveAccess.drive_status,
                  application_deadline: targetDriveAccess.application_deadline,
                  has_active_application: targetDriveAccess.has_active_application,
                  application_status: targetDriveAccess.application_status,
                  access_reason: targetDriveAccess.access_reason,
                  current_eligibility: targetDriveAccess.current_eligibility,
                }
              : {}),
          }
        : null,
      student_skills_considered: studentSkills.map((s) => s.skill_name),
      student_projects_considered: studentProjects.map((p) => p.title),
      categories_included: categoriesIncluded,
      question_count: questions.length,
    },
    questions,
    preparation_tips: [
      'Practice answering aloud in 60–120 second structured responses.',
      'Use the STAR framework (Situation, Task, Action, Result) for behavioral prompts.',
      'Only cite projects, tools, and coursework you can explain accurately in follow-up questions.',
    ],
  };
}

module.exports = {
  ALLOWED_PREP_CATEGORIES,
  analyzeResumeText,
  generateInterviewPrep,
};
