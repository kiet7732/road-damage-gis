import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { DamageTypeCode } from '../../../../../packages/mobile-shared/src/theme';
import { getFieldPriorityMeta, getFieldSeverityMeta } from '../../../../../packages/shared-constants/src/fieldDomainMetadata';
import type { EngineerRootStackParamList } from '../../types/navigation';
import { AppButton, EmptyState, getDeviceCurrentLocation } from '../../shared/mobileShared';
import {
  fetchEngineerTaskDetail,
  updateEngineerSurvey,
  type EngineerTask,
} from '../../services/engineerReportService';
import SurveyActionsBar from './components/SurveyActionsBar';
import SurveyFormFields from './components/SurveyFormFields';
import SurveyHeaderBanner from './components/SurveyHeaderBanner';
import { engineerColors, engineerSpacing } from '../../styles/engineerTheme';

type Props = NativeStackScreenProps<EngineerRootStackParamList, 'EngineerSurvey'>;

export default function EngineerSurveyScreen({ route, navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { reportId } = route.params;
  const [task, setTask] = useState<EngineerTask | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  const hasLoadedRef = useRef(false);
  const hasHydratedFormRef = useRef(false);
  const isMountedRef = useRef(true);
  const saveLockRef = useRef(false);

  const [verifiedDamageType, setVerifiedDamageType] = useState<DamageTypeCode | null>(null);
  const [severity, setSeverity] = useState('');
  const [priority, setPriority] = useState('');
  const [noteDraft, setNoteDraft] = useState('');

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadTask = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setIsRefreshing(true);
    } else if (!hasLoadedRef.current) {
      setIsLoading(true);
    }
    setError('');
    try {
      const detail = await fetchEngineerTaskDetail(reportId);
      if (!isMountedRef.current) {
        return;
      }
      setTask(detail);
      // Chỉ đổ dữ liệu máy chủ vào form ở lần tải đầu hoặc khi kéo làm mới thủ công,
      // tránh ghi đè dữ liệu kỹ sư đang nhập dở khi quay về từ màn hình Ảnh bổ sung / Check-in.
      if (!hasHydratedFormRef.current || isRefresh) {
        setVerifiedDamageType(detail.fieldVerifiedDamageType ?? detail.type ?? null);
        setSeverity(getFieldSeverityMeta(detail.fieldSeverity || '')?.value || detail.fieldSeverity || '');
        const normalizedFieldPriority = getFieldPriorityMeta(detail.fieldPriority || '')?.value;
        const suggestedAiPriority =
          detail.priorityAssessment?.levelCode !== 'unrated'
            ? detail.priorityAssessment?.levelLabel
            : detail.priorityAssessment?.effectiveLevelCode !== 'unrated'
              ? detail.priorityAssessment?.effectiveLevelLabel
              : '';
        setPriority(normalizedFieldPriority || detail.fieldPriority || suggestedAiPriority || '');
        setNoteDraft(detail.fieldNote || detail.note || '');
        hasHydratedFormRef.current = true;
      }
      hasLoadedRef.current = true;
    } catch (loadError) {
      if (!isMountedRef.current) {
        return;
      }
      setError(loadError instanceof Error ? loadError.message : 'Không tải được phiếu khảo sát.');
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [reportId]);

  const handleRefresh = useCallback(() => {
    void loadTask(true);
  }, [loadTask]);

  useFocusEffect(
    useCallback(() => {
      void loadTask();
    }, [loadTask]),
  );

  const canSubmitSurvey = useMemo(() => {
    return Boolean(verifiedDamageType && severity.trim() && priority.trim());
  }, [priority, severity, verifiedDamageType]);
  const hasCheckedIn = Boolean(task?.checkedInAt);
  const canSubmitFinalSurvey = Boolean(task?.canSubmitSurvey) && canSubmitSurvey && hasCheckedIn;

  const handleSaveSurvey = async (submit: boolean) => {
    if (!task || saveLockRef.current || isSaving) {
      return;
    }

    if (submit && !hasCheckedIn) {
      setError('Cần thực hiện Check-in hiện trường trước khi gửi khảo sát chính thức.');
      return;
    }

    if (submit && !task.canSubmitSurvey) {
      setError('Phiếu khảo sát này không còn ở trạng thái cho phép nộp.');
      return;
    }

    if (submit && !canSubmitSurvey) {
      setError('Vui lòng chọn đầy đủ: Loại hư hỏng, Mức độ và Mức ưu tiên.');
      return;
    }

    saveLockRef.current = true;
    setIsSaving(true);
    setError('');

    if (submit) {
      try {
        const liveLocation = await getDeviceCurrentLocation();
        if (!isMountedRef.current) return;
        if (liveLocation.isMocked) {
          setError(
            'Cảnh báo: Phát hiện thiết bị đang bật chế độ định vị giả lập (Mock Location). Vui lòng tắt các ứng dụng can thiệp GPS để tiếp tục tác nghiệp.',
          );
          saveLockRef.current = false;
          setIsSaving(false);
          return;
        }
      } catch (locErr) {
        if (isMountedRef.current) {
          setError(locErr instanceof Error ? locErr.message : 'Không thể xác thực toạ độ thiết bị.');
          setIsSaving(false);
        }
        saveLockRef.current = false;
        return;
      }
    }

    try {
      const updatedTask = await updateEngineerSurvey(task.id, {
        verifiedDamageType,
        severity,
        priority,
        note: noteDraft,
        submit,
      });
      if (!isMountedRef.current) return;
      setTask(updatedTask);

      if (submit) {
        navigation.replace('EngineerTaskDetail', { reportId: task.id });
      }
    } catch (saveError) {
      if (isMountedRef.current) {
        setError(saveError instanceof Error ? saveError.message : 'Không thể lưu phiếu khảo sát.');
      }
    } finally {
      saveLockRef.current = false;
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  if (isLoading) {
    return (
      <View style={styles.centerState}>
        <ActivityIndicator color={engineerColors.brandAccent} size="large" />
        <Text style={styles.stateText}>Đang nạp dữ liệu phiếu khảo sát...</Text>
      </View>
    );
  }

  if (!task) {
    return (
      <View style={styles.centerState}>
        <EmptyState
          title="LỖI MỞ PHIẾU KHẢO SÁT"
          description={error || 'Không tìm thấy thông tin hồ sơ.'}
          action={<AppButton label="Tải lại" onPress={() => void loadTask()} />}
        />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.keyboardWrap}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.screen,
          { paddingBottom: Math.max(40, insets.bottom + 24) },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            colors={[engineerColors.brandAccent]}
            tintColor={engineerColors.brandAccent}
          />
        }
      >
        <SurveyHeaderBanner
          task={task}
          hasCheckedIn={hasCheckedIn}
          onNavigateToCheckIn={() => navigation.navigate('EngineerCheckIn', { reportId })}
        />

        <SurveyFormFields
          verifiedDamageType={verifiedDamageType}
          setVerifiedDamageType={setVerifiedDamageType}
          severity={severity}
          setSeverity={setSeverity}
          priority={priority}
          setPriority={setPriority}
          priorityAssessment={task.priorityAssessment}
          noteDraft={noteDraft}
          setNoteDraft={setNoteDraft}
        />

        <SurveyActionsBar
          error={error}
          isSaving={isSaving}
          canSubmitFinalSurvey={canSubmitFinalSurvey}
          attachmentCount={task.attachments.length}
          onSubmit={() => void handleSaveSurvey(true)}
          onSaveDraft={() => void handleSaveSurvey(false)}
          onNavigateToAttachments={() => navigation.navigate('EngineerAttachments', { reportId })}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  keyboardWrap: {
    flex: 1,
    backgroundColor: engineerColors.background,
  },
  screen: {
    padding: engineerSpacing.lg,
    gap: engineerSpacing.md,
    backgroundColor: engineerColors.background,
    paddingBottom: 40,
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    backgroundColor: engineerColors.background,
    padding: 32,
  },
  stateText: {
    color: engineerColors.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
});
