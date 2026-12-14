import { DAMAGE_TYPES } from '../constants/statusColors';
import {
  computePriorityAssessment,
  PRIORITY_FILTER_OPTIONS,
  PRIORITY_LEVEL_METADATA,
} from '../../../../packages/shared-constants/src/fieldDomainMetadata';

export { PRIORITY_FILTER_OPTIONS, PRIORITY_LEVEL_METADATA };

export function getAiPredictedDamageType(report) {
  const detections = report?.ai_result?.detections;
  const firstDetection = Array.isArray(detections) && detections.length > 0 ? detections[0] : null;
  if (firstDetection?.damage_type) {
    return firstDetection.damage_type;
  }
  if (report?.damage_type) {
    return report.damage_type;
  }
  if (report?.ai_status === 'no_damage_detected' || report?.ai_status === 'manual_review_required') {
    return null;
  }
  return null;
}

export function getEffectiveDamageType(report) {
  return (
    report?.corrected_damage_type ||
    report?.field_verified_damage_type ||
    report?.damage_type ||
    getAiPredictedDamageType(report) ||
    null
  );
}

export function getAiPredictedDamageTypeLabel(report) {
  const damageType = getAiPredictedDamageType(report);
  if (!damageType) {
    return report?.ai_status === 'no_damage_detected'
      ? 'AI không phát hiện hư hỏng'
      : 'Chưa xác định';
  }
  return DAMAGE_TYPES[damageType]?.label || 'Chưa xác định';
}

export function getEffectiveDamageTypeLabel(report) {
  const damageType = getEffectiveDamageType(report);
  if (!damageType) {
    return report?.ai_status === 'no_damage_detected'
      ? 'AI không phát hiện hư hỏng'
      : 'Chưa xác định';
  }
  return DAMAGE_TYPES[damageType]?.label || 'Chưa xác định';
}

export function getPrimaryConfidence(report) {
  const mapConfidence = Number(report?.confidence);
  if (Number.isFinite(mapConfidence)) {
    return Math.round(mapConfidence * 100);
  }

  const detections = report?.ai_result?.detections;
  const firstDetection = Array.isArray(detections) && detections.length > 0 ? detections[0] : null;
  const confidence = Number(firstDetection?.confidence);

  if (!Number.isFinite(confidence)) {
    return '';
  }

  return Math.round(confidence * 100);
}

export function getReportPriorityAssessment(report) {
  return computePriorityAssessment(report);
}
