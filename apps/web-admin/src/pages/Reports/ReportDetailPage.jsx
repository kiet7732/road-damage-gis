import { useEffect, useMemo, useState } from 'react';
import { FiTrash2 } from 'react-icons/fi';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiClientError } from '../../../../../packages/api-client/src';
import { UI_COLORS } from '../../constants/statusColors';
import { formatDateTime, getStatusLabel } from '../../utils/formatters';
import { getEffectiveDamageType, getReportPriorityAssessment } from '../../utils/reportDamage';
import ConfirmDialog from '../../components/ConfirmDialog';
import EmptyState from '../../components/EmptyState';
import PageHeader from '../../components/PageHeader';
import Panel from '../../components/Panel';
import ReportImageInspector from '../../components/ReportImageInspector';
import ReportMiniMap from '../../components/ReportMiniMap';
import Skeleton from '../../components/Skeleton';
import { useToast } from '../../components/ToastProvider';
import useAsyncData from '../../hooks/useAsyncData';
import { useAuth } from '../../hooks/useAuth';
import { deleteAdminReport, getReportDeleteErrorMessage } from '../../services/reportAdminService';
import {
  assignReportEngineer,
  fetchAdminReportDetail,
  fetchEngineerTimeline,
  fetchProvinceEngineers,
  getReportDetailErrorMessage,
  reassignReportEngineer,
  reverifyAdminReportAi,
  revokeReportEngineer,
  updateAdminReportDamageType,
  updateAdminReportPriority,
  updateAdminReportStatus,
} from '../../services/reportDetailService';
import ReportEngineerAssignCard from '../../components/report-detail/ReportEngineerAssignCard';
import ReportInfoCard from '../../components/report-detail/ReportInfoCard';
import ReportPriorityAssessmentCard from '../../components/report-detail/ReportPriorityAssessmentCard';
import ReportSurveyEvidenceCard from '../../components/report-detail/ReportSurveyEvidenceCard';
import ReportStatusActionCard from '../../components/report-detail/ReportStatusActionCard';
import ReportTimelineCard from '../../components/report-detail/ReportTimelineCard';
import ReportPhotoLightboxModal from '../../components/report-detail/ReportPhotoLightboxModal';

export default function ReportDetailPage() {
  const { reportId } = useParams();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { managedProvince, isSuperAdmin, isProvinceOfficer, canAccessProvince } = useAuth();
  const [reportState, setReportState] = useState(null);
  const [statusDraft, setStatusDraft] = useState('pending');
  const [adminNoteDraft, setAdminNoteDraft] = useState('');
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [damageTypeDraft, setDamageTypeDraft] = useState('D40');
  const [isUpdatingDamageType, setIsUpdatingDamageType] = useState(false);
  const [priorityDraft, setPriorityDraft] = useState('level_3');
  const [isUpdatingPriority, setIsUpdatingPriority] = useState(false);
  const [selectedEngineerId, setSelectedEngineerId] = useState('');
  const [isAssigningEngineer, setIsAssigningEngineer] = useState(false);
  const [isRevokingEngineer, setIsRevokingEngineer] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [isDeletingReport, setIsDeletingReport] = useState(false);
  const [isReverifyingAi, setIsReverifyingAi] = useState(false);

  const {
    data: report,
    isLoading,
    isRefreshing,
    isError,
    error,
    rawError,
    reload,
  } = useAsyncData(async () => {
    if (!reportId) {
      throw new Error('Không tìm thấy mã phản ánh.');
    }

    return fetchAdminReportDetail(reportId);
  }, [reportId]);

  const {
    data: timelineItemsData,
    reload: reloadTimeline,
  } = useAsyncData(async () => {
    if (!reportId) {
      return [];
    }

    try {
      const resp = await fetchEngineerTimeline(reportId);
      return Array.isArray(resp?.items) ? resp.items : [];
    } catch (timelineError) {
      console.warn('Không thể tải dòng thời gian kiểm toán:', timelineError);
      return [];
    }
  }, [reportId]);

  useEffect(() => {
    if (!report) {
      return;
    }

    setReportState(report);
    setStatusDraft(
      !report.status || report.status === 'new' ? 'pending' : report.status,
    );
    setAdminNoteDraft(report.admin_note || '');
    setDamageTypeDraft(getEffectiveDamageType(report) || 'D40');
    const assessment = getReportPriorityAssessment(report);
    setPriorityDraft(
      report.field_priority
        ? (assessment?.effectiveLevelCode && assessment.effectiveLevelCode !== 'unrated'
          ? assessment.effectiveLevelCode
          : 'auto')
        : 'auto',
    );
    setSelectedEngineerId(report.assigned_engineer_id || '');
  }, [report]);

  const activeReport = reportState || report;
  const engineerFilterProvince = activeReport?.province || managedProvince || '';

  const {
    data: provinceEngineersData,
    isLoading: isLoadingEngineers,
  } = useAsyncData(async () => {
    try {
      const resp = await fetchProvinceEngineers(engineerFilterProvince);
      return Array.isArray(resp?.items) ? resp.items : [];
    } catch (engError) {
      console.warn('Không thể tải danh sách kỹ sư cùng vùng:', engError);
      return [];
    }
  }, [engineerFilterProvince]);
  const displayError = isError ? getReportDetailErrorMessage(rawError) : error;
  const isNotFound = rawError instanceof ApiClientError && rawError.status === 404;

  const historyItems = useMemo(() => {
    if (!activeReport) {
      return [];
    }

    const items = [
      {
        key: 'created',
        title: 'Tiếp nhận phản ánh',
        description: `Ghi nhận lúc ${formatDateTime(activeReport.created_at)}.`,
      },
      {
        key: 'ai',
        title: 'Phân tích AI ban đầu',
        description: activeReport?.ai_result?.message || 'Chưa có kết quả nhận dạng.',
      },
    ];

    if (Array.isArray(timelineItemsData) && timelineItemsData.length > 0) {
      const toSafeTimestamp = (value) => {
        if (!value) return 0;
        const ts = new Date(value).getTime();
        return Number.isFinite(ts) ? ts : 0;
      };
      const sortedEvents = [...timelineItemsData].sort(
        (a, b) => toSafeTimestamp(a?.created_at) - toSafeTimestamp(b?.created_at),
      );

      for (const event of sortedEvents) {
        const timeStr = formatDateTime(event.created_at);
        const engineerName = event.engineer_name || 'Kỹ sư hiện trường';

        if (event.action_type === 'claim') {
          items.push({
            key: `action-${event.id}`,
            title: 'Kỹ sư tiếp nhận',
            description: `${engineerName} · ${timeStr}`,
          });
        } else if (event.action_type === 'check_in') {
          const distNum = Number(event.action_payload_json?.distance_meters);
          const dist = event.action_payload_json?.distance_meters != null && Number.isFinite(distNum)
            ? `${distNum.toFixed(2)}m`
            : '≤ 30m';
          const accNum = Number(event.action_payload_json?.gps_accuracy);
          const acc = event.action_payload_json?.gps_accuracy != null && Number.isFinite(accNum)
            ? `±${Math.round(accNum)}m`
            : 'chuẩn';
          items.push({
            key: `action-${event.id}`,
            title: '✓ Check-in hiện trường',
            description: `${engineerName} · ${dist} (GPS ${acc}) · ${timeStr}`,
            isSuccess: true,
          });
        } else if (event.action_type === 'check_in_rejected' || event.action_type === 'rejected_check_in') {
          const rejectReason = event.action_payload_json?.reason || event.action_payload_json?.rejection_reason;
          const reason = rejectReason === 'mock_location_detected'
            ? 'Phát hiện vị trí giả lập'
            : rejectReason === 'accuracy_too_low'
            ? 'Độ chính xác GPS vượt ngưỡng ±20m'
            : rejectReason === 'stale_gps_timestamp'
            ? 'Tọa độ GPS đã quá cũ (> 120s)'
            : 'Vượt quá bán kính 30m';
          items.push({
            key: `action-${event.id}`,
            title: '⚠️ Từ chối check-in',
            description: `${reason} · ${timeStr}`,
            isWarning: true,
          });
        } else if (event.action_type === 'upload_attachment') {
          items.push({
            key: `action-${event.id}`,
            title: 'Tải ảnh khảo sát',
            description: `${engineerName} · ${timeStr}`,
          });
        } else if (event.action_type === 'submit_survey') {
          const payload = event.action_payload_json || {};
          items.push({
            key: `action-${event.id}`,
            title: '✓ Hoàn thành khảo sát',
            description: `${engineerName}: ${payload.verified_damage_type || 'N/A'} | ${payload.severity || 'N/A'} | ${payload.priority || 'N/A'} · ${timeStr}`,
            isSuccess: true,
          });
        } else if (event.action_type === 'admin_assign') {
          items.push({
            key: `action-${event.id}`,
            title: 'Điều phối kỹ sư',
            description: `Phân công lúc ${timeStr}`,
          });
        } else if (event.action_type === 'admin_revoke') {
          items.push({
            key: `action-${event.id}`,
            title: 'Thu hồi quyền kiểm tra',
            description: `Thu hồi lúc ${timeStr}`,
          });
        } else if (event.action_type === 'admin_reverify_ai') {
          const detCount = Number(event.action_payload_json?.detections_count ?? 0);
          items.push({
            key: `action-${event.id}`,
            title: 'Xác minh lại bằng AI',
            description: `${detCount > 0 ? `Phát hiện ${detCount} vùng hư hỏng` : 'Chưa phát hiện hư hỏng rõ ràng'} · ${timeStr}`,
            isSuccess: detCount > 0,
          });
        } else if (event.action_type === 'admin_update_priority') {
          const nextPriority = event.action_payload_json?.field_priority;
          items.push({
            key: `action-${event.id}`,
            title: 'Cập nhật mức độ ưu tiên',
            description: `${nextPriority && nextPriority !== 'auto' ? nextPriority : 'Tự động theo đánh giá AI'} · ${timeStr}`,
          });
        }
      }
    }

    items.push({
      key: 'updated',
      title: 'Trạng thái hiện tại',
      description: `${getStatusLabel(activeReport.status)} · ${formatDateTime(activeReport.updated_at)}`,
    });

    if (activeReport.admin_note) {
      items.push({
        key: 'admin-note',
        title: 'Ghi chú xử lý của cán bộ',
        description: activeReport.admin_note,
      });
    }

    return items;
  }, [activeReport, timelineItemsData]);

  if (isLoading) {
    return (
      <section style={styles.page}>
        <PageHeader
          title="Chi tiết phản ánh"
          subtitle="Đang tải dữ liệu chi tiết phản ánh mặt đường."
        />

        <div style={styles.loadingGrid}>
          <Panel>
            <div style={styles.loadingStack}>
              <Skeleton width="42%" height={22} />
              <Skeleton width="68%" height={14} />
              <Skeleton width="100%" height={360} radius={18} />
            </div>
          </Panel>
          <Panel>
            <div style={styles.loadingStack}>
              <Skeleton width="46%" height={22} />
              <Skeleton width="100%" height={220} radius={16} />
              <Skeleton width="100%" height={120} radius={16} />
            </div>
          </Panel>
        </div>
      </section>
    );
  }

  if (isNotFound) {
    return (
      <section style={styles.page}>
        <PageHeader
          title="Chi tiết phản ánh"
          subtitle="Không tìm thấy dữ liệu với mã phản ánh đã chọn."
        />
        <Panel>
          <EmptyState
            title="Không tìm thấy phản ánh"
            description="Phản ánh có thể đã bị xóa hoặc mã truy cập không còn hợp lệ."
            actionLabel="Quay lại danh sách"
            onAction={() => navigate('/reports')}
          />
        </Panel>
      </section>
    );
  }

  if (isError) {
    return (
      <section style={styles.page}>
        <PageHeader
          title="Chi tiết phản ánh"
          subtitle="Không thể tải dữ liệu phản ánh ở thời điểm hiện tại."
        />
        <Panel>
          <EmptyState
            title="Không tải được chi tiết phản ánh"
            description={displayError || 'Có lỗi xảy ra trong quá trình tải dữ liệu.'}
            actionLabel={isRefreshing ? 'Đang tải lại...' : 'Tải lại'}
            onAction={() => {
              void reload('refresh');
            }}
          />
        </Panel>
      </section>
    );
  }

  if (!activeReport) {
    return null;
  }

  const isMutatingAny =
    isUpdatingStatus ||
    isUpdatingDamageType ||
    isUpdatingPriority ||
    isAssigningEngineer ||
    isRevokingEngineer ||
    isDeletingReport ||
    isReverifyingAi;
  const reportRegionLabel = activeReport.province || managedProvince || 'Chưa xác định';
  const isWithinManagedRegion = canAccessProvince(activeReport.province);
  const canDeleteCurrentReport = Boolean((isSuperAdmin || isProvinceOfficer) && isWithinManagedRegion);
  const activeDetectionsCount = Array.isArray(activeReport?.ai_result?.detections)
    ? activeReport.ai_result.detections.length
    : Number(activeReport?.ai_result?.detections_count || 0);
  const normalizedAiStatus = String(activeReport?.ai_status || '').trim().toLowerCase();
  const isAiUnverified =
    activeDetectionsCount === 0 ||
    normalizedAiStatus === 'no_damage_detected' ||
    normalizedAiStatus === 'manual_review_required' ||
    normalizedAiStatus === 'failed' ||
    normalizedAiStatus === 'error' ||
    normalizedAiStatus === 'pending';
  const canReverifyCurrentReportAi = Boolean(
    (isSuperAdmin || isProvinceOfficer) && isWithinManagedRegion && isAiUnverified,
  );

  const handleReverifyAi = async () => {
    if (!reportId || isMutatingAny || !canReverifyCurrentReportAi) {
      return;
    }

    setIsReverifyingAi(true);
    try {
      const updated = await reverifyAdminReportAi(reportId);
      if (updated) {
        setReportState(updated);
      }
      await Promise.all([reload('refresh'), reloadTimeline('refresh')]);
      const count = Number(updated?.ai_result?.detections_count ?? updated?.ai_result?.detections?.length ?? 0);
      if (count > 0) {
        showToast(`AI đã xác minh lại thành công và phát hiện ${count} vùng hư hỏng.`);
      } else {
        showToast('AI đã phân tích lại nhưng vẫn chưa phát hiện rõ hư hỏng trên ảnh này.', 'info');
      }
    } catch (requestError) {
      showToast(getReportDetailErrorMessage(requestError), 'error');
    } finally {
      setIsReverifyingAi(false);
    }
  };

  const handleConfirmDeleteReport = async () => {
    if (!reportId || isMutatingAny || !canDeleteCurrentReport) {
      return;
    }
    setIsDeletingReport(true);
    try {
      await deleteAdminReport(reportId);
      setIsDeleteConfirmOpen(false);
      showToast(`Đã xóa phản ánh #${String(reportId).slice(0, 8)} thành công.`);
      navigate('/reports', { replace: true });
    } catch (requestError) {
      showToast(getReportDeleteErrorMessage(requestError), 'error');
      if (requestError?.status === 404) {
        setIsDeleteConfirmOpen(false);
        navigate('/reports', { replace: true });
      }
    } finally {
      setIsDeletingReport(false);
    }
  };

  const handleUpdateStatus = async () => {
    if (!reportId || !statusDraft || isMutatingAny || !isWithinManagedRegion) {
      return;
    }

    setIsUpdatingStatus(true);

    try {
      await updateAdminReportStatus(reportId, {
        status: statusDraft,
        admin_note: adminNoteDraft.trim() || null,
      });

      await Promise.all([reload('refresh'), reloadTimeline('refresh')]);
      showToast('Cập nhật trạng thái báo cáo thành công.');
    } catch (requestError) {
      showToast(getReportDetailErrorMessage(requestError), 'error');
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleUpdateDamageType = async () => {
    if (!reportId || !damageTypeDraft || isMutatingAny || !isWithinManagedRegion) {
      return;
    }

    setIsUpdatingDamageType(true);

    try {
      await updateAdminReportDamageType(reportId, {
        corrected_damage_type: damageTypeDraft,
        is_ai_overridden: true,
      });

      await Promise.all([reload('refresh'), reloadTimeline('refresh')]);
      showToast('Đã cập nhật loại hư hỏng sau xác minh.');
    } catch (requestError) {
      showToast(getReportDetailErrorMessage(requestError), 'error');
    } finally {
      setIsUpdatingDamageType(false);
    }
  };

  const handleUpdatePriority = async () => {
    if (!reportId || !priorityDraft || isMutatingAny || !isWithinManagedRegion) {
      return;
    }

    setIsUpdatingPriority(true);
    try {
      const updated = await updateAdminReportPriority(reportId, {
        priority_level: priorityDraft,
      });
      if (updated) {
        setReportState(updated);
      }
      await Promise.all([reload('refresh'), reloadTimeline('refresh')]);
      showToast(
        priorityDraft === 'auto'
          ? 'Đã chuyển mức độ ưu tiên về chế độ tự động theo AI.'
          : 'Đã cập nhật mức độ ưu tiên xử lý thành công.',
      );
    } catch (requestError) {
      showToast(getReportDetailErrorMessage(requestError), 'error');
    } finally {
      setIsUpdatingPriority(false);
    }
  };

  const handleAssignEngineer = async () => {
    if (!reportId || !selectedEngineerId || isMutatingAny || !isWithinManagedRegion) {
      return;
    }

    setIsAssigningEngineer(true);
    try {
      if (activeReport.assigned_engineer_id) {
        await reassignReportEngineer(reportId, selectedEngineerId);
        showToast('Đã đổi kỹ sư giám sát phụ trách phản ánh.');
      } else {
        await assignReportEngineer(reportId, selectedEngineerId);
        showToast('Đã phân công kỹ sư giám sát kiểm tra phản ánh.');
      }
      await Promise.all([reload('refresh'), reloadTimeline('refresh')]);
    } catch (requestError) {
      showToast(getReportDetailErrorMessage(requestError), 'error');
    } finally {
      setIsAssigningEngineer(false);
    }
  };

  const handleRevokeEngineer = async () => {
    if (!reportId || isMutatingAny || !isWithinManagedRegion) {
      return;
    }

    setIsRevokingEngineer(true);
    try {
      await revokeReportEngineer(reportId);
      setSelectedEngineerId('');
      await Promise.all([reload('refresh'), reloadTimeline('refresh')]);
      showToast('Đã thu hồi phân công kỹ sư.');
    } catch (requestError) {
      showToast(getReportDetailErrorMessage(requestError), 'error');
    } finally {
      setIsRevokingEngineer(false);
    }
  };

  return (
    <section style={styles.page}>
      <PageHeader
        title={`Chi tiết phản ánh #${activeReport.id}`}
        subtitle="Ảnh hiện trường, vị trí, mức ưu tiên và thông tin xử lý."
        action={(
          <div style={styles.headerActions}>
            <span style={styles.regionChip}>
              📍 Vùng: <strong>{reportRegionLabel}</strong>
            </span>
            {canDeleteCurrentReport ? (
              <button
                type="button"
                onClick={() => setIsDeleteConfirmOpen(true)}
                disabled={isMutatingAny}
                style={styles.deleteButton}
                title="Xóa vĩnh viễn phản ánh này"
              >
                <FiTrash2 size={15} />
                <span>Xóa phản ánh</span>
              </button>
            ) : null}
            <Link to="/reports" style={styles.backLink}>
              Quay lại danh sách
            </Link>
          </div>
        )}
      />

      {!isWithinManagedRegion ? (
        <div style={styles.regionAlert}>
          Phản ánh này thuộc <strong>{reportRegionLabel}</strong>, nằm ngoài vùng quản lý được phân công ({managedProvince}). Bạn chỉ có quyền duyệt và xử lý các phản ánh trong vùng phụ trách.
        </div>
      ) : null}

      <div className="road-report-detail-layout" style={styles.layout}>
        <div style={styles.mainColumn}>
          <Panel title="Ảnh hiện trường và vùng nhận diện AI">
            <ReportImageInspector
              report={activeReport}
              canReverifyAi={canReverifyCurrentReportAi}
              isReverifyingAi={isReverifyingAi}
              onReverifyAi={handleReverifyAi}
            />
          </Panel>

          <ReportPriorityAssessmentCard
            report={activeReport}
            priorityDraft={priorityDraft}
            setPriorityDraft={setPriorityDraft}
            isUpdatingPriority={isUpdatingPriority}
            onUpdatePriority={handleUpdatePriority}
            disabled={!isWithinManagedRegion || isMutatingAny}
          />

          <ReportInfoCard report={activeReport} />

          <ReportSurveyEvidenceCard
            report={activeReport}
            onSelectPhoto={setSelectedPhoto}
          />
        </div>

        <div style={styles.sideColumn}>
          <Panel title="Vị trí trên bản đồ">
            <ReportMiniMap latitude={activeReport.latitude} longitude={activeReport.longitude} />
          </Panel>

          <ReportEngineerAssignCard
            report={activeReport}
            engineers={provinceEngineersData || []}
            isLoadingEngineers={isLoadingEngineers}
            selectedEngineerId={selectedEngineerId}
            setSelectedEngineerId={setSelectedEngineerId}
            isAssigning={isAssigningEngineer}
            isRevoking={isRevokingEngineer}
            onAssignEngineer={handleAssignEngineer}
            onRevokeEngineer={handleRevokeEngineer}
            disabled={!isWithinManagedRegion || isMutatingAny}
          />

          <ReportStatusActionCard
            report={activeReport}
            statusDraft={statusDraft}
            setStatusDraft={setStatusDraft}
            adminNoteDraft={adminNoteDraft}
            setAdminNoteDraft={setAdminNoteDraft}
            isUpdatingStatus={isUpdatingStatus}
            onUpdateStatus={handleUpdateStatus}
            damageTypeDraft={damageTypeDraft}
            setDamageTypeDraft={setDamageTypeDraft}
            isUpdatingDamageType={isUpdatingDamageType}
            onUpdateDamageType={handleUpdateDamageType}
            disabled={!isWithinManagedRegion || isMutatingAny}
          />

          <ReportTimelineCard historyItems={historyItems} />
        </div>
      </div>

      <ReportPhotoLightboxModal
        selectedPhoto={selectedPhoto}
        onClose={() => setSelectedPhoto(null)}
      />
      <ConfirmDialog
        isOpen={isDeleteConfirmOpen}
        title="Xác nhận xóa phản ánh"
        message={`Bạn có chắc chắn muốn xóa vĩnh viễn phản ánh #${String(activeReport.id || '').slice(0, 8)}${activeReport.formatted_address ? ` (${activeReport.formatted_address})` : ''}? Toàn bộ ảnh hiện trường và lịch sử khảo sát liên quan sẽ bị xóa và không thể khôi phục.`}
        confirmLabel="Xóa phản ánh"
        cancelLabel="Hủy"
        tone="danger"
        isProcessing={isDeletingReport}
        onConfirm={handleConfirmDeleteReport}
        onCancel={() => {
          if (!isDeletingReport) {
            setIsDeleteConfirmOpen(false);
          }
        }}
      />
    </section>
  );
}

const styles = {
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: 24,
    minWidth: 0,
    width: '100%',
    boxSizing: 'border-box',
  },
  layout: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.4fr) minmax(320px, 0.8fr)',
    gap: 18,
    alignItems: 'start',
  },
  mainColumn: {
    display: 'grid',
    gap: 18,
    minWidth: 0,
  },
  sideColumn: {
    display: 'grid',
    gap: 18,
    minWidth: 0,
  },
  backLink: {
    color: UI_COLORS.primary,
    fontWeight: 800,
    textDecoration: 'none',
    whiteSpace: 'nowrap',
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
  },
  loadingGrid: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1.3fr) minmax(320px, 0.7fr)',
    gap: 18,
  },
  loadingStack: {
    display: 'grid',
    gap: 14,
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
  },
  deleteButton: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 12px',
    borderRadius: 10,
    border: '1px solid #FECACA',
    background: '#FEF2F2',
    color: '#DC2626',
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  regionChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 12px',
    borderRadius: 999,
    background: UI_COLORS.primarySoft,
    border: '1px solid #BFDBFE',
    color: UI_COLORS.primaryDark,
    fontSize: 13,
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
  regionAlert: {
    padding: '12px 16px',
    borderRadius: 12,
    background: '#FEF2F2',
    border: '1px solid #FECACA',
    color: '#991B1B',
    fontSize: 13,
    fontWeight: 600,
  },
};
