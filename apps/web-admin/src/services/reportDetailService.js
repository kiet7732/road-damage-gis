import { ApiClientError, api } from '../../../../packages/api-client/src';
import { clearMapAdminCaches } from './mapAdminService';

export function getReportDetailErrorMessage(error) {
  if (error instanceof ApiClientError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng rồi thử lại.';
    }

    if (error.code === 'TIMEOUT_ERROR') {
      return 'Máy chủ phản hồi chậm. Vui lòng thử lại sau ít phút.';
    }

    if (error.status === 401) {
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    }

    if (error.status === 403) {
      return error.message || 'Tài khoản không có quyền truy cập hoặc duyệt phản ánh ngoài vùng quản lý.';
    }

    if (error.status === 404) {
      return 'Không tìm thấy phản ánh tương ứng.';
    }

    if (error.status >= 500) {
      return 'Máy chủ đang tạm gián đoạn. Vui lòng thử lại sau.';
    }

    return error.message || 'Không thể tải chi tiết phản ánh.';
  }

  return 'Không thể tải chi tiết phản ánh.';
}

export async function fetchAdminReportDetail(reportId) {
  return api.get(`/admin/reports/${reportId}`, { suppressGlobalError: true });
}

export async function updateAdminReportStatus(reportId, payload) {
  return api.patch(`/admin/reports/${reportId}/status`, payload);
}

export async function updateAdminReportDamageType(reportId, payload) {
  return api.patch(`/admin/reports/${reportId}/damage-type`, payload);
}

export async function updateAdminReportPriority(reportId, payload) {
  const response = await api.patch(`/admin/reports/${encodeURIComponent(reportId)}/priority`, payload);
  clearMapAdminCaches();
  return response;
}

export async function fetchEngineerTimeline(reportId) {
  return api.get(`/admin/reports/${reportId}/engineer-timeline`, { suppressGlobalError: true });
}

export async function fetchProvinceEngineers(province) {
  const params = {
    role: 'field_engineer',
    status: 'active',
    page_size: 100,
  };
  if (province && province.trim()) {
    params.province = province.trim();
  }
  return api.get('/admin/users', { params, suppressGlobalError: true });
}

export async function assignReportEngineer(reportId, engineerId) {
  return api.patch(`/admin/reports/${reportId}/assign-engineer`, {
    engineer_id: engineerId,
  });
}

export async function reassignReportEngineer(reportId, engineerId) {
  return api.patch(`/admin/reports/${reportId}/reassign-engineer`, {
    engineer_id: engineerId,
  });
}

export async function revokeReportEngineer(reportId) {
  return api.patch(`/admin/reports/${reportId}/revoke-engineer`, {});
}

export async function reverifyAdminReportAi(reportId) {
  const response = await api.post(
    `/admin/reports/${encodeURIComponent(reportId)}/reverify-ai`,
    {},
    { timeout: 45000 },
  );
  clearMapAdminCaches();
  return response;
}
