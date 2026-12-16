'use strict';

const { evaluateDriveEligibility, formatDateYmd } = require('./eligibility.service');

const MIN_FORECAST_COHORTS = 2;
const ONE_CHAR_SKILLS = new Set(['c', 'r']);

function roundTo(value, decimals = 2) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Number(num.toFixed(decimals));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeToken(raw) {
  let t = String(raw || '').trim().toLowerCase();
  // Strip trailing sentence dots (e.g. "c." -> "c", "node.js." -> "node.js"),
  // while preserving leading dot for ".net"
  t = t.replace(/\.+$/, '');
  if (t.startsWith('.') && t !== '.net') {
    t = t.replace(/^\.+/, '');
  }
  return t;
}

function tokenizeText(text) {
  if (!text || typeof text !== 'string') return [];
  return text
    .toLowerCase()
    .split(/[^a-z0-9+#.]+/)
    .map(normalizeToken)
    .filter((t) => t.length >= 2 || ONE_CHAR_SKILLS.has(t));
}

/**
 * Deterministic boundary-safe term matcher.
 * Prevents false substring hits (e.g. "go" in "algorithm", "js" in "json",
 * or "c" in "c++" / "c#") while matching C, R, C++, C#, Node.js, .NET, and
 * multiword skills cleanly.
 */
function matchesBoundaryTerm(haystack, rawTerm) {
  if (!haystack || !rawTerm) return false;
  const term = String(rawTerm).trim().toLowerCase();
  if (!term) return false;
  if (term.length === 1 && !ONE_CHAR_SKILLS.has(term)) return false;
  const hay = String(haystack).toLowerCase();
  const rx = new RegExp(`(?<![a-z0-9+#.])${escapeRegex(term)}(?![a-z0-9+#.])`, 'i');
  return rx.test(hay);
}

function isDriveDeadlineActive(drive, todayDate) {
  const deadline = formatDateYmd(drive?.application_deadline);
  if (!deadline) return true; // Null deadline = open-ended per eligibility.service.js
  return todayDate <= deadline;
}

/**
 * Pure deterministic Student Skill-Gap Analysis.
 * Compares the authenticated student's skills against required skills of
 * Verified-company Approved+Open placement drives.
 */
function computeSkillGap({
  studentSkills = [],
  drives = [],
  requiredSkillsByDrive = new Map(),
  publishedResources = [],
  scope = 'eligible_department',
  targetDriveId = null,
  todayDate = formatDateYmd(new Date()),
}) {
  const activeDrives = (Array.isArray(drives) ? drives : []).filter((d) => {
    if (d.company_verification_status && d.company_verification_status !== 'Verified') return false;
    if (d.approval_status && d.approval_status !== 'Approved') return false;
    if (d.status && d.status !== 'Open') return false;
    return isDriveDeadlineActive(d, todayDate);
  });

  const studentSkillMap = new Map();
  for (const s of studentSkills) {
    studentSkillMap.set(Number(s.skill_id), {
      skill_id: Number(s.skill_id),
      skill_name: s.skill_name,
      category: s.category || null,
      proficiency: s.proficiency || 'Intermediate',
    });
  }

  // Aggregate unique required skills across all active evaluated drives
  const demandMap = new Map();
  for (const drive of activeDrives) {
    const reqSkills = requiredSkillsByDrive.get(Number(drive.drive_id)) || [];
    for (const rs of reqSkills) {
      const skillId = Number(rs.skill_id);
      if (!demandMap.has(skillId)) {
        demandMap.set(skillId, {
          skill_id: skillId,
          skill_name: rs.skill_name,
          category: rs.category || null,
          mandatory_drives: 0,
          optional_drives: 0,
          demanded_by_drives: 0,
        });
      }
      const entry = demandMap.get(skillId);
      entry.demanded_by_drives += 1;
      if (Boolean(rs.is_mandatory)) {
        entry.mandatory_drives += 1;
      } else {
        entry.optional_drives += 1;
      }
    }
  }

  const matchedSkills = [];
  const missingMandatory = [];
  const missingOptional = [];

  for (const entry of demandMap.values()) {
    const owned = studentSkillMap.get(entry.skill_id);
    if (owned) {
      matchedSkills.push({
        skill_id: entry.skill_id,
        skill_name: entry.skill_name,
        category: entry.category,
        proficiency: owned.proficiency,
        demanded_by_drives: entry.demanded_by_drives,
        mandatory_drives: entry.mandatory_drives,
      });
    } else if (entry.mandatory_drives > 0) {
      missingMandatory.push({
        skill_id: entry.skill_id,
        skill_name: entry.skill_name,
        category: entry.category,
        demanded_by_drives: entry.demanded_by_drives,
        mandatory_drives: entry.mandatory_drives,
      });
    } else {
      missingOptional.push({
        skill_id: entry.skill_id,
        skill_name: entry.skill_name,
        category: entry.category,
        demanded_by_drives: entry.demanded_by_drives,
      });
    }
  }

  const sortByDemand = (a, b) =>
    b.demanded_by_drives - a.demanded_by_drives || a.skill_name.localeCompare(b.skill_name);

  matchedSkills.sort(sortByDemand);
  missingMandatory.sort(sortByDemand);
  missingOptional.sort(sortByDemand);

  const totalRequired = demandMap.size;
  const readinessPct =
    totalRequired > 0 ? roundTo((matchedSkills.length / totalRequired) * 100, 1) : null;

  // Match Admin-published preparation resources against missing skill names/categories
  // using boundary-safe matching (prevents "go" in "algorithm", "js" in "json", "c" in "c++")
  const gapTerms = new Set();
  for (const item of [...missingMandatory, ...missingOptional]) {
    const fullName = String(item.skill_name || '').trim().toLowerCase();
    if (fullName.length >= 2 || ONE_CHAR_SKILLS.has(fullName)) {
      gapTerms.add(fullName);
    }
    const cat = String(item.category || '').trim().toLowerCase();
    if (cat.length >= 2) {
      gapTerms.add(cat);
    }
  }

  const recommendedResources = [];
  if (gapTerms.size > 0 && Array.isArray(publishedResources)) {
    for (const res of publishedResources) {
      const haystack = `${res.title || ''} ${res.category || ''} ${res.description || ''}`;
      let matchCount = 0;
      for (const term of gapTerms) {
        if (matchesBoundaryTerm(haystack, term)) matchCount += 1;
      }
      if (matchCount > 0) {
        recommendedResources.push({
          resource_id: Number(res.resource_id),
          title: res.title,
          category: res.category,
          description: res.description || null,
          resource_url: res.resource_url || null,
          _score: matchCount,
        });
      }
    }
    recommendedResources.sort((a, b) => b._score - a._score || a.resource_id - b.resource_id);
  }

  return {
    meta: {
      mode: 'deterministic',
      generated_insight: true,
      authoritative_db_record: false,
      scope,
      target_drive_id: targetDriveId,
      evaluated_drives_count: activeDrives.length,
    },
    student_skills: Array.from(studentSkillMap.values()).sort((a, b) =>
      a.skill_name.localeCompare(b.skill_name)
    ),
    summary: {
      total_required_skills: totalRequired,
      matched_count: matchedSkills.length,
      missing_mandatory_count: missingMandatory.length,
      missing_optional_count: missingOptional.length,
      readiness_pct: readinessPct,
    },
    missing_mandatory: missingMandatory,
    missing_optional: missingOptional,
    matched_skills: matchedSkills,
    recommended_resources: recommendedResources
      .slice(0, 5)
      .map(({ _score, ...clean }) => clean),
  };
}

/**
 * Pure deterministic Job Recommendation Engine.
 * Uses evaluateDriveEligibility() as the authoritative eligibility filter:
 * never recommends unverified companies, closed/pending/legacy drives, or ineligible drives.
 */
function rankJobRecommendations({
  student,
  studentSkills = [],
  studentProjects = [],
  drives = [],
  eligibleDeptsByDrive = new Map(),
  requiredSkillsByDrive = new Map(),
  appliedDriveIds = new Set(),
  limit = 10,
  includeApplied = false,
  todayDate = formatDateYmd(new Date()),
}) {
  const studentSkillIds = new Set(studentSkills.map((s) => Number(s.skill_id)));
  const projectHaystack = studentProjects
    .map((proj) => `${proj.title || ''} ${proj.tech_stack || ''}`)
    .join(' | ');
  const projectTokens = new Set(tokenizeText(projectHaystack));

  const verifiedOpenDrives = drives.filter(
    (d) =>
      d.company_verification_status === 'Verified' &&
      d.approval_status === 'Approved' &&
      d.status === 'Open'
  );

  const scored = [];
  let eligibleCandidatesCount = 0;

  for (const drive of verifiedOpenDrives) {
    const driveId = Number(drive.drive_id);
    const eligibleDepartmentIds = eligibleDeptsByDrive.get(driveId) || [];
    const requiredSkills = requiredSkillsByDrive.get(driveId) || [];

    // Authoritative eligibility check (never diverges from eligibility.service.js)
    const eligibility = evaluateDriveEligibility({
      student,
      drive,
      eligibleDepartmentIds,
      requiredSkills,
      studentSkillIds,
      todayDate,
    });

    if (!eligibility.eligible) {
      continue;
    }

    eligibleCandidatesCount += 1;
    const alreadyApplied = appliedDriveIds.has(driveId);
    if (alreadyApplied && !includeApplied) {
      continue;
    }

    // 1. Base eligibility score (40 pts)
    const baseScore = 40;
    const matchReasons = ['Meets all academic, department, and deadline eligibility criteria'];

    // 2. Mandatory skill overlap (25 pts)
    const mandatorySkills = requiredSkills.filter((rs) => Boolean(rs.is_mandatory));
    const matchedMandatory = mandatorySkills.filter((rs) => studentSkillIds.has(Number(rs.skill_id)));
    const mandatoryPct =
      mandatorySkills.length > 0
        ? roundTo((matchedMandatory.length / mandatorySkills.length) * 100, 1)
        : 100;
    const mandatoryScore = roundTo((mandatoryPct / 100) * 25, 1);

    if (mandatorySkills.length > 0) {
      matchReasons.push(
        `Matches ${matchedMandatory.length}/${mandatorySkills.length} mandatory skills (${matchedMandatory
          .map((s) => s.skill_name)
          .slice(0, 4)
          .join(', ')})`
      );
    }

    // 3. Optional skill overlap (20 pts; 10 neutral pts if drive specifies no optional skills)
    const optionalSkills = requiredSkills.filter((rs) => !Boolean(rs.is_mandatory));
    const matchedOptional = optionalSkills.filter((rs) => studentSkillIds.has(Number(rs.skill_id)));
    const missingOptional = optionalSkills
      .filter((rs) => !studentSkillIds.has(Number(rs.skill_id)))
      .map((s) => s.skill_name);
    const optionalPct =
      optionalSkills.length > 0
        ? roundTo((matchedOptional.length / optionalSkills.length) * 100, 1)
        : null;
    const optionalScore =
      optionalSkills.length > 0 ? roundTo((optionalPct / 100) * 20, 1) : 10;

    if (matchedOptional.length > 0) {
      matchReasons.push(
        `Matches ${matchedOptional.length}/${optionalSkills.length} preferred skills (${matchedOptional
          .map((s) => s.skill_name)
          .slice(0, 4)
          .join(', ')})`
      );
    }

    // 4. Project tech-stack relevance (up to 10 pts, boundary-safe for C, R, C++, C#, .NET, multiword)
    const matchedProjectLabels = [];
    const seenMatched = new Set();
    for (const rs of requiredSkills) {
      const skillName = String(rs.skill_name || '').trim();
      const key = skillName.toLowerCase();
      if (skillName && !seenMatched.has(key) && matchesBoundaryTerm(projectHaystack, skillName)) {
        seenMatched.add(key);
        matchedProjectLabels.push(skillName);
      }
    }
    for (const tok of tokenizeText(drive.job_title)) {
      if (!seenMatched.has(tok) && projectTokens.has(tok)) {
        seenMatched.add(tok);
        matchedProjectLabels.push(tok);
      }
    }
    const projectScore = Math.min(10, matchedProjectLabels.length * 3);
    if (matchedProjectLabels.length > 0) {
      matchReasons.push(
        `Project portfolio aligns with role keywords (${matchedProjectLabels.slice(0, 4).join(', ')})`
      );
    }

    // 5. Academic CGPA margin bonus (up to 5 pts)
    let academicMarginBonus = 0;
    if (
      drive.eligibility_cgpa !== null &&
      drive.eligibility_cgpa !== undefined &&
      student.cgpa !== null &&
      student.cgpa !== undefined
    ) {
      const margin = Math.max(0, Number(student.cgpa) - Number(drive.eligibility_cgpa));
      academicMarginBonus = roundTo(Math.min(5, (margin / 2) * 5), 1);
      if (margin >= 0.5) {
        matchReasons.push(`CGPA exceeds drive minimum by ${margin.toFixed(2)}`);
      }
    }

    const totalScore = Math.round(
      clamp(baseScore + mandatoryScore + optionalScore + projectScore + academicMarginBonus, 0, 100)
    );

    scored.push({
      drive_id: driveId,
      company_id: Number(drive.company_id),
      company_name: drive.company_name,
      industry: drive.industry || null,
      recruitment_type: drive.recruitment_type,
      job_title: drive.job_title,
      job_type: drive.job_type,
      work_mode: drive.work_mode,
      location: drive.location || null,
      package_lpa: drive.package_lpa !== null && drive.package_lpa !== undefined ? Number(drive.package_lpa) : null,
      stipend_monthly:
        drive.stipend_monthly !== null && drive.stipend_monthly !== undefined
          ? Number(drive.stipend_monthly)
          : null,
      openings: drive.openings !== null && drive.openings !== undefined ? Number(drive.openings) : null,
      application_deadline: drive.application_deadline || null,
      already_applied: alreadyApplied,
      eligibility,
      match_score: totalScore,
      score_breakdown: {
        eligibility_base: baseScore,
        mandatory_skills_pct: mandatoryPct,
        optional_skills_pct: optionalPct,
        project_stack_hits: matchedProjectLabels.length,
        academic_margin_bonus: academicMarginBonus,
      },
      match_reasons: matchReasons,
      missing_optional_skills: missingOptional,
    });
  }

  scored.sort((a, b) => {
    if (a.already_applied !== b.already_applied) return a.already_applied ? 1 : -1;
    if (b.match_score !== a.match_score) return b.match_score - a.match_score;
    const da = a.application_deadline || '9999-12-31';
    const db = b.application_deadline || '9999-12-31';
    if (da !== db) return da.localeCompare(db);
    return b.drive_id - a.drive_id;
  });

  const limited = scored.slice(0, limit);

  return {
    meta: {
      mode: 'deterministic',
      generated_insight: true,
      authoritative_db_record: false,
      total_open_verified_drives: verifiedOpenDrives.length,
      eligible_candidates_count: eligibleCandidatesCount,
      returned_count: limited.length,
      include_applied: Boolean(includeApplied),
    },
    recommendations: limited,
  };
}

/**
 * Computes Ordinary Least Squares (OLS) linear trend y = a + b*x for pairs [{ x, y }].
 * Returns null if fewer than 2 distinct x-values exist.
 */
function computeLinearRegression(points) {
  if (!Array.isArray(points) || points.length < MIN_FORECAST_COHORTS) return null;
  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let numerator = 0;
  let denominator = 0;
  for (const p of points) {
    const dx = p.x - meanX;
    numerator += dx * (p.y - meanY);
    denominator += dx * dx;
  }

  if (denominator === 0) return null;
  const slope = numerator / denominator;
  const intercept = meanY - slope * meanX;
  return { slope, intercept };
}

/**
 * Pure deterministic statistical Placement Trend Forecasting.
 * Never extrapolates when fewer than 2 historical graduation cohorts exist.
 */
function computePlacementForecast(historicalRows = []) {
  const series = (Array.isArray(historicalRows) ? historicalRows : [])
    .filter((r) => r.graduation_year !== null && r.graduation_year !== undefined)
    .map((r) => {
      const total = Number(r.total_students || 0);
      const placed = Number(r.placed_students || 0);
      const rate =
        r.placement_rate_pct !== undefined && r.placement_rate_pct !== null
          ? Number(r.placement_rate_pct)
          : total > 0
          ? roundTo((placed / total) * 100, 2)
          : 0;
      const avgSalary =
        r.avg_salary_lpa !== null && r.avg_salary_lpa !== undefined
          ? roundTo(Number(r.avg_salary_lpa), 2)
          : null;
      const maxSalary =
        r.max_salary_lpa !== null && r.max_salary_lpa !== undefined
          ? roundTo(Number(r.max_salary_lpa), 2)
          : null;

      return {
        graduation_year: Number(r.graduation_year),
        total_students: total,
        placed_students: placed,
        accepted_offers: Number(r.accepted_offers || 0),
        placement_rate_pct: roundTo(rate, 2),
        avg_salary_lpa: avgSalary,
        max_salary_lpa: maxSalary,
      };
    })
    .sort((a, b) => a.graduation_year - b.graduation_year);

  const meta = {
    mode: 'deterministic_statistical',
    method: 'ordinary_least_squares_clamped',
    generated_insight: true,
    authoritative_db_record: false,
    disclaimer:
      'Statistical projection computed from historical graduation cohorts; not an official MySQL placement record.',
  };

  if (series.length < MIN_FORECAST_COHORTS) {
    return {
      meta,
      historical_cohorts_count: series.length,
      min_cohorts_required: MIN_FORECAST_COHORTS,
      forecast_available: false,
      insufficient_data_reason:
        'At least 2 graduation cohorts with student records are required to compute a placement trend forecast.',
      historical_series: series,
      projected_next_cohort: null,
    };
  }

  const nextYear = series[series.length - 1].graduation_year + 1;
  const ratePoints = series.map((s) => ({ x: s.graduation_year, y: s.placement_rate_pct }));
  const rateFit = computeLinearRegression(ratePoints);

  if (!rateFit) {
    return {
      meta,
      historical_cohorts_count: series.length,
      min_cohorts_required: MIN_FORECAST_COHORTS,
      forecast_available: false,
      insufficient_data_reason:
        'Distinct graduation years are required to compute a placement trend forecast.',
      historical_series: series,
      projected_next_cohort: null,
    };
  }

  const rawProjectedRate = rateFit.intercept + rateFit.slope * nextYear;
  const projectedRate = roundTo(clamp(rawProjectedRate, 0, 100), 2);
  const rateSlope = roundTo(rateFit.slope, 2);
  const rateDirection =
    rateFit.slope > 0.25 ? 'upward' : rateFit.slope < -0.25 ? 'downward' : 'stable';

  const salaryPoints = series
    .filter((s) => s.avg_salary_lpa !== null)
    .map((s) => ({ x: s.graduation_year, y: s.avg_salary_lpa }));
  const salaryFit = computeLinearRegression(salaryPoints);
  const projectedAvgSalary = salaryFit
    ? roundTo(Math.max(0, salaryFit.intercept + salaryFit.slope * nextYear), 2)
    : null;
  const salarySlope = salaryFit ? roundTo(salaryFit.slope, 2) : null;

  const confidenceLevel =
    series.length >= 5 ? 'higher' : series.length >= 3 ? 'moderate' : 'low';

  return {
    meta,
    historical_cohorts_count: series.length,
    min_cohorts_required: MIN_FORECAST_COHORTS,
    forecast_available: true,
    insufficient_data_reason: null,
    historical_series: series,
    projected_next_cohort: {
      graduation_year: nextYear,
      projected_placement_rate_pct: projectedRate,
      placement_rate_slope_per_year: rateSlope,
      rate_trend_direction: rateDirection,
      projected_avg_salary_lpa: projectedAvgSalary,
      salary_slope_lpa_per_year: salarySlope,
      confidence_level: confidenceLevel,
    },
  };
}

module.exports = {
  MIN_FORECAST_COHORTS,
  tokenizeText,
  matchesBoundaryTerm,
  isDriveDeadlineActive,
  computeLinearRegression,
  computeSkillGap,
  rankJobRecommendations,
  computePlacementForecast,
};
