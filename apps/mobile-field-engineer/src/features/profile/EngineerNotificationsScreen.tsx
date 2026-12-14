import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  fetchEngineerNotifications,
  formatDateTime,
  markAllEngineerNotificationsAsRead,
  markEngineerNotificationAsRead,
  type EngineerNotificationItem,
} from '../../services/engineerReportService';
import { AppButton, AppIcon, EmptyState } from '../../shared/mobileShared';
import { engineerColors, engineerRadius, engineerSpacing } from '../../styles/engineerTheme';
import type { EngineerRootStackParamList } from '../../types/navigation';

type Props = NativeStackScreenProps<EngineerRootStackParamList, 'EngineerNotifications'>;

export default function EngineerNotificationsScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<EngineerNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState('');
  const isMountedRef = useRef(true);
  const latestRequestIdRef = useRef(0);
  const openingIdRef = useRef<number | null>(null);
  const markingAllRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadNotifications = useCallback(async (refresh = false) => {
    const requestId = latestRequestIdRef.current + 1;
    latestRequestIdRef.current = requestId;
    if (refresh) {
      setIsRefreshing(true);
    } else {
      setIsLoading(true);
    }
    setError('');
    try {
      const result = await fetchEngineerNotifications(50);
      if (!isMountedRef.current || latestRequestIdRef.current !== requestId) return;
      setItems(result.items);
      setUnreadCount(result.unread_count);
    } catch (loadErr) {
      if (!isMountedRef.current || latestRequestIdRef.current !== requestId) return;
      setError(loadErr instanceof Error ? loadErr.message : 'Không tải được danh sách thông báo.');
    } finally {
      if (isMountedRef.current && latestRequestIdRef.current === requestId) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadNotifications(false);
    }, [loadNotifications]),
  );

  const handleOpenNotification = async (item: EngineerNotificationItem) => {
    if (openingIdRef.current === item.id) {
      return;
    }
    openingIdRef.current = item.id;
    try {
      if (!item.is_read) {
        try {
          await markEngineerNotificationAsRead(item.id);
          if (isMountedRef.current) {
            setItems((prev) => prev.map((entry) => (entry.id === item.id ? { ...entry, is_read: true } : entry)));
            setUnreadCount((prev) => Math.max(0, prev - 1));
          }
        } catch {
          // Ignore transient mark-read failure before navigation.
        }
      }

      const reportId = item.metadata?.report_id;
      if (isMountedRef.current && typeof reportId === 'string' && reportId.trim()) {
        navigation.navigate('EngineerTaskDetail', { reportId });
      }
    } finally {
      openingIdRef.current = null;
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAllRef.current) {
      return;
    }
    markingAllRef.current = true;
    try {
      await markAllEngineerNotificationsAsRead();
      if (!isMountedRef.current) return;
      setItems((prev) => prev.map((entry) => ({ ...entry, is_read: true })));
      setUnreadCount(0);
    } catch {
      // Ignore transient mark-all-read error.
    } finally {
      markingAllRef.current = false;
    }
  };

  if (isLoading) {
    return (
      <View style={styles.centerState}>
        <ActivityIndicator color={engineerColors.brandAccent} size="large" />
        <Text style={styles.stateText}>Đang tải thông báo điều phối...</Text>
      </View>
    );
  }

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => String(item.id)}
      contentContainerStyle={[
        styles.listContent,
        { paddingBottom: Math.max(32, insets.bottom + 24) },
      ]}
      refreshControl={
        <RefreshControl
          refreshing={isRefreshing}
          onRefresh={() => void loadNotifications(true)}
          colors={[engineerColors.brandAccent]}
          tintColor={engineerColors.brandAccent}
        />
      }
      ListHeaderComponent={
        <View style={styles.headerCard}>
          <View style={styles.headerRow}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.headerTitle}>Thông báo điều phối</Text>
              <Text style={styles.headerSub}>
                Cập nhật phân công hoặc thu hồi điểm kiểm tra hiện trường.
              </Text>
            </View>
            {unreadCount > 0 ? (
              <Pressable onPress={() => void handleMarkAllRead()} style={styles.markAllBtn}>
                <Text style={styles.markAllText}>Đọc hết ({unreadCount})</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      }
      ListEmptyComponent={
        error ? (
          <EmptyState
            title="Chưa tải được thông báo"
            description={error}
            action={<AppButton label="Thử lại" onPress={() => void loadNotifications(false)} />}
          />
        ) : (
          <EmptyState
            icon="notifications-outline"
            title="Chưa có thông báo mới"
            description="Khi quản lý phân công hoặc điều chuyển điểm kiểm tra, thông báo sẽ hiển thị tại đây."
          />
        )
      }
      renderItem={({ item }) => (
        <Pressable
          onPress={() => void handleOpenNotification(item)}
          style={({ pressed }) => [
            styles.card,
            !item.is_read && styles.cardUnread,
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.cardTop}>
            <View style={styles.cardIcon}>
              <AppIcon
                name={item.notification_type === 'engineer_revoked' ? 'swap-horizontal-outline' : 'person-add-outline'}
                size={18}
                color={item.notification_type === 'engineer_revoked' ? '#B45309' : engineerColors.brandAccent}
                containerSize={26}
              />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <View style={styles.titleRow}>
                <Text style={styles.cardTitle} numberOfLines={2}>
                  {item.title}
                </Text>
                {!item.is_read ? <View style={styles.unreadDot} /> : null}
              </View>
              <Text style={styles.cardMessage}>{item.message}</Text>
              <Text style={styles.cardTime}>{formatDateTime(item.created_at)}</Text>
            </View>
          </View>
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#F8FAFC',
  },
  stateText: {
    color: engineerColors.textMuted,
    fontSize: 13,
    fontWeight: '700',
  },
  listContent: {
    padding: engineerSpacing.md,
    gap: 10,
    backgroundColor: '#F8FAFC',
    flexGrow: 1,
  },
  headerCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: engineerRadius.md,
    padding: engineerSpacing.md,
    borderWidth: 1,
    borderColor: engineerColors.borderLight,
    marginBottom: 4,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerTitle: {
    color: engineerColors.textNavy,
    fontSize: 15,
    fontWeight: '900',
  },
  headerSub: {
    color: engineerColors.textMuted,
    fontSize: 12,
    lineHeight: 17,
  },
  markAllBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#BFDBFE',
  },
  markAllText: {
    color: engineerColors.brandAccent,
    fontSize: 11.5,
    fontWeight: '800',
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: engineerRadius.md,
    padding: engineerSpacing.md,
    borderWidth: 1,
    borderColor: engineerColors.borderLight,
  },
  cardUnread: {
    borderColor: '#93C5FD',
    backgroundColor: '#F8FAFF',
  },
  cardTop: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-start',
  },
  cardIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    flex: 1,
    color: engineerColors.textNavy,
    fontSize: 13.5,
    fontWeight: '800',
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: engineerColors.brandAccent,
  },
  cardMessage: {
    color: '#334155',
    fontSize: 12.5,
    lineHeight: 18,
  },
  cardTime: {
    color: engineerColors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.85,
  },
});
