import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import EmptyState from '../../components/EmptyState';
import { ReportCardSkeleton } from '../../components/Skeleton';
import StateMessage from '../../components/StateMessage';
import StatusBadge from '../../components/StatusBadge';
import { colors, radius, spacing } from '../../constants/theme';
import { clearAsyncDataCache } from '../../hooks/useAsyncData';
import {
  fetchReportHistory,
  fetchUserNotifications,
  getReportHistoryErrorMessage,
  hasMeaningfulProcessingUpdate,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  type UserNotificationItem,
} from '../../services/reportService';
import type { RootStackParamList } from '../../types/navigation';
import type { Report } from '../../types/roadDamage';

type ProcessingUpdatesScreenProps = NativeStackScreenProps<
  RootStackParamList,
  'ProcessingUpdatesScreen'
>;

type ReportUpdateItem = {
  id: string;
  reportId: string;
  title: string;
  status: Report['status'];
  statusTitle: string;
  updatedAtLabel: string;
  sortTime: number;
  description: string;
};

export default function ProcessingUpdatesScreen({ navigation }: ProcessingUpdatesScreenProps) {
  const insets = useSafeAreaInsets();
  const [reports, setReports] = useState<Report[]>([]);
  const [notifications, setNotifications] = useState<UserNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const isMountedRef = useRef(true);
  const latestRequestIdRef = useRef(0);
  const markingIdsRef = useRef<Set<number>>(new Set());
  const markingAllRef = useRef(false);

  const loadReports = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    const requestId = latestRequestIdRef.current + 1;
    latestRequestIdRef.current = requestId;

    if (mode === 'refresh') {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }

    setError('');

    try {
      const [nextReports, notifResult] = await Promise.all([
        fetchReportHistory(),
        fetchUserNotifications().catch(() => null),
      ]);

      if (!isMountedRef.current || latestRequestIdRef.current !== requestId) {
        return;
      }

      setReports(nextReports);
      if (notifResult) {
        setNotifications(notifResult.items);
        setUnreadCount(notifResult.unread_count);
      }
    } catch (loadError) {
      if (!isMountedRef.current || latestRequestIdRef.current !== requestId) {
        return;
      }

      setError(getReportHistoryErrorMessage(loadError));
    } finally {
      if (isMountedRef.current && latestRequestIdRef.current === requestId) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  const handleMarkNotificationRead = useCallback(async (notificationId: number) => {
    if (markingIdsRef.current.has(notificationId)) {
      return;
    }
    markingIdsRef.current.add(notificationId);
    try {
      await markNotificationAsRead(notificationId);
      clearAsyncDataCache('user_notifications');
      if (!isMountedRef.current) return;
      setNotifications((prev) => {
        const target = prev.find((item) => item.id === notificationId);
        if (target && !target.is_read) {
          setUnreadCount((count) => Math.max(0, count - 1));
        }
        return prev.map((item) => (item.id === notificationId ? { ...item, is_read: true } : item));
      });
    } catch {
      // Ignore transient mark-read errors.
    } finally {
      markingIdsRef.current.delete(notificationId);
    }
  }, []);

  const handleMarkAllRead = useCallback(async () => {
    if (markingAllRef.current) {
      return;
    }
    markingAllRef.current = true;
    try {
      await markAllNotificationsAsRead();
      clearAsyncDataCache('user_notifications');
      if (!isMountedRef.current) return;
      setNotifications((prev) => prev.map((item) => ({ ...item, is_read: true })));
      setUnreadCount(0);
    } catch {
      // Ignore transient mark-all errors.
    } finally {
      markingAllRef.current = false;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    void loadReports();

    return () => {
      isMountedRef.current = false;
    };
  }, [loadReports]);

  const updates = useMemo<ReportUpdateItem[]>(() => {
    return reports
      .map((report) => {
        if (!hasMeaningfulProcessingUpdate(report)) {
          return null;
        }

        const updatedAtRaw = report.updatedAtRaw ?? report.createdAtRaw ?? '';
        const createdAtRaw = report.createdAtRaw ?? '';

        return {
          id: `${report.id}-${updatedAtRaw || report.createdAt}`,
          reportId: report.id,
          title: report.title,
          status: report.status,
          statusTitle: getProcessingUpdateTitle(report.status),
          updatedAtLabel: `Cập nhật lúc ${report.updatedAt ?? report.createdAt}`,
          sortTime: Date.parse(updatedAtRaw || createdAtRaw || '') || 0,
          description: getProcessingUpdateDescription(report.status),
        };
      })
      .filter((item): item is ReportUpdateItem => Boolean(item))
      .sort((left, right) => right.sortTime - left.sortTime);
  }, [reports]);

  return (
    <SafeAreaView edges={['left', 'right']} style={styles.safeArea}>
      <FlatList
        data={updates}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.container,
          { paddingBottom: Math.max(spacing.xxl, insets.bottom + 24) },
        ]}
        refreshControl={
          <RefreshControl
            colors={[colors.primary]}
            refreshing={isRefreshing}
            tintColor={colors.primary}
            onRefresh={() => {
              void loadReports('refresh');
            }}
          />
        }
        ListHeaderComponent={
          <View style={styles.headerWrapper}>
            <View style={styles.headerCard}>
              <Text selectable style={styles.headerTitle}>
                Cập nhật xử lý
              </Text>
              <Text selectable style={styles.headerSubtitle}>
                Theo dõi thay đổi xử lý và thông báo khu vực hạn chế phản ánh.
              </Text>
            </View>

            {notifications.length > 0 ? (
              <View style={styles.notificationsSection}>
                <View style={styles.notificationsHeaderRow}>
                  <Text selectable style={styles.notificationsSectionTitle}>
                    Thông báo hệ thống ({notifications.length})
                  </Text>
                  {unreadCount > 0 ? (
                    <Pressable onPress={() => void handleMarkAllRead()}>
                      <Text style={styles.markAllReadLink}>Đánh dấu đã đọc hết</Text>
                    </Pressable>
                  ) : null}
                </View>

                {notifications.map((notif) => (
                  <Pressable
                    key={String(notif.id)}
                    onPress={() => {
                      if (!notif.is_read) {
                        void handleMarkNotificationRead(notif.id);
                      }
                      const linkedReportId = notif.metadata?.report_id;
                      if (typeof linkedReportId === 'string' && linkedReportId.trim()) {
                        navigation.navigate('ReportDetailScreen', { reportId: linkedReportId });
                      }
                    }}
                    style={[
                      styles.notificationCard,
                      !notif.is_read ? styles.notificationCardUnread : null,
                    ]}
                  >
                    <View style={styles.updateTopRow}>
                      <View
                        style={[
                          styles.notificationIndicator,
                          notif.is_read ? styles.notificationIndicatorRead : null,
                        ]}
                      />
                      <Text selectable numberOfLines={2} style={styles.notificationTitle}>
                        {notif.title}
                      </Text>
                      {!notif.is_read ? (
                        <View style={styles.unreadPill}>
                          <Text style={styles.unreadPillText}>Mới</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text selectable style={styles.notificationMessage}>
                      {notif.message}
                    </Text>
                    <Text selectable style={styles.updateTime}>
                      {new Date(notif.created_at).toLocaleString('vi-VN')}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <View style={styles.updateCard}>
            <View style={styles.updateTopRow}>
              <View style={styles.updateIndicator} />
              <Text selectable numberOfLines={1} style={styles.updateStatusTitle}>
                {item.statusTitle}
              </Text>
              <StatusBadge status={item.status} size="sm" />
            </View>

            <Text selectable numberOfLines={2} style={styles.updateTitle}>
              {item.title}
            </Text>

            <View style={styles.updateFooter}>
              <Text selectable numberOfLines={1} style={styles.updateTime}>
                {item.updatedAtLabel}
              </Text>

              <Text selectable style={styles.updateLink} onPress={() => navigation.navigate('ReportDetailScreen', { reportId: item.reportId })}>
                Chi tiết
              </Text>
            </View>
          </View>
        )}
        ListEmptyComponent={
          <>
            {isLoading ? (
              <>
                <ReportCardSkeleton />
                <ReportCardSkeleton />
              </>
            ) : null}

            {!isLoading && error ? (
              <StateMessage
                title="Không tải được cập nhật xử lý"
                description={error}
                tone="error"
              />
            ) : null}

            {!isLoading && !error && updates.length === 0 && notifications.length === 0 ? (
          <EmptyState
            icon="notifications-outline"
            title="Chưa có cập nhật mới"
            description="Khi phản ánh được quản lý cập nhật, thông tin sẽ xuất hiện tại đây."
          />
        ) : null}
      </>
        }
      />
    </SafeAreaView>
  );
}

function getProcessingUpdateTitle(status: Report['status']): string {
  switch (status) {
    case 'pending':
      return 'Đã tiếp nhận phản ánh';
    case 'processing':
      return 'Đã xác minh phản ánh';
    case 'repaired':
      return 'Đã xử lý xong phản ánh';
    case 'rejected':
      return 'Đã từ chối phản ánh';
    default:
      return 'Đã cập nhật phản ánh';
  }
}

function getProcessingUpdateDescription(status: Report['status']): string {
  switch (status) {
    case 'pending':
      return 'Phản ánh đã được tiếp nhận và đang chờ xác minh.';
    case 'processing':
      return 'Phản ánh đã được xác minh và đang được xử lý.';
    case 'repaired':
      return 'Phản ánh đã được xử lý xong.';
    case 'rejected':
      return 'Phản ánh đã bị từ chối sau khi kiểm tra.';
    default:
      return 'Phản ánh đã có cập nhật trạng thái xử lý.';
  }
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flexGrow: 1,
    padding: spacing.lg,
    gap: spacing.md,
  },
  headerCard: {
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  headerTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '900',
  },
  headerSubtitle: {
    color: colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '700',
  },
  updateCard: {
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  updateTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  updateIndicator: {
    width: 10,
    height: 10,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
  },
  updateStatusTitle: {
    flex: 1,
    color: colors.primaryDark,
    fontSize: 14,
    fontWeight: '900',
  },
  updateTitle: {
    color: colors.text,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '800',
  },
  updateFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  updateTime: {
    flex: 1,
    color: colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  updateLink: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '800',
  },
  headerWrapper: {
    gap: spacing.md,
  },
  notificationsSection: {
    gap: spacing.sm,
  },
  notificationsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  notificationsSectionTitle: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '800',
  },
  markAllReadLink: {
    color: colors.primary,
    fontSize: 12,
    fontWeight: '800',
  },
  notificationCard: {
    borderRadius: radius.lg,
    padding: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.xs,
  },
  notificationCardUnread: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  notificationIndicator: {
    width: 10,
    height: 10,
    borderRadius: radius.full,
    backgroundColor: colors.danger,
  },
  notificationIndicatorRead: {
    backgroundColor: colors.textMuted,
  },
  notificationTitle: {
    flex: 1,
    color: colors.danger,
    fontSize: 14,
    fontWeight: '800',
  },
  notificationMessage: {
    color: colors.text,
    fontSize: 13,
    lineHeight: 19,
  },
  unreadPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.full,
    backgroundColor: colors.danger,
  },
  unreadPillText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
});
