import { StyleSheet, Text, View } from 'react-native';
import { computePriorityAssessment } from '../../../../../../packages/shared-constants/src/fieldDomainMetadata';
import InfoCard from '../../../components/InfoCard';
import { colors, damageTypeTheme, radius, spacing } from '../../../constants/theme';
import { getDamageTypeDisplayLabel } from '../../../services/reportService';
import type { DamageDetection, ReportDetail } from '../../../types/roadDamage';

type ReportDetailAiCardProps = {
  aiStatus: string;
  aiResult: ReportDetail['aiResult'];
  fieldPriority?: string | null;
  correctedDamageType?: string | null;
  priorityAssessment?: unknown;
};

export default function ReportDetailAiCard({
  aiResult,
  fieldPriority,
  correctedDamageType,
  priorityAssessment: backendPriorityAssessment,
}: ReportDetailAiCardProps) {
  const priorityAssessment = computePriorityAssessment(
    {
      aiResult,
      fieldPriority,
      correctedDamageType,
      priorityAssessment: backendPriorityAssessment,
    },
    fieldPriority,
  );
  const sortedDetections = [...(aiResult.detections || [])].sort(
    (a, b) => Number(b.confidence || 0) - Number(a.confidence || 0),
  );

  return (
    <InfoCard>
      <Text selectable style={styles.sectionTitle}>
        Kết quả nhận dạng & Mức độ ưu tiên
      </Text>
      {aiResult.message ? (
        <Text selectable style={styles.meta}>
          {aiResult.message}
        </Text>
      ) : null}

      {priorityAssessment.effectiveLevelCode !== 'unrated' ? (
        <View
          style={[
            styles.priorityBanner,
            {
              backgroundColor: priorityAssessment.backgroundColor,
              borderColor: priorityAssessment.borderColor,
            },
          ]}
        >
          <View style={styles.priorityHeaderRow}>
            <Text selectable style={[styles.priorityLevelTitle, { color: priorityAssessment.color }]}>
              {priorityAssessment.effectiveLevelLabel}
            </Text>
            {priorityAssessment.isFieldVerified ? (
              <Text selectable style={[styles.priorityScoreBadge, { color: priorityAssessment.color }]}>
                Kỹ sư xác minh
              </Text>
            ) : null}
          </View>
          <Text selectable style={styles.priorityCitizenText}>
            {priorityAssessment.citizenSummary}
          </Text>
        </View>
      ) : null}

      {sortedDetections.length > 0 ? (
        <View style={styles.detectionList}>
          {sortedDetections.map((detection, index) => (
            <DetectionRow
              key={`${detection.damageType}-${index}`}
              detection={detection}
              index={index}
            />
          ))}
        </View>
      ) : (
        <View style={styles.emptyDetectionBox}>
          <Text selectable style={styles.emptyDetectionText}>
            Hệ thống chưa phát hiện hư hỏng rõ ràng. Phản ánh này cần được kiểm tra thêm.
          </Text>
        </View>
      )}
    </InfoCard>
  );
}

function DetectionRow({
  detection,
  index,
}: {
  detection: DamageDetection;
  index: number;
}) {
  const damageTheme = damageTypeTheme[detection.damageType as keyof typeof damageTypeTheme];
  const label =
    getDamageTypeDisplayLabel(detection.damageType) ||
    detection.className ||
    damageTheme?.label ||
    detection.damageType;

  return (
    <View style={styles.detectionRow}>
      <View style={styles.detectionHeader}>
        <Text selectable style={styles.detectionTitle}>
          #{index + 1} {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sectionTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '800',
  },
  meta: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
  priorityBanner: {
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: 4,
  },
  priorityHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  priorityLevelTitle: {
    fontSize: 14,
    fontWeight: '800',
  },
  priorityScoreBadge: {
    fontSize: 13,
    fontWeight: '800',
  },
  priorityFormulaText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  priorityCitizenText: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
  detectionList: {
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  detectionRow: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  detectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  detectionTitle: {
    flex: 1,
    color: colors.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  confidence: {
    color: colors.primary,
    fontSize: 14,
    fontWeight: '800',
  },
  bbox: {
    color: colors.textMuted,
    fontSize: 11,
  },
  emptyDetectionBox: {
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: spacing.xs,
  },
  emptyDetectionText: {
    color: colors.textMuted,
    fontSize: 12,
    lineHeight: 18,
  },
});
