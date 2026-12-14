import { useCallback, useRef, useState } from 'react';
import { previewRoadRestrictionRoute, snapRoadPoint } from '../services/mapAdminService';
import { formatDistanceMeters } from '../components/gis/RoadRestrictionsLayer';

export default function useRoadRestrictionPicker() {
  const [pickingStage, setPickingStage] = useState('idle'); // 'idle' | 'start' | 'end' | 'ready'
  const [startPoint, setStartPoint] = useState(null);
  const [endPoint, setEndPoint] = useState(null);
  const [routePreview, setRoutePreview] = useState(null);
  const [isSnapping, setIsSnapping] = useState(false);
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [snapHint, setSnapHint] = useState('');
  const [editingRestriction, setEditingRestriction] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const requestSeqRef = useRef(0);

  const resetPicker = useCallback(() => {
    requestSeqRef.current += 1;
    setPickingStage('idle');
    setStartPoint(null);
    setEndPoint(null);
    setRoutePreview(null);
    setIsSnapping(false);
    setIsPreviewLoading(false);
    setSnapHint('');
    setEditingRestriction(null);
    setIsModalOpen(false);
  }, []);

  const startNewSelection = useCallback(() => {
    requestSeqRef.current += 1;
    setEditingRestriction(null);
    setIsModalOpen(false);
    setStartPoint(null);
    setEndPoint(null);
    setRoutePreview(null);
    setPickingStage('start');
    setSnapHint('Nhấp vào bản đồ để chọn Điểm đầu (A) — hệ thống sẽ tự khít vào tim đường.');
  }, []);

  const startEditing = useCallback((restriction) => {
    if (!restriction) return;
    requestSeqRef.current += 1;
    setPickingStage('idle');
    setEditingRestriction(restriction);
    setStartPoint({
      latitude: Number(restriction.start_latitude),
      longitude: Number(restriction.start_longitude),
    });
    setEndPoint({
      latitude: Number(restriction.end_latitude),
      longitude: Number(restriction.end_longitude),
    });
    setRoutePreview(
      Array.isArray(restriction.coordinates) && restriction.coordinates.length >= 2
        ? {
            start_latitude: Number(restriction.start_latitude),
            start_longitude: Number(restriction.start_longitude),
            end_latitude: Number(restriction.end_latitude),
            end_longitude: Number(restriction.end_longitude),
            coordinates: restriction.coordinates,
            distance_meters: restriction.route_distance_meters || 0,
            road_name: restriction.road_name,
            province: restriction.province,
            district: restriction.district,
            ward: restriction.ward,
            snapped: true,
          }
        : null
    );
    setSnapHint('');
    setIsModalOpen(true);
  }, []);

  const startRerouteEditing = useCallback((restriction) => {
    if (!restriction) return;
    requestSeqRef.current += 1;
    setEditingRestriction(restriction);
    setIsModalOpen(false);
    setStartPoint({
      latitude: Number(restriction.start_latitude),
      longitude: Number(restriction.start_longitude),
    });
    setEndPoint({
      latitude: Number(restriction.end_latitude),
      longitude: Number(restriction.end_longitude),
    });
    setRoutePreview({
      start_latitude: Number(restriction.start_latitude),
      start_longitude: Number(restriction.start_longitude),
      end_latitude: Number(restriction.end_latitude),
      end_longitude: Number(restriction.end_longitude),
      coordinates:
        Array.isArray(restriction.coordinates) && restriction.coordinates.length >= 2
          ? restriction.coordinates
          : [
              [Number(restriction.start_longitude), Number(restriction.start_latitude)],
              [Number(restriction.end_longitude), Number(restriction.end_latitude)],
            ],
      distance_meters: restriction.route_distance_meters || 0,
      road_name: restriction.road_name,
      province: restriction.province,
      district: restriction.district,
      ward: restriction.ward,
      snapped: true,
    });
    setPickingStage('ready');
    setSnapHint(
      `Đang chỉnh sửa lộ trình "${restriction.road_name}": Kéo điểm A hoặc B trên bản đồ để tự khít lại đoạn đường, rồi bấm "Lưu đoạn đường".`
    );
  }, []);

  const runPreviewRoute = useCallback(async (sPt, ePt) => {
    if (!sPt || !ePt) return null;
    const seq = ++requestSeqRef.current;
    setIsPreviewLoading(true);
    setSnapHint('Đang tìm tuyến đường bộ phù hợp nhất giữa điểm A và điểm B...');
    try {
      const preview = await previewRoadRestrictionRoute({
        startLatitude: sPt.latitude,
        startLongitude: sPt.longitude,
        endLatitude: ePt.latitude,
        endLongitude: ePt.longitude,
      });
      if (seq !== requestSeqRef.current) return null;
      setStartPoint({
        latitude: preview.start_latitude,
        longitude: preview.start_longitude,
      });
      setEndPoint({
        latitude: preview.end_latitude,
        longitude: preview.end_longitude,
      });
      setRoutePreview(preview);
      setSnapHint(
        `${
          preview.snapped
            ? 'Đã tự khít & tô viền đoạn đường'
            : 'Đã nối đoạn tuyến trực tiếp (OSRM ngoại tuyến)'
        }: ${preview.road_name || 'Đoạn đường'} (${formatDistanceMeters(preview.distance_meters)}). Kéo điểm A/B để chỉnh hoặc nhấn "Lưu đoạn đường".`
      );
      return preview;
    } catch {
      if (seq !== requestSeqRef.current) return null;
      const straightCoords = [
        [Number(sPt.longitude), Number(sPt.latitude)],
        [Number(ePt.longitude), Number(ePt.latitude)],
      ];
      const toRad = (deg) => (deg * Math.PI) / 180;
      const dLat = toRad(Number(ePt.latitude) - Number(sPt.latitude));
      const dLng = toRad(Number(ePt.longitude) - Number(sPt.longitude));
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(Number(sPt.latitude))) *
          Math.cos(toRad(Number(ePt.latitude))) *
          Math.sin(dLng / 2) ** 2;
      const straightMeters = Math.round(
        6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)))
      );
      setRoutePreview((prev) => ({
        ...(prev || {}),
        start_latitude: Number(sPt.latitude),
        start_longitude: Number(sPt.longitude),
        end_latitude: Number(ePt.latitude),
        end_longitude: Number(ePt.longitude),
        coordinates: straightCoords,
        distance_meters: straightMeters,
        snapped: false,
        snap_source: 'straight_fallback',
      }));
      setSnapHint('Không thể kết nối dịch vụ định tuyến, tạm dùng đường nối trực tiếp A → B.');
      return null;
    } finally {
      if (seq === requestSeqRef.current) {
        setIsPreviewLoading(false);
      }
    }
  }, []);

  const handleMapClickPoint = useCallback(
    async ({ latitude, longitude }) => {
      if (pickingStage !== 'start' && pickingStage !== 'end') return;

      if (pickingStage === 'start') {
        const seq = ++requestSeqRef.current;
        const rawStart = { latitude, longitude };
        setStartPoint(rawStart);
        setEndPoint(null);
        setRoutePreview(null);
        setPickingStage('end');
        setIsSnapping(true);
        setSnapHint('Đang tự khít Điểm đầu (A) vào đoạn đường gần nhất...');

        try {
          const snapped = await snapRoadPoint({ latitude, longitude });
          if (seq !== requestSeqRef.current) return;
          const exactStart = {
            latitude: snapped.snapped_latitude,
            longitude: snapped.snapped_longitude,
          };
          setStartPoint(exactStart);
          setSnapHint(
            snapped.snapped
              ? `Điểm A đã khít vào ${snapped.road_name || 'tim đường'}. Nhấp bản đồ để chọn Điểm cuối (B).`
              : 'Đã đặt Điểm đầu (A). Nhấp bản đồ để chọn Điểm cuối (B).'
          );
        } catch {
          if (seq !== requestSeqRef.current) return;
          setSnapHint('Đã đặt Điểm đầu (A). Nhấp bản đồ để chọn Điểm cuối (B).');
        } finally {
          if (seq === requestSeqRef.current) {
            setIsSnapping(false);
          }
        }
        return;
      }

      if (pickingStage === 'end') {
        const rawEnd = { latitude, longitude };
        setEndPoint(rawEnd);
        setPickingStage('ready');
        if (startPoint) {
          await runPreviewRoute(startPoint, rawEnd);
        }
      }
    },
    [pickingStage, startPoint, runPreviewRoute]
  );

  const updateStartPoint = useCallback(
    async ({ lat, lng, latitude, longitude }) => {
      const nextStart = {
        latitude: Number(lat ?? latitude),
        longitude: Number(lng ?? longitude),
      };
      setStartPoint(nextStart);
      if (endPoint) {
        await runPreviewRoute(nextStart, endPoint);
      }
    },
    [endPoint, runPreviewRoute]
  );

  const updateEndPoint = useCallback(
    async ({ lat, lng, latitude, longitude }) => {
      const nextEnd = {
        latitude: Number(lat ?? latitude),
        longitude: Number(lng ?? longitude),
      };
      setEndPoint(nextEnd);
      if (startPoint) {
        await runPreviewRoute(startPoint, nextEnd);
      }
    },
    [startPoint, runPreviewRoute]
  );

  const openModalForSelection = useCallback(() => {
    setIsModalOpen(true);
  }, []);

  const closeModal = useCallback(() => {
    setIsModalOpen(false);
  }, []);

  return {
    pickingStage,
    isPickingActive: pickingStage === 'start' || pickingStage === 'end' || pickingStage === 'ready',
    startPoint,
    endPoint,
    routePreview,
    isSnapping,
    isPreviewLoading,
    snapHint,
    editingRestriction,
    isModalOpen,
    resetPicker,
    startNewSelection,
    startEditing,
    startRerouteEditing,
    handleMapClickPoint,
    updateStartPoint,
    updateEndPoint,
    openModalForSelection,
    closeModal,
  };
}
