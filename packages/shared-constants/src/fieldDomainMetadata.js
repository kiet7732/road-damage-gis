import { FIELD_WORKFLOW_STATUS, getFieldEngineerUiLabel, getFieldWorkflowStatus } from './engineerLabels.js';
import { getRoadDamageType, ROAD_DAMAGE_TYPES } from './roadDamage.js';

const normalizeValue = (value) => String(value || '').trim().toLowerCase();

const DAMAGE_TYPE_BASE_WEIGHT = {
  D40: 54.0,
  D20: 40.0,
  D10: 28.0,
  D00: 24.0,
};

const DAMAGE_TYPE_AREA_FACTOR = {
  D40: 1.0,
  D20: 0.85,
  D10: 0.5,
  D00: 0.4,
};

const VERIFIED_DAMAGE_FALLBACK_SCORE = {
  D40: 45.0,
  D20: 38.0,
  D10: 26.0,
  D00: 22.0,
};

const MULTI_DETECTION_WEIGHTS = [0.35, 0.2, 0.12, 0.08];
const CONFIDENCE_FLOOR = 0.15;
const CONFIDENCE_SPAN = 0.6;
const CONFIDENCE_BASE_FACTOR = 0.55;
const CONFIDENCE_SLOPE_FACTOR = 0.45;
const MAX_AREA_BONUS = 18.0;
const AREA_BONUS_MULTIPLIER = 34.0;
const MAX_EFFECTIVE_AREA_RATIO = 0.28;
const NEUTRAL_FALLBACK_AREA_BONUS = 4.0;
const MAX_MULTI_BONUS = 30.0;
const COMBO_D40_D20_BONUS = 10.0;
const COMBO_MULTI_TYPE_BONUS = 5.0;

export const ROAD_DAMAGE_TYPE_OPTIONS = Object.values(ROAD_DAMAGE_TYPES).map((item) => ({
  key: item.code,
  value: item.code,
  code: item.code,
  label: item.label,
  filterLabel: `${item.code} - ${item.label}`,
  color: item.color,
  backgroundColor: item.backgroundColor,
}));

export const ROAD_DAMAGE_FILTER_OPTIONS = [
  { value: '', label: 'Tất cả loại hư hỏng' },
  ...ROAD_DAMAGE_TYPE_OPTIONS.map((item) => ({
    value: item.value,
    label: item.filterLabel,
  })),
];

export const FIELD_ENGINEER_SEVERITY_OPTIONS = [
  {
    key: 'light',
    value: getFieldEngineerUiLabel('surveySeverityLight'),
    label: getFieldEngineerUiLabel('surveySeverityLight'),
    color: '#047857',
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
    aliases: ['light', 'low', 'nhẹ', 'nhe'],
  },
  {
    key: 'medium',
    value: getFieldEngineerUiLabel('surveySeverityMedium'),
    label: getFieldEngineerUiLabel('surveySeverityMedium'),
    color: '#B45309',
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
    aliases: ['medium', 'moderate', 'trung bình', 'trung binh'],
  },
  {
    key: 'heavy',
    value: getFieldEngineerUiLabel('surveySeverityHeavy'),
    label: getFieldEngineerUiLabel('surveySeverityHeavy'),
    color: '#B91C1C',
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
    aliases: ['heavy', 'high', 'severe', 'nặng', 'nang'],
  },
];

export const PRIORITY_LEVEL_METADATA = {
  level_1: {
    key: 'level_1',
    code: 'level_1',
    levelNumber: 1,
    value: 'Cấp 1 – Cực kỳ nghiêm trọng',
    label: 'Cấp 1 – Cực kỳ nghiêm trọng',
    shortLabel: 'Cấp 1',
    thresholdText: 'S_priority ≥ 75 điểm (Khẩn cấp)',
    technicalDescription:
      'Hư hỏng nặng nhiều vị trí hoặc tổ hợp ổ gà (D40) kèm nứt da cá sấu (D20), cần cảnh báo và xử lý khẩn cấp.',
    citizenSummary: 'Ưu tiên kiểm tra và xử lý khẩn cấp.',
    color: '#BE123C',
    backgroundColor: '#FFF1F2',
    borderColor: '#FDA4AF',
    aliases: ['level_1', 'cap_1', 'cấp 1', 'cấp 1 – cực kỳ nghiêm trọng', 'cấp 1 - cực kỳ nghiêm trọng', 'cực kỳ nghiêm trọng', 'urgent', 'khẩn', 'khẩn cấp'],
  },
  level_2: {
    key: 'level_2',
    code: 'level_2',
    levelNumber: 2,
    value: 'Cấp 2 – Nghiêm trọng',
    label: 'Cấp 2 – Nghiêm trọng',
    shortLabel: 'Cấp 2',
    thresholdText: '55 ≤ S_priority < 75 điểm (Xử lý sớm)',
    technicalDescription:
      'Ổ gà kích thước vừa-lớn, nhiều ổ gà hoặc nứt da cá sấu lan rộng, cần kiểm tra sớm để tránh lan rộng.',
    citizenSummary: 'Ưu tiên phân công kỹ sư kiểm tra sớm.',
    color: '#C2410C',
    backgroundColor: '#FFF7ED',
    borderColor: '#FDBA74',
    aliases: ['level_2', 'cap_2', 'cấp 2', 'cấp 2 – nghiêm trọng', 'cấp 2 - nghiêm trọng', 'nghiêm trọng', 'high', 'cao'],
  },
  level_3: {
    key: 'level_3',
    code: 'level_3',
    levelNumber: 3,
    value: 'Cấp 3 – Cần khắc phục',
    label: 'Cấp 3 – Cần khắc phục',
    shortLabel: 'Cấp 3',
    thresholdText: '35 ≤ S_priority < 55 điểm (Kế hoạch khắc phục)',
    technicalDescription:
      'Ổ gà đơn nhỏ-vừa, nứt da cá sấu cục bộ hoặc nhiều vết nứt rõ nét, đưa vào kế hoạch khắc phục định kỳ.',
    citizenSummary: 'Đưa vào danh sách kiểm tra và sửa chữa.',
    color: '#B45309',
    backgroundColor: '#FFFBEB',
    borderColor: '#FCD34D',
    aliases: ['level_3', 'cap_3', 'cấp 3', 'cấp 3 – cần khắc phục', 'cấp 3 - cần khắc phục', 'cần khắc phục', 'medium', 'trung bình'],
  },
  level_4: {
    key: 'level_4',
    code: 'level_4',
    levelNumber: 4,
    value: 'Cấp 4 – Hư hỏng nhẹ',
    label: 'Cấp 4 – Hư hỏng nhẹ',
    shortLabel: 'Cấp 4',
    thresholdText: 'S_priority < 35 điểm (Theo dõi định kỳ)',
    technicalDescription:
      'Vết nứt dọc/ngang đơn lẻ hoặc rạn nứt nhẹ ban đầu, tiếp tục theo dõi trong các đợt tuần tra.',
    citizenSummary: 'Ghi nhận để theo dõi chất lượng mặt đường.',
    color: '#0F766E',
    backgroundColor: '#F0FDFA',
    borderColor: '#99F6E4',
    aliases: ['level_4', 'cap_4', 'cấp 4', 'cấp 4 – hư hỏng nhẹ', 'cấp 4 - hư hỏng nhẹ', 'hư hỏng nhẹ', 'low', 'thấp'],
  },
};

export const FIELD_ENGINEER_PRIORITY_OPTIONS = [
  PRIORITY_LEVEL_METADATA.level_1,
  PRIORITY_LEVEL_METADATA.level_2,
  PRIORITY_LEVEL_METADATA.level_3,
  PRIORITY_LEVEL_METADATA.level_4,
];

export const PRIORITY_FILTER_OPTIONS = [
  { value: '', label: 'Tất cả mức độ ưu tiên' },
  { value: 'level_1', label: 'Cấp 1 – Cực kỳ nghiêm trọng (≥ 75 điểm)' },
  { value: 'level_2', label: 'Cấp 2 – Nghiêm trọng (55 – < 75 điểm)' },
  { value: 'level_3', label: 'Cấp 3 – Cần khắc phục (35 – < 55 điểm)' },
  { value: 'level_4', label: 'Cấp 4 – Hư hỏng nhẹ (< 35 điểm)' },
];

export const FIELD_WORKFLOW_OPTIONS = Object.values(FIELD_WORKFLOW_STATUS).map((item) => ({
  key: item.key,
  value: item.key,
  label: item.label,
  shortLabel: item.shortLabel,
  color: item.color,
  backgroundColor: item.backgroundColor,
  borderColor: item.borderColor,
}));

export const FIELD_WORKFLOW_FILTER_OPTIONS = [
  { value: '', label: 'Tất cả hiện trường' },
  ...FIELD_WORKFLOW_OPTIONS.map((item) => ({
    value: item.value,
    label: item.label,
  })),
];

export function getRoadDamageTypeOption(value) {
  const normalized = String(value || '').trim().toUpperCase();
  return ROAD_DAMAGE_TYPE_OPTIONS.find((item) => item.value === normalized) ?? null;
}

export function getFieldSeverityMeta(value) {
  const normalized = normalizeValue(value);
  if (!normalized) {
    return null;
  }
  return (
    FIELD_ENGINEER_SEVERITY_OPTIONS.find(
      (item) =>
        normalizeValue(item.value) === normalized ||
        item.key === normalized ||
        (Array.isArray(item.aliases) && item.aliases.includes(normalized)),
    ) ?? null
  );
}

export function getFieldPriorityMeta(value) {
  const normalized = normalizeValue(value);
  if (!normalized) {
    return null;
  }
  for (const option of FIELD_ENGINEER_PRIORITY_OPTIONS) {
    if (
      option.key === normalized ||
      normalizeValue(option.value) === normalized ||
      normalizeValue(option.shortLabel) === normalized ||
      (Array.isArray(option.aliases) && option.aliases.includes(normalized)) ||
      normalized.startsWith(normalizeValue(option.shortLabel))
    ) {
      return option;
    }
  }
  return null;
}

export function classifyPriorityScore(score, totalDetections) {
  if (!totalDetections || totalDetections <= 0 || !Number.isFinite(score) || score <= 0) {
    return 'unrated';
  }
  const normalizedPoints = score <= 1.0 ? score * 100.0 : score;
  if (normalizedPoints >= 75.0) {
    return 'level_1';
  }
  if (normalizedPoints >= 55.0) {
    return 'level_2';
  }
  if (normalizedPoints >= 35.0) {
    return 'level_3';
  }
  return 'level_4';
}

function hydrateBackendPriorityAssessment(raw, explicitFieldPriority = null) {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const levelCode = raw.levelCode || raw.level_code;
  const effectiveFromRaw = raw.effectiveLevelCode || raw.effective_level_code || levelCode;
  if (!levelCode && !effectiveFromRaw) {
    return null;
  }

  const fieldMeta = explicitFieldPriority ? getFieldPriorityMeta(explicitFieldPriority) : null;
  const aiMeta = PRIORITY_LEVEL_METADATA[levelCode] || null;
  const rawEffMeta = PRIORITY_LEVEL_METADATA[effectiveFromRaw] || null;
  const effectiveMeta = fieldMeta || rawEffMeta || aiMeta;
  const isFieldVerified = Boolean(fieldMeta || raw.isFieldVerified || raw.is_field_verified);
  const isOverriddenLocally = Boolean(fieldMeta && fieldMeta.code !== effectiveFromRaw);

  const rawTop = Array.isArray(raw.topDetections || raw.top_detections)
    ? raw.topDetections || raw.top_detections
    : [];

  return {
    score: Number(raw.score ?? 0),
    scorePercent: Number(raw.scorePercent ?? raw.score_percent ?? 0),
    levelCode: levelCode || 'unrated',
    levelNumber: raw.levelNumber ?? raw.level_number ?? aiMeta?.levelNumber ?? null,
    levelLabel: raw.levelLabel ?? raw.level_label ?? aiMeta?.label ?? 'Chưa xác định mức ưu tiên',
    shortLabel: raw.shortLabel ?? raw.short_label ?? aiMeta?.shortLabel ?? 'Chưa xếp cấp',
    thresholdText: isOverriddenLocally
      ? (effectiveMeta?.thresholdText ?? 'Chưa có đánh giá tự động')
      : (raw.thresholdText ?? raw.threshold_text ?? effectiveMeta?.thresholdText ?? 'Chưa có đánh giá tự động'),
    formulaText: raw.formulaText ?? raw.formula_text ?? 'Chưa phát hiện hư hỏng rõ ràng trong ảnh',
    technicalDescription: isOverriddenLocally
      ? (effectiveMeta?.technicalDescription ?? 'Chưa nhận dạng được hư hỏng từ ảnh; chờ kỹ sư thẩm định.')
      : (raw.technicalDescription ??
          raw.technical_description ??
          effectiveMeta?.technicalDescription ??
          'Chưa nhận dạng được hư hỏng từ ảnh; chờ kỹ sư thẩm định.'),
    citizenSummary: isOverriddenLocally
      ? (effectiveMeta?.citizenSummary ?? 'Phản ánh đã được tiếp nhận và chờ kiểm tra thực tế.')
      : (raw.citizenSummary ??
          raw.citizen_summary ??
          effectiveMeta?.citizenSummary ??
          'Phản ánh đã được tiếp nhận và chờ kiểm tra thực tế.'),
    color: effectiveMeta?.color ?? raw.color ?? '#64748B',
    backgroundColor: effectiveMeta?.backgroundColor ?? raw.backgroundColor ?? raw.background_color ?? '#F1F5F9',
    borderColor: effectiveMeta?.borderColor ?? raw.borderColor ?? raw.border_color ?? '#CBD5E1',
    topDetections: rawTop.map((item) => ({
      damageType: item.damageType || item.damage_type || 'D40',
      damageLabel: item.damageLabel || item.damage_label || 'Hư hỏng mặt đường',
      className: item.className || item.class_name || item.damageType || item.damage_type || 'D40',
      confidence: Number(item.confidence ?? 0),
      confidencePercent: Number(item.confidencePercent ?? item.confidence_percent ?? 0),
    })),
    totalDetectionsCount: Number(raw.totalDetectionsCount ?? raw.total_detections_count ?? 0),
    distinctDamageTypes: Array.isArray(raw.distinctDamageTypes || raw.distinct_damage_types)
      ? raw.distinctDamageTypes || raw.distinct_damage_types
      : [],
    effectiveLevelCode: effectiveMeta?.code ?? 'unrated',
    effectiveLevelNumber: effectiveMeta?.levelNumber ?? null,
    effectiveLevelLabel: effectiveMeta?.label ?? 'Chưa xác định mức ưu tiên',
    effectiveShortLabel: effectiveMeta?.shortLabel ?? 'Chưa xếp cấp',
    isFieldVerified,
  };
}

function extractBboxAreaRatio(det, imageArea) {
  if (!Number.isFinite(imageArea) || imageArea <= 0) {
    return null;
  }
  const bbox = det?.bbox;
  if (!bbox || typeof bbox !== 'object') {
    return null;
  }
  const x1 = Number(bbox.x1 ?? 0);
  const y1 = Number(bbox.y1 ?? 0);
  const x2 = Number(bbox.x2 ?? 0);
  const y2 = Number(bbox.y2 ?? 0);
  if (![x1, y1, x2, y2].every(Number.isFinite)) {
    return null;
  }
  const boxArea = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (boxArea <= 0) {
    return null;
  }
  return Math.max(0, Math.min(1, boxArea / imageArea));
}

function getConfidenceFactor(confidence) {
  const clamped = Math.max(0, Math.min(1, confidence));
  const scaled = Math.min(1, Math.max(0, clamped - CONFIDENCE_FLOOR) / CONFIDENCE_SPAN);
  return CONFIDENCE_BASE_FACTOR + CONFIDENCE_SLOPE_FACTOR * scaled;
}

export function computePriorityAssessment(reportOrAiResult, explicitFieldPriority = null) {
  if (!reportOrAiResult) {
    return {
      score: 0,
      scorePercent: 0,
      levelCode: 'unrated',
      levelNumber: null,
      levelLabel: 'Chưa xác định mức ưu tiên',
      shortLabel: 'Chưa xếp cấp',
      thresholdText: 'Chưa có đánh giá tự động',
      formulaText: 'Chưa phát hiện hư hỏng rõ ràng trong ảnh',
      technicalDescription: 'Chưa nhận dạng được hư hỏng từ ảnh; chờ kỹ sư thẩm định.',
      citizenSummary: 'Phản ánh đã được tiếp nhận và chờ kiểm tra thực tế.',
      color: '#64748B',
      backgroundColor: '#F1F5F9',
      borderColor: '#CBD5E1',
      topDetections: [],
      totalDetectionsCount: 0,
      distinctDamageTypes: [],
      effectiveLevelCode: 'unrated',
      effectiveLevelNumber: null,
      effectiveLevelLabel: 'Chưa xác định mức ưu tiên',
      effectiveShortLabel: 'Chưa xếp cấp',
      isFieldVerified: false,
    };
  }

  const fieldPriority =
    explicitFieldPriority ??
    reportOrAiResult.field_priority ??
    reportOrAiResult.fieldPriority ??
    null;

  // Ưu tiên dữ liệu priority_assessment chuẩn do Backend trả về để đồng bộ 100% giữa API, Map GIS và Mobile
  const backendAssessment =
    reportOrAiResult.priority_assessment ||
    reportOrAiResult.priorityAssessment ||
    reportOrAiResult.ai_result?.priority_assessment ||
    reportOrAiResult.aiResult?.priorityAssessment ||
    null;

  if (backendAssessment) {
    const hydrated = hydrateBackendPriorityAssessment(backendAssessment, fieldPriority);
    if (hydrated) {
      return hydrated;
    }
  }

  const aiResult = reportOrAiResult.ai_result || reportOrAiResult.aiResult || reportOrAiResult;
  const imageWidth = Number(
    aiResult?.image_width ?? aiResult?.imageWidth ?? reportOrAiResult?.image_width ?? reportOrAiResult?.imageWidth ?? 0,
  );
  const imageHeight = Number(
    aiResult?.image_height ?? aiResult?.imageHeight ?? reportOrAiResult?.image_height ?? reportOrAiResult?.imageHeight ?? 0,
  );
  const imageArea =
    Number.isFinite(imageWidth) && Number.isFinite(imageHeight) && imageWidth > 0 && imageHeight > 0
      ? imageWidth * imageHeight
      : 0;

  let rawDetections = [];
  if (Array.isArray(aiResult?.detections)) {
    rawDetections = aiResult.detections;
  } else if (Array.isArray(reportOrAiResult?.detections)) {
    rawDetections = reportOrAiResult.detections;
  } else if (Number.isFinite(Number(reportOrAiResult?.confidence)) && Number(reportOrAiResult.confidence) > 0) {
    rawDetections = [
      {
        damage_type:
          reportOrAiResult.corrected_damage_type ||
          reportOrAiResult.field_verified_damage_type ||
          reportOrAiResult.damage_type ||
          'D40',
        confidence: Number(reportOrAiResult.confidence),
      },
    ];
  }

  const scoredEntries = [];

  for (const det of rawDetections) {
    const conf = Number(det?.confidence ?? 0);
    if (!Number.isFinite(conf) || conf <= 0) {
      continue;
    }
    const clampedConf = Math.max(0, Math.min(1, conf));
    const dType = String(det?.damage_type || det?.damageType || 'D40').trim().toUpperCase();
    const dMeta = getRoadDamageType(dType);

    const baseWeight = DAMAGE_TYPE_BASE_WEIGHT[dType] ?? 30.0;
    const detScore = baseWeight * getConfidenceFactor(clampedConf);
    const areaRatio = extractBboxAreaRatio(det, imageArea);

    scoredEntries.push({
      detScore,
      areaRatio,
      item: {
        damageType: dType,
        damageLabel: dMeta?.label || 'Hư hỏng mặt đường',
        className: det?.class_name || det?.className || dType,
        confidence: Number(clampedConf.toFixed(4)),
        confidencePercent: Number((clampedConf * 100).toFixed(1)),
      },
    });
  }

  const rawVerifiedType = String(
    reportOrAiResult?.corrected_damage_type ||
      reportOrAiResult?.correctedDamageType ||
      reportOrAiResult?.field_verified_damage_type ||
      reportOrAiResult?.fieldVerifiedDamageType ||
      '',
  )
    .trim()
    .toUpperCase();
  const normalizedVerifiedType = VERIFIED_DAMAGE_FALLBACK_SCORE[rawVerifiedType] ? rawVerifiedType : '';

  const fieldMeta = getFieldPriorityMeta(fieldPriority);
  const isFieldVerified = Boolean(fieldMeta);
  const totalDetectionsCount = scoredEntries.length;

  if (totalDetectionsCount === 0) {
    if (fieldMeta) {
      return {
        score: 0,
        scorePercent: 0,
        levelCode: 'unrated',
        levelNumber: null,
        levelLabel: 'Chưa xác định mức ưu tiên',
        shortLabel: 'Chưa xếp cấp',
        thresholdText: fieldMeta.thresholdText,
        formulaText: 'AI không phát hiện hư hỏng; áp dụng mức ưu tiên do kỹ sư thẩm định thực địa',
        technicalDescription: fieldMeta.technicalDescription,
        citizenSummary: fieldMeta.citizenSummary,
        color: fieldMeta.color,
        backgroundColor: fieldMeta.backgroundColor,
        borderColor: fieldMeta.borderColor,
        topDetections: [],
        totalDetectionsCount: 0,
        distinctDamageTypes: normalizedVerifiedType ? [normalizedVerifiedType] : [],
        effectiveLevelCode: fieldMeta.code,
        effectiveLevelNumber: fieldMeta.levelNumber,
        effectiveLevelLabel: fieldMeta.label,
        effectiveShortLabel: fieldMeta.shortLabel,
        isFieldVerified: true,
      };
    }

    if (normalizedVerifiedType) {
      const fallbackPoints = Number(VERIFIED_DAMAGE_FALLBACK_SCORE[normalizedVerifiedType].toFixed(1));
      const fallbackScore = Number((fallbackPoints / 100).toFixed(4));
      const effectiveCode = classifyPriorityScore(fallbackScore, 1);
      const effectiveMeta = PRIORITY_LEVEL_METADATA[effectiveCode] || null;
      const dMeta = getRoadDamageType(normalizedVerifiedType);
      return {
        score: fallbackScore,
        scorePercent: fallbackPoints,
        levelCode: 'unrated',
        levelNumber: null,
        levelLabel: 'Chưa xác định mức ưu tiên',
        shortLabel: 'Chưa xếp cấp',
        thresholdText: effectiveMeta?.thresholdText ?? 'Chưa có đánh giá tự động',
        formulaText: `Đánh giá nền theo loại hư hỏng đã xác minh thủ công (${normalizedVerifiedType} – ${dMeta?.label || normalizedVerifiedType}): ${fallbackPoints} điểm`,
        technicalDescription: effectiveMeta?.technicalDescription ?? '',
        citizenSummary: effectiveMeta?.citizenSummary ?? '',
        color: effectiveMeta?.color ?? '#64748B',
        backgroundColor: effectiveMeta?.backgroundColor ?? '#F1F5F9',
        borderColor: effectiveMeta?.borderColor ?? '#CBD5E1',
        topDetections: [],
        totalDetectionsCount: 0,
        distinctDamageTypes: [normalizedVerifiedType],
        effectiveLevelCode: effectiveMeta?.code ?? 'unrated',
        effectiveLevelNumber: effectiveMeta?.levelNumber ?? null,
        effectiveLevelLabel: effectiveMeta?.label ?? 'Chưa xác định mức ưu tiên',
        effectiveShortLabel: effectiveMeta?.shortLabel ?? 'Chưa xếp cấp',
        isFieldVerified: false,
      };
    }

    return {
      score: 0,
      scorePercent: 0,
      levelCode: 'unrated',
      levelNumber: null,
      levelLabel: 'Chưa xác định mức ưu tiên',
      shortLabel: 'Chưa xếp cấp',
      thresholdText: 'Chưa có đánh giá tự động',
      formulaText: 'Chưa phát hiện hư hỏng rõ ràng trong ảnh',
      technicalDescription: 'Chưa nhận dạng được hư hỏng từ ảnh; chờ kỹ sư thẩm định.',
      citizenSummary: 'Phản ánh đã được tiếp nhận và chờ kiểm tra thực tế.',
      color: '#64748B',
      backgroundColor: '#F1F5F9',
      borderColor: '#CBD5E1',
      topDetections: [],
      totalDetectionsCount: 0,
      distinctDamageTypes: [],
      effectiveLevelCode: 'unrated',
      effectiveLevelNumber: null,
      effectiveLevelLabel: 'Chưa xác định mức ưu tiên',
      effectiveShortLabel: 'Chưa xếp cấp',
      isFieldVerified: false,
    };
  }

  scoredEntries.sort((a, b) => b.detScore - a.detScore || b.item.confidence - a.item.confidence);

  if (normalizedVerifiedType && scoredEntries[0].item.damageType !== normalizedVerifiedType) {
    const topEntry = scoredEntries[0];
    const verifiedMeta = getRoadDamageType(normalizedVerifiedType);
    const updatedItem = {
      ...topEntry.item,
      damageType: normalizedVerifiedType,
      damageLabel: verifiedMeta?.label || 'Hư hỏng mặt đường',
    };
    scoredEntries[0] = {
      detScore: (DAMAGE_TYPE_BASE_WEIGHT[normalizedVerifiedType] ?? 30.0) * getConfidenceFactor(updatedItem.confidence),
      areaRatio: topEntry.areaRatio,
      item: updatedItem,
    };
    scoredEntries.sort((a, b) => b.detScore - a.detScore || b.item.confidence - a.item.confidence);
  }

  const distinctDamageTypes = [];
  let weightedAreaSum = 0;
  let hasValidArea = false;
  for (const entry of scoredEntries) {
    const dType = entry.item.damageType;
    if (!distinctDamageTypes.includes(dType)) {
      distinctDamageTypes.push(dType);
    }
    if (entry.areaRatio !== null && entry.areaRatio > 0) {
      hasValidArea = true;
      weightedAreaSum += entry.areaRatio * (DAMAGE_TYPE_AREA_FACTOR[dType] ?? 0.6);
    }
  }

  const topDetections = scoredEntries.slice(0, 3).map((entry) => entry.item);

  const primaryPoints = scoredEntries[0].detScore;
  const areaPoints = hasValidArea
    ? Math.min(MAX_AREA_BONUS, AREA_BONUS_MULTIPLIER * Math.sqrt(Math.min(MAX_EFFECTIVE_AREA_RATIO, weightedAreaSum)))
    : NEUTRAL_FALLBACK_AREA_BONUS;

  let multiDetPoints = 0;
  for (let i = 0; i < MULTI_DETECTION_WEIGHTS.length && i + 1 < scoredEntries.length; i += 1) {
    multiDetPoints += scoredEntries[i + 1].detScore * MULTI_DETECTION_WEIGHTS[i];
  }

  const hasD40 = distinctDamageTypes.includes('D40');
  const hasD20 = distinctDamageTypes.includes('D20');
  const comboPoints =
    hasD40 && hasD20
      ? COMBO_D40_D20_BONUS
      : distinctDamageTypes.length >= 2
        ? COMBO_MULTI_TYPE_BONUS
        : 0;

  const multiPoints = Math.min(MAX_MULTI_BONUS, multiDetPoints + comboPoints);
  const totalPoints = Math.min(100, primaryPoints + areaPoints + multiPoints);

  const scorePercent = Number(totalPoints.toFixed(1));
  const score = Number((scorePercent / 100).toFixed(4));
  const levelCode = classifyPriorityScore(score, totalDetectionsCount);

  const aiMeta = PRIORITY_LEVEL_METADATA[levelCode] || null;
  const effectiveMeta = fieldMeta || aiMeta;

  const formulaText = `Phát hiện ${totalDetectionsCount} vùng hư hỏng • ${scorePercent} điểm`;

  return {
    score,
    scorePercent,
    levelCode,
    levelNumber: aiMeta?.levelNumber ?? null,
    levelLabel: aiMeta?.label ?? 'Chưa xác định mức ưu tiên',
    shortLabel: aiMeta?.shortLabel ?? 'Chưa xếp cấp',
    thresholdText: (isFieldVerified ? effectiveMeta?.thresholdText : aiMeta?.thresholdText) ?? 'Chưa có đánh giá tự động',
    formulaText,
    technicalDescription:
      (isFieldVerified ? effectiveMeta?.technicalDescription : aiMeta?.technicalDescription) ??
      'Chưa nhận dạng được hư hỏng từ ảnh; chờ kỹ sư thẩm định.',
    citizenSummary:
      effectiveMeta?.citizenSummary ??
      'Phản ánh đã được tiếp nhận và chờ kiểm tra thực tế.',
    color: effectiveMeta?.color ?? '#64748B',
    backgroundColor: effectiveMeta?.backgroundColor ?? '#F1F5F9',
    borderColor: effectiveMeta?.borderColor ?? '#CBD5E1',
    topDetections,
    totalDetectionsCount,
    distinctDamageTypes,
    effectiveLevelCode: effectiveMeta?.code ?? 'unrated',
    effectiveLevelNumber: effectiveMeta?.levelNumber ?? null,
    effectiveLevelLabel: effectiveMeta?.label ?? 'Chưa xác định mức ưu tiên',
    effectiveShortLabel: effectiveMeta?.shortLabel ?? 'Chưa xếp cấp',
    isFieldVerified,
  };
}

export function getFieldWorkflowMeta(value) {
  return getFieldWorkflowStatus(value);
}

export function getRoadDamageTypeColor(value) {
  return getRoadDamageType(value).color;
}
