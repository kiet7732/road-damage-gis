import 'leaflet/dist/leaflet.css';

import { Fragment, memo, useEffect, useMemo, useState } from 'react';
import { CircleMarker, MapContainer, Marker, Polyline, TileLayer, ZoomControl } from 'react-leaflet';
import { UI_COLORS } from '../constants/statusColors';
import { getEffectiveDamageType } from '../utils/reportDamage';
import {
  DEFAULT_ZOOM,
  MIN_ZOOM,
  MAX_ZOOM,
  MIN_VISIBLE_ZOOM,
  DETAIL_ZOOM,
  buildScreenClusters,
  createPointIcon,
  normalizeServerClustersForViewport,
} from '../utils/mapClusteringUtils';
import {
  MapViewportBridge,
  MapFocusBridge,
  MapResizeBridge,
  ZoomLevelIndicator,
  RoadSelectionMapBridge,
} from './gis/MapBridges';
import ClusterMarker from './gis/ClusterMarker';
import MapDetailCard from './gis/MapDetailCard';
import { ProvinceBoundaryBadge, ProvinceBoundaryLayers } from './gis/ProvinceBoundaryOverlay';
import { RoadRestrictionsLayer } from './gis/RoadRestrictionsLayer';

function WebGisMap({
  items = [],
  showDamageMarkers = true,
  serverClusters = null,
  provinceBoundary = null,
  wardBoundaries = null,
  showWardBoundaries = false,
  onToggleWardBoundaries = null,
  activeWardFilter = '',
  managedProvince = null,
  onFitProvinceBoundary,
  initialLoading = false,
  refreshing = false,
  error = '',
  center,
  zoom = DEFAULT_ZOOM,
  onViewportChange,
  onOpenDetail,
  onSelectPoint,
  onCloseDetail,
  selectedReportId = null,
  selectedReport = null,
  focusTarget = null,
  fitBoundsTarget = null,
  roadRestrictions = [],
  selectedRestrictionId = null,
  isSelectingRoad = false,
  startPoint = null,
  endPoint = null,
  routePreview = null,
  isPreviewLoading = false,
  snapHint = '',
  onRoadPointSelected = null,
  onUpdateStartPoint = null,
  onUpdateEndPoint = null,
  onConfirmRoadSelection = null,
  onRestartRoadSelection = null,
  onCancelRoadSelection = null,
  onSelectRestriction = null,
  onEditRestriction = null,
  onToggleRestrictionStatus = null,
  onDeleteRestriction = null,
  layoutTrigger = '',
}) {
  const safeItems = Array.isArray(items) ? items : [];
  const [activeZoom, setActiveZoom] = useState(zoom);
  const hasBottomOverlay = Boolean(
    (provinceBoundary && Array.isArray(provinceBoundary.features) && provinceBoundary.features.length > 0) ||
    (!showDamageMarkers && safeItems.length > 0) ||
    (showDamageMarkers && !initialLoading && !error && safeItems.length === 0)
  );

  useEffect(() => {
    setActiveZoom(zoom);
  }, [zoom]);

  const clusters = useMemo(() => {
    if (!showDamageMarkers || activeZoom < MIN_VISIBLE_ZOOM) {
      return [];
    }

    // 1. Nếu đang bật phân cụm mật độ DBSCAN từ server và có dữ liệu (tự động rã thành điểm lẻ khi zoom >= DETAIL_ZOOM):
    if (Array.isArray(serverClusters) && serverClusters.length > 0 && activeZoom < DETAIL_ZOOM) {
      return normalizeServerClustersForViewport(serverClusters, activeZoom);
    }

    // 2. Thuật toán gom cụm thông minh theo khoảng cách pixel màn hình trên toàn bộ danh sách điểm:
    if (safeItems.length > 0) {
      return buildScreenClusters(safeItems, activeZoom);
    }

    return [];
  }, [safeItems, serverClusters, activeZoom, showDamageMarkers]);

  return (
    <div className="road-admin-map-canvas" style={styles.mapCanvas}>
      <MapContainer
        center={[center.latitude, center.longitude]}
        zoom={zoom}
        minZoom={MIN_ZOOM}
        maxZoom={MAX_ZOOM}
        scrollWheelZoom
        preferCanvas
        zoomAnimation={false}
        fadeAnimation={false}
        markerZoomAnimation={false}
        zoomControl={false}
        style={styles.mapContainer}
      >
        <ZoomControl position="bottomright" />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          subdomains="abc"
          maxZoom={19}
          keepBuffer={10}
          updateWhenIdle={false}
        />

        <MapViewportBridge
          center={center}
          zoom={zoom}
          onViewportChange={onViewportChange}
          onZoomChange={setActiveZoom}
        />
        <MapResizeBridge triggerKey={layoutTrigger} />
        <MapFocusBridge focusTarget={focusTarget} fitBoundsTarget={fitBoundsTarget} />
        <ZoomLevelIndicator
          activeZoom={activeZoom}
          items={safeItems}
          totalCount={showDamageMarkers ? safeItems.length : 0}
          hidden={isSelectingRoad}
        />
        <RoadSelectionMapBridge isSelecting={isSelectingRoad && !endPoint} onMapClick={onRoadPointSelected} />

        <RoadRestrictionsLayer
          roadRestrictions={roadRestrictions}
          selectedRestrictionId={selectedRestrictionId}
          onSelectRestriction={onSelectRestriction}
          onEditRestriction={onEditRestriction}
          onToggleRestrictionStatus={onToggleRestrictionStatus}
          onDeleteRestriction={onDeleteRestriction}
          startPoint={isSelectingRoad || startPoint ? startPoint : null}
          endPoint={isSelectingRoad || endPoint ? endPoint : null}
          routePreview={routePreview}
          isPreviewLoading={isPreviewLoading}
          onUpdateStartPoint={isSelectingRoad ? onUpdateStartPoint : null}
          onUpdateEndPoint={isSelectingRoad ? onUpdateEndPoint : null}
        />

        <ProvinceBoundaryLayers
          provinceBoundary={provinceBoundary}
          wardBoundaries={wardBoundaries}
          showWardBoundaries={showWardBoundaries}
          activeWardFilter={activeWardFilter}
          disableWardInteraction={isSelectingRoad}
        />

        {clusters.map((cluster) => {
          const isCluster = cluster.type === 'cluster' && cluster.count > 1;

          if (isCluster) {
            return (
              <ClusterMarker
                key={cluster.id}
                cluster={cluster}
                onOpenDetail={onOpenDetail}
                onSelectPoint={onSelectPoint}
              />
            );
          }

          const point = cluster.items?.[0] || cluster;
          const rawLat = cluster?.latitude ?? point?.latitude;
          const rawLng = cluster?.longitude ?? point?.longitude;
          const ptLat = rawLat !== null && rawLat !== undefined && rawLat !== '' ? Number(rawLat) : NaN;
          const ptLng = rawLng !== null && rawLng !== undefined && rawLng !== '' ? Number(rawLng) : NaN;
          if (!Number.isFinite(ptLat) || !Number.isFinite(ptLng)) {
            return null;
          }
          const damageType = getEffectiveDamageType(point);
          const hasSpiderLeg =
            Boolean(cluster.isSpiderfied) &&
            Number.isFinite(cluster.originLatitude) &&
            Number.isFinite(cluster.originLongitude);

          return (
            <Fragment key={point.id}>
              {hasSpiderLeg ? (
                <Fragment>
                  <Polyline
                    positions={[
                      [cluster.originLatitude, cluster.originLongitude],
                      [ptLat, ptLng],
                    ]}
                    pathOptions={{
                      color: '#64748B',
                      weight: 1.5,
                      opacity: 0.72,
                      dashArray: '3 3',
                      interactive: false,
                    }}
                  />
                  <CircleMarker
                    center={[cluster.originLatitude, cluster.originLongitude]}
                    radius={3}
                    pathOptions={{
                      color: '#334155',
                      weight: 1,
                      fillColor: '#FFFFFF',
                      fillOpacity: 0.95,
                      interactive: false,
                    }}
                  />
                </Fragment>
              ) : null}
              <Marker
                position={[ptLat, ptLng]}
                icon={createPointIcon(point.status, damageType, point.id === selectedReportId)}
                zIndexOffset={point.id === selectedReportId ? 900 : 10}
                eventHandlers={{
                  click: (e) => {
                    onSelectPoint?.(point);
                    if (e?.target?._map) {
                      e.target._map.panTo([ptLat, ptLng], { animate: true, duration: 0.35 });
                    }
                  },
                }}
              />
            </Fragment>
          );
        })}
      </MapContainer>

      {initialLoading && safeItems.length === 0 ? (
        <div style={styles.overlayState}>
          <strong style={styles.overlayTitle}>Đang tải dữ liệu bản đồ...</strong>
        </div>
      ) : null}

      {!initialLoading && !refreshing && error ? (
        <div style={styles.overlayState}>
          <strong style={{ ...styles.overlayTitle, color: UI_COLORS.danger }}>Không tải được bản đồ</strong>
          <span style={styles.overlayDescription}>{error}</span>
        </div>
      ) : null}

      {refreshing && safeItems.length === 0 && !error ? (
        <div style={styles.refreshHint}>
          <span style={styles.refreshDot} />
          <span>Đang cập nhật</span>
        </div>
      ) : null}

      {hasBottomOverlay ? (
        <div style={styles.bottomOverlayStack}>
          <ProvinceBoundaryBadge
            provinceBoundary={provinceBoundary}
            managedProvince={managedProvince}
            showWardBoundaries={showWardBoundaries}
            onToggleWardBoundaries={onToggleWardBoundaries}
            onFitProvinceBoundary={onFitProvinceBoundary}
          />

          {!showDamageMarkers && safeItems.length > 0 ? (
            <div style={styles.overlayEmpty}>
              <div style={styles.emptyCard}>
                <strong style={styles.emptyTitle}>Đang ẩn {safeItems.length} điểm hư hỏng</strong>
                <span style={styles.emptyDescription}>Bật lại trong mục Bộ lọc → Hiển thị lớp bản đồ.</span>
              </div>
            </div>
          ) : null}

          {showDamageMarkers && !initialLoading && !error && safeItems.length === 0 ? (
            <div style={styles.overlayEmpty}>
              <div style={styles.emptyCard}>
                <strong style={styles.emptyTitle}>Không có vị trí hư hỏng phù hợp</strong>
                <span style={styles.emptyDescription}>Mở rộng vùng xem hoặc đổi bộ lọc.</span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {isSelectingRoad ? (
        <div style={styles.selectionBanner}>
          <div style={styles.selectionBannerCopy}>
            <span style={styles.selectionDot} />
            <strong style={styles.selectionTitle}>
              {snapHint ||
                (!startPoint
                  ? 'Bước 1: Nhấp trên bản đồ để chọn Điểm bắt đầu (A) — tự khít tim đường'
                  : !endPoint
                  ? 'Bước 2: Nhấp trên bản đồ để chọn Điểm kết thúc (B) — tự khít & tô viền tuyến'
                  : 'Đã tô viền lộ trình hạn chế — Kéo điểm A/B để tinh chỉnh')}
            </strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {endPoint && onConfirmRoadSelection ? (
              <button
                type="button"
                onClick={onConfirmRoadSelection}
                disabled={isPreviewLoading}
                style={{
                  border: 'none',
                  borderRadius: 8,
                  padding: '6px 12px',
                  backgroundColor: '#16A34A',
                  color: '#FFFFFF',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                {isPreviewLoading ? 'Đang định tuyến...' : 'Lưu đoạn đường này'}
              </button>
            ) : null}
            {endPoint && onRestartRoadSelection ? (
              <button
                type="button"
                onClick={onRestartRoadSelection}
                style={{
                  border: '1px solid #CBD5E1',
                  borderRadius: 8,
                  padding: '6px 10px',
                  backgroundColor: '#FFFFFF',
                  color: '#334155',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                Chọn lại
              </button>
            ) : null}
            {onCancelRoadSelection ? (
              <button
                type="button"
                onClick={onCancelRoadSelection}
                style={styles.cancelSelectionBtn}
              >
                Hủy thao tác
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <MapDetailCard
        selectedReport={selectedReport}
        onCloseDetail={onCloseDetail}
        onOpenDetail={onOpenDetail}
        hasBottomOverlay={hasBottomOverlay}
        hasTopBanner={isSelectingRoad}
      />
    </div>
  );
}

export default memo(WebGisMap);

const styles = {
  bottomOverlayStack: {
    position: 'absolute',
    bottom: 18,
    left: 16,
    right: 68,
    zIndex: 660,
    display: 'flex',
    flexWrap: 'wrap-reverse',
    alignItems: 'flex-end',
    justifyContent: 'flex-start',
    gap: 10,
    pointerEvents: 'none',
  },
  mapCanvas: {
    position: 'relative',
    display: 'flex',
    flex: 1,
    width: '100%',
    height: '100%',
    minHeight: 0,
    overflow: 'hidden',
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 18,
    background: '#E5E7EB',
  },
  mapContainer: {
    width: '100%',
    height: '100%',
    minHeight: 0,
    background: '#E5E7EB',
  },
  overlayState: {
    position: 'absolute',
    inset: 20,
    zIndex: 700,
    display: 'grid',
    placeItems: 'center',
    alignContent: 'center',
    gap: 8,
    borderRadius: 18,
    background: 'rgba(255,255,255,0.90)',
    textAlign: 'center',
    padding: 20,
  },
  overlayTitle: {
    color: UI_COLORS.text,
    fontSize: 18,
    fontWeight: 900,
  },
  overlayDescription: {
    color: UI_COLORS.textMuted,
    fontSize: 14,
  },
  overlayEmpty: {
    maxWidth: '100%',
    pointerEvents: 'none',
  },
  emptyCard: {
    minWidth: 260,
    maxWidth: 320,
    display: 'grid',
    gap: 2,
    padding: '10px 13px',
    borderRadius: 999,
    background: 'rgba(255,255,255,0.94)',
    border: `1px solid ${UI_COLORS.border}`,
    boxShadow: '0 8px 20px rgba(15, 23, 42, 0.12)',
    textAlign: 'center',
  },
  emptyTitle: {
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 900,
    lineHeight: 1.35,
  },
  emptyDescription: {
    color: UI_COLORS.textMuted,
    fontSize: 11,
    lineHeight: 1.35,
  },
  refreshHint: {
    position: 'absolute',
    top: 14,
    left: 14,
    zIndex: 680,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    padding: '7px 11px',
    borderRadius: 999,
    background: 'rgba(255,255,255,0.92)',
    border: `1px solid ${UI_COLORS.border}`,
    color: UI_COLORS.textMuted,
    fontSize: 11,
    fontWeight: 800,
    boxShadow: '0 8px 20px rgba(15, 23, 42, 0.10)',
    pointerEvents: 'none',
  },
  refreshDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    background: UI_COLORS.primary,
    display: 'inline-block',
  },
  selectionBanner: {
    position: 'absolute',
    top: 14,
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 900,
    display: 'flex',
    alignItems: 'center',
    gap: 16,
    padding: '10px 18px',
    borderRadius: 30,
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
    backdropFilter: 'blur(8px)',
    border: '1.5px solid #DC2626',
    boxShadow: '0 12px 30px rgba(220, 38, 38, 0.35)',
    color: '#FFFFFF',
    animation: 'bounceIn 0.3s ease',
  },
  selectionBannerCopy: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  selectionDot: {
    width: 10,
    height: 10,
    borderRadius: '50%',
    backgroundColor: '#EF4444',
    boxShadow: '0 0 10px #EF4444',
    animation: 'pulse 1.2s infinite',
  },
  selectionTitle: {
    fontSize: 13.5,
    fontWeight: 700,
    letterSpacing: '0.2px',
  },
  cancelSelectionBtn: {
    padding: '5px 12px',
    borderRadius: 20,
    border: '1px solid rgba(255, 255, 255, 0.3)',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer',
    transition: 'all 0.15s ease',
  },
};
