import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FiRotateCcw, FiCompass, FiSearch, FiX, FiLoader } from 'react-icons/fi';
import { fetchAdministrativeHierarchy } from '../../services/mapAdminService';
import { UI_COLORS } from '../../constants/statusColors';
import { PROVINCE_OPTIONS } from '../../constants/userConstants';
import { useAuth } from '../../hooks/useAuth';
import { normalizeProvinceName } from '../../utils/formatters';

export type AdministrativeFilterValues = {
  province?: string;
  district?: string;
  ward?: string;
  roadName?: string;
};

type DistrictItem = {
  name: string;
  wards: string[];
  roads: string[];
  total_reports: number;
};

type ProvinceItem = {
  name: string;
  districts: DistrictItem[];
};

type Props = {
  values?: AdministrativeFilterValues;
  filters?: AdministrativeFilterValues;
  onChange: (nextValues: AdministrativeFilterValues) => void;
  onDistrictSelect?: (districtName: string) => void;
  isCompact?: boolean;
  className?: string;
  fixedProvince?: string | null;
  fixedDistrict?: string | null;
  totalResults?: number;
  isLoadingResults?: boolean;
  onReset?: () => void;
  compactToolbar?: boolean;
  hideResetButton?: boolean;
};

export default function AdministrativeFilterBar({
  values,
  filters,
  onChange,
  onDistrictSelect,
  isCompact = false,
  className = '',
  fixedProvince,
  fixedDistrict,
  totalResults,
  isLoadingResults = false,
  onReset,
  compactToolbar = false,
  hideResetButton = false,
}: Props) {
  const {
    managedProvince: authManagedProvince,
    managedDistrict: authManagedDistrict,
  } = useAuth();
  const lockedProvince =
    fixedProvince !== undefined ? fixedProvince : authManagedProvince;
  const lockedDistrict =
    fixedDistrict !== undefined ? fixedDistrict : authManagedDistrict;

  const activeValues = useMemo<AdministrativeFilterValues>(() => {
    const raw = values || filters || {};
    return {
      ...raw,
      ...(lockedProvince ? { province: lockedProvince } : {}),
      ...(lockedDistrict ? { district: lockedDistrict } : {}),
    };
  }, [values, filters, lockedProvince, lockedDistrict]);

  const [provinces, setProvinces] = useState<ProvinceItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Debounced road search
  const [localRoadName, setLocalRoadName] = useState(activeValues.roadName || '');
  const isInternalRoadChangeRef = useRef(false);

  // Sync external changes to localRoadName
  useEffect(() => {
    if (!isInternalRoadChangeRef.current) {
      setLocalRoadName(activeValues.roadName || '');
    }
    isInternalRoadChangeRef.current = false;
  }, [activeValues.roadName]);

  // Debounce user input
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = localRoadName.trim();
      const currentTrimmed = (activeValues.roadName || '').trim();
      if (trimmed !== currentTrimmed) {
        isInternalRoadChangeRef.current = true;
        onChange({
          ...activeValues,
          roadName: trimmed,
        });
      }
    }, 320);

    return () => clearTimeout(timer);
  }, [localRoadName, activeValues, onChange]);

  useEffect(() => {
    let isMounted = true;

    async function loadHierarchy() {
      try {
        setLoading(true);
        const scopeKey = `${lockedProvince || ''}:${lockedDistrict || ''}`;
        const res = await fetchAdministrativeHierarchy(scopeKey);
        if (isMounted && Array.isArray(res?.provinces)) {
          setProvinces(res.provinces);
        }
      } catch (err) {
        console.warn('Failed to load administrative hierarchy:', err);
      } finally {
        if (isMounted) {
          setLoading(false);
        }
      }
    }

    void loadHierarchy();

    return () => {
      isMounted = false;
    };
  }, [lockedProvince, lockedDistrict]);

  // Sync locked province/district to parent state if not already set
  useEffect(() => {
    const raw = values || filters || {};
    const needProvinceSync = Boolean(lockedProvince && raw.province !== lockedProvince);
    const needDistrictSync = Boolean(lockedDistrict && raw.district !== lockedDistrict);
    if (needProvinceSync || needDistrictSync) {
      onChange({
        ...raw,
        ...(lockedProvince ? { province: lockedProvince } : {}),
        ...(lockedDistrict ? { district: lockedDistrict } : {}),
      });
    }
  }, [lockedProvince, lockedDistrict, values, filters, onChange]);

  // Full 34-province options merged with live report counts from hierarchy API
  const provinceSelectOptions = useMemo(() => {
    const countMap = new Map<string, number>();
    const extraProvinces: string[] = [];

    provinces.forEach((p) => {
      const canonical = normalizeProvinceName(p.name) || p.name;
      const total = (p.districts || []).reduce(
        (sum, d) => sum + (Number(d.total_reports) || 0),
        0,
      );
      countMap.set(canonical, (countMap.get(canonical) || 0) + total);
      if (!PROVINCE_OPTIONS.includes(canonical) && !extraProvinces.includes(canonical)) {
        extraProvinces.push(canonical);
      }
    });

    const allNames = [...PROVINCE_OPTIONS, ...extraProvinces];
    return allNames.map((name) => ({
      name,
      totalReports: countMap.get(name) || 0,
    }));
  }, [provinces]);

  // Selected province data
  const currentProvince = useMemo(() => {
    if (!activeValues.province) {
      return null;
    }
    const targetNorm = normalizeProvinceName(activeValues.province) || activeValues.province;
    return (
      provinces.find(
        (p) =>
          p.name === activeValues.province ||
          normalizeProvinceName(p.name) === targetNorm,
      ) || null
    );
  }, [provinces, activeValues.province]);

  // Available districts: all districts across all provinces only when NO province is selected
  const districtList = useMemo(() => {
    if (activeValues.province) {
      return currentProvince?.districts || [];
    }
    return provinces.flatMap((p) => p.districts || []);
  }, [activeValues.province, currentProvince, provinces]);

  // Selected district data
  const currentDistrict = useMemo(() => {
    const targetDistrict = lockedDistrict || activeValues.district;
    if (!targetDistrict) return null;
    return districtList.find((d) => d.name === targetDistrict) || null;
  }, [districtList, lockedDistrict, activeValues.district]);

  // Available wards under the chosen district
  const wardList = useMemo(() => {
    return currentDistrict?.wards || [];
  }, [currentDistrict]);

  // Available roads: scoped to selected district or selected province when active
  const availableRoads = useMemo(() => {
    if (currentDistrict?.roads?.length) {
      return currentDistrict.roads;
    }
    const roadSet = new Set<string>();
    const sourceProvinces = activeValues.province
      ? (currentProvince ? [currentProvince] : [])
      : provinces;
    sourceProvinces.forEach((p) => {
      p.districts?.forEach((d) => {
        d.roads?.forEach((r) => roadSet.add(r));
      });
    });
    return Array.from(roadSet);
  }, [activeValues.province, currentDistrict, currentProvince, provinces]);

  // Handlers for cascading selects
  const handleProvinceChange = (provinceName: string) => {
    if (lockedProvince) {
      return;
    }
    setLocalRoadName('');
    onChange({
      province: provinceName,
      district: lockedDistrict || '',
      ward: '',
      roadName: '',
    });
  };

  const handleDistrictChange = (districtName: string) => {
    if (lockedDistrict) {
      return;
    }

    setLocalRoadName('');
    const owningProvince = provinces.find((p) =>
      p.districts?.some((d) => d.name === districtName),
    );
    onChange({
      province: activeValues.province || (owningProvince?.name ?? ''),
      district: districtName,
      ward: '',
      roadName: '',
    });

    if (districtName && onDistrictSelect) {
      onDistrictSelect(districtName);
    }
  };

  const handleWardChange = (wardName: string) => {
    setLocalRoadName('');
    onChange({
      ...activeValues,
      ward: wardName,
      roadName: '',
    });
  };

  const handleRoadKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const trimmed = localRoadName.trim();
      isInternalRoadChangeRef.current = true;
      onChange({
        ...activeValues,
        roadName: trimmed,
      });
    }
  };

  const handleClearRoad = () => {
    setLocalRoadName('');
    isInternalRoadChangeRef.current = true;
    onChange({
      ...activeValues,
      roadName: '',
    });
  };

  const handleReset = () => {
    setLocalRoadName('');
    isInternalRoadChangeRef.current = true;
    onChange({
      province: lockedProvince || '',
      district: lockedDistrict || '',
      ward: '',
      roadName: '',
    });
    onReset?.();
  };

  const hasFilterActive = Boolean(
    (!lockedProvince && activeValues.province) ||
    activeValues.ward ||
    activeValues.roadName ||
    localRoadName.trim() ||
    (!lockedDistrict && activeValues.district)
  );

  const selectWrapperStyle = isCompact
    ? { ...styles.selectWrapper, minWidth: 118, maxWidth: 'none', flex: '1 1 calc(50% - 4px)' }
    : compactToolbar
      ? { ...styles.selectWrapper, minWidth: 84, maxWidth: 180, flex: '1 1 0%' }
      : styles.selectWrapper;
  const searchWrapperStyle = isCompact
    ? { ...styles.searchWrapper, minWidth: 135, maxWidth: 'none', flex: '1 1 100%' }
    : compactToolbar
      ? { ...styles.searchWrapper, minWidth: 96, maxWidth: 195, flex: '1.15 1 0%' }
      : styles.searchWrapper;
  const containerStyle = {
    ...styles.container,
    ...(compactToolbar ? styles.toolbarModeContainer : null),
    ...(isCompact ? styles.compactContainer : null),
  };
  const controlsGridStyle = compactToolbar && !isCompact
    ? { ...styles.controlsGrid, flexWrap: 'nowrap' as const, width: '100%' }
    : styles.controlsGrid;

  return (
    <div
      className={`admin-hierarchy-filter-bar ${className}`}
      style={containerStyle}
    >
      <div style={controlsGridStyle}>
        <div style={styles.titleWrap} title="Lọc theo vùng và địa giới hành chính">
          <FiCompass size={15} color={UI_COLORS.primary} style={{ flexShrink: 0 }} />
          {!isCompact && !compactToolbar ? (
            <span className="road-admin-filter-bar-title" style={styles.title}>Vùng / Địa giới:</span>
          ) : null}
        </div>

        {/* 1. Vùng / Tỉnh / Thành phố (34 Tỉnh/TP sau sáp nhập NQ 202/2025) */}
        {lockedProvince ? (
          <div style={selectWrapperStyle}>
            <select
              value={lockedProvince}
              disabled
              style={{
                ...styles.select,
                ...styles.selectLocked,
              }}
              title={`Vùng quản lý cố định: ${lockedProvince}`}
            >
              <option value={lockedProvince}>
                {lockedProvince} (Vùng QL)
              </option>
            </select>
          </div>
        ) : (
          <div style={selectWrapperStyle}>
            <select
              value={activeValues.province || ''}
              onChange={(e) => handleProvinceChange(e.target.value)}
              style={{
                ...styles.select,
                ...(activeValues.province ? styles.selectActive : null),
              }}
              title="Lọc theo vùng Tỉnh / Thành phố (34 vùng sau sáp nhập NQ 202/2025)"
              aria-label="Lọc theo vùng Tỉnh / Thành phố"
            >
              <option value="">Tất cả vùng (34 Tỉnh/TP)</option>
              {provinceSelectOptions.map((p) => (
                <option key={p.name} value={p.name}>
                  {p.totalReports > 0 ? `${p.name} (${p.totalReports})` : p.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 2. Quận / Huyện (Cascading Dropdown 1) */}
        <div style={selectWrapperStyle}>
          <select
            value={lockedDistrict || activeValues.district || ''}
            onChange={(e) => handleDistrictChange(e.target.value)}
            style={{
              ...styles.select,
              ...(activeValues.district ? styles.selectActive : null),
              ...(lockedDistrict ? styles.selectLocked : null),
            }}
            disabled={loading || Boolean(lockedDistrict)}
            title={lockedDistrict ? `Địa bàn cố định: ${lockedDistrict}` : 'Chọn Quận / Huyện'}
          >
            {lockedDistrict ? (
              <option value={lockedDistrict}>
                {lockedDistrict} (Địa bàn)
              </option>
            ) : (
              <>
                <option value="">Tất cả Quận / Huyện</option>
                {districtList.map((d) => (
                  <option key={d.name} value={d.name}>
                    {d.name} {d.total_reports ? `(${d.total_reports})` : ''}
                  </option>
                ))}
              </>
            )}
          </select>
        </div>

        {/* 3. Phường / Xã (Cascading Dropdown 2 - Reset khi đổi Quận) */}
        <div style={selectWrapperStyle}>
          <select
            value={activeValues.ward || ''}
            onChange={(e) => handleWardChange(e.target.value)}
            style={{
              ...styles.select,
              ...(activeValues.ward ? styles.selectActive : null),
            }}
            disabled={loading || !(lockedDistrict || activeValues.district)}
            title={lockedDistrict || activeValues.district ? 'Chọn Phường / Xã' : 'Vui lòng chọn Quận/Huyện trước'}
          >
            <option value="">
              {lockedDistrict || activeValues.district ? 'Tất cả Phường / Xã' : 'Chọn Quận trước'}
            </option>
            {wardList.map((w) => (
              <option key={w} value={w}>
                {/^phường/i.test(w) ? w : `Phường ${w}`}
              </option>
            ))}
          </select>
        </div>

        {/* 4. Tuyến đường (Search Input with Autocomplete Datalist & Clear Button) */}
        <div style={searchWrapperStyle}>
          <FiSearch size={14} style={styles.searchIcon} />
          <input
            type="text"
            list="admin-road-datalist"
            placeholder="Tìm tên đường..."
            value={localRoadName}
            onChange={(e) => setLocalRoadName(e.target.value)}
            onKeyDown={handleRoadKeyDown}
            style={{
              ...styles.input,
              ...(localRoadName.trim() ? styles.inputActive : null),
            }}
            disabled={loading}
            title="Nhập hoặc chọn tên đường (Nhấn Enter hoặc đợi 0.3s để tìm)"
            autoComplete="off"
          />
          {localRoadName ? (
            <button
              type="button"
              onClick={handleClearRoad}
              style={styles.clearSearchBtn}
              title="Xóa tên đường"
              aria-label="Xóa tên đường"
            >
              <FiX size={13} />
            </button>
          ) : null}
          <datalist id="admin-road-datalist">
            {availableRoads.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </div>

        {/* 5. Result Feedback Badge */}
        {hasFilterActive && (
          <div style={styles.resultBadgeWrap}>
            {isLoadingResults ? (
              <span style={styles.loadingBadge}>
                <FiLoader className="spin-animation" size={12} />
                <span>Đang tìm...</span>
              </span>
            ) : totalResults !== undefined ? (
              totalResults > 0 ? (
                <span style={styles.successBadge} title={`Tìm thấy ${totalResults} phản ánh hư hỏng phù hợp`}>
                  <span style={styles.dotSuccess} />
                  <span>{totalResults} vị trí</span>
                </span>
              ) : (
                <span style={styles.emptyBadge} title="Không có phản ánh nào tại địa giới này">
                  <span style={styles.dotEmpty} />
                  <span>0 kết quả</span>
                </span>
              )
            ) : null}
          </div>
        )}

        {/* 6. Reset Action */}
        {hasFilterActive && !hideResetButton ? (
          <button
            type="button"
            onClick={handleReset}
            style={styles.resetBtn}
            aria-label="Đặt lại bộ lọc"
            title="Xóa toàn bộ bộ lọc địa giới và trở về góc nhìn mặc định"
          >
            <FiRotateCcw size={13} />
            <span>Hủy lọc</span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    padding: '5px 8px',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: UI_COLORS.border,
    boxShadow: '0 2px 10px rgba(15, 23, 42, 0.08)',
    minWidth: 0,
    maxWidth: '100%',
    boxSizing: 'border-box',
  },
  compactContainer: {
    padding: '4px 6px',
    gap: 5,
  },
  toolbarModeContainer: {
    width: '100%',
    padding: '4px 6px',
    gap: 5,
  },
  titleWrap: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    marginRight: 2,
    flexShrink: 0,
    userSelect: 'none',
  },
  title: {
    fontSize: 11,
    fontWeight: 800,
    color: UI_COLORS.textNavy,
    textTransform: 'uppercase',
    letterSpacing: '0.3px',
    whiteSpace: 'nowrap',
  },
  controlsGrid: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flex: '0 1 auto',
    minWidth: 0,
    maxWidth: '100%',
  },
  selectWrapper: {
    position: 'relative',
    minWidth: 128,
    maxWidth: 215,
    flex: '1 1 140px',
  },
  select: {
    width: '100%',
    minWidth: 0,
    minHeight: 34,
    height: 'auto',
    lineHeight: '16px',
    padding: '8px 20px 8px 8px',
    boxSizing: 'border-box',
    fontSize: 12,
    fontWeight: 600,
    color: UI_COLORS.text,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: UI_COLORS.border,
    borderRadius: 8,
    outline: 'none',
    cursor: 'pointer',
    transition: 'border-color 0.15s ease, background-color 0.15s ease',
    textOverflow: 'ellipsis',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
  },
  selectActive: {
    borderColor: UI_COLORS.primary,
    backgroundColor: '#F0F7FF',
    color: UI_COLORS.primary,
  },
  selectLocked: {
    backgroundColor: '#F1F5F9',
    borderColor: '#94A3B8',
    color: '#334155',
    cursor: 'not-allowed',
  },
  searchWrapper: {
    position: 'relative',
    minWidth: 140,
    maxWidth: 220,
    flex: '1 1 155px',
    display: 'flex',
    alignItems: 'center',
  },
  searchIcon: {
    position: 'absolute',
    left: 8,
    color: '#94A3B8',
    pointerEvents: 'none',
  },
  input: {
    width: '100%',
    minWidth: 0,
    height: 34,
    paddingLeft: 26,
    paddingRight: 24,
    fontSize: 12,
    fontWeight: 500,
    color: UI_COLORS.text,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: UI_COLORS.border,
    borderRadius: 8,
    outline: 'none',
    boxSizing: 'border-box',
    transition: 'border-color 0.15s ease, background-color 0.15s ease',
    textOverflow: 'ellipsis',
  },
  inputActive: {
    borderColor: UI_COLORS.primary,
    backgroundColor: '#F0F7FF',
    color: UI_COLORS.primary,
  },
  clearSearchBtn: {
    position: 'absolute',
    right: 5,
    top: '50%',
    transform: 'translateY(-50%)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 18,
    height: 18,
    borderRadius: 9,
    border: 'none',
    backgroundColor: '#E2E8F0',
    color: '#475569',
    cursor: 'pointer',
    padding: 0,
    transition: 'background-color 0.15s ease',
  },
  resultBadgeWrap: {
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0,
  },
  loadingBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 26,
    padding: '0 6px',
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
    color: '#64748B',
    fontSize: 11,
    fontWeight: 600,
    whiteSpace: 'nowrap',
  },
  successBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 26,
    padding: '0 7px',
    borderRadius: 6,
    backgroundColor: '#ECFDF5',
    border: '1px solid #A7F3D0',
    color: '#047857',
    fontSize: 11,
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
  dotSuccess: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  emptyBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 26,
    padding: '0 7px',
    borderRadius: 6,
    backgroundColor: '#FFFBEB',
    border: '1px solid #FDE68A',
    color: '#B45309',
    fontSize: 11,
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
  dotEmpty: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#F59E0B',
  },
  resetBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    height: 34,
    padding: '0 8px',
    fontSize: 12,
    fontWeight: 700,
    color: '#DC2626',
    backgroundColor: '#FEF2F2',
    border: '1px solid #FECACA',
    borderRadius: 8,
    cursor: 'pointer',
    flexShrink: 0,
    whiteSpace: 'nowrap',
    transition: 'background-color 0.15s ease',
  },
};
