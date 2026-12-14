import {
  ApiClientError,
  api,
  setAuthLogoutInProgress,
} from '../../../../packages/api-client/src';
import {
  WEB_ADMIN_AUTH_CONTEXT_HEADER,
  WEB_ADMIN_AUTH_CONTEXT_VALUE,
} from './configureApiClient';
import { clearMapAdminCaches } from './mapAdminService';

type AdminAuthListener = (user: AdminUser | null) => void;
const adminAuthListeners = new Set<AdminAuthListener>();

export const subscribeAdminAuthState = (listener: AdminAuthListener): (() => void) => {
  adminAuthListeners.add(listener);
  return () => {
    adminAuthListeners.delete(listener);
  };
};

const notifyAdminAuthChanged = (user: AdminUser | null): void => {
  cachedAdminUser = user;
  adminAuthListeners.forEach((listener) => {
    try {
      listener(user);
    } catch {
      // ignore listener errors
    }
  });
};

export type AdminRole =
  | 'admin'
  | 'system_admin'
  | 'province_officer'
  | 'provincial_admin'
  | 'provincial_manager'
  | 'manager'
  | 'staff'
  | 'officer'
  | 'can_bo'
  | 'super_admin'
  | 'district_officer';

export type LoginPayload = {
  email: string;
  password: string;
};

export type AdminUser = {
  id: string;
  fullName?: string;
  name?: string;
  email?: string;
  role?: string;
  managedProvince?: string | null;
  managed_province?: string | null;
  managedDistrict?: string | null;
  managedWard?: string | null;
  managed_district?: string | null;
  managed_ward?: string | null;
};

export type LoginResponse = {
  accessToken?: string;
  refreshToken?: string;
  token?: string;
  access_token?: string;
  refresh_token?: string;
  user?: AdminUser;
};

export type AdminSession = {
  user: AdminUser;
};
export type AdminSessionBootstrapResult =
  | { status: 'authenticated'; user: AdminUser }
  | { status: 'unauthenticated' }
  | { status: 'retry_required'; message: string };

const ALLOWED_ADMIN_ROLES = new Set<string>([
  'admin',
  'system_admin',
  'province_officer',
  'provincial_admin',
  'provincial_manager',
  'manager',
  'staff',
  'officer',
  'can_bo',
  'super_admin',
  'district_officer',
]);

export const isAllowedAdminRole = (role?: string): boolean => {
  if (!role) {
    return false;
  }

  return ALLOWED_ADMIN_ROLES.has(role.trim().toLowerCase());
};

export const getLoginErrorMessage = (error: unknown): string => {
  if (error instanceof ApiClientError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng rồi thử lại.';
    }

    if (error.code === 'TIMEOUT_ERROR') {
      return 'Máy chủ phản hồi chậm. Vui lòng thử lại sau ít phút.';
    }

    if (error.status === 401) {
      return 'Tài khoản hoặc mật khẩu không đúng.';
    }

    if (error.status === 403) {
      return (
        error.message ||
        'Tài khoản này là tài khoản Ứng dụng Di động (Người dân/Kỹ sư), không được phép đăng nhập vào Web Quản lý. Vui lòng sử dụng Ứng dụng Di động.'
      );
    }

    if (error.status === 429) {
      return error.message || 'Bạn đã đăng nhập sai quá nhiều lần. Vui lòng chờ một lát rồi thử lại.';
    }

    if (error.status === 422) {
      return error.message || 'Thông tin đăng nhập không hợp lệ. Vui lòng kiểm tra lại email và mật khẩu.';
    }

    if (error.status && error.status >= 500) {
      return 'Máy chủ đang tạm gián đoạn. Vui lòng thử lại sau.';
    }

    return error.message || 'Không thể đăng nhập vào hệ thống quản trị lúc này.';
  }

  return 'Không thể đăng nhập vào hệ thống quản trị lúc này.';
};

export const loginAdmin = async (payload: LoginPayload): Promise<AdminSession> => {
  const response = await api.post<LoginResponse, LoginPayload>(
    '/auth/login',
    {
      email: payload.email.trim().toLowerCase(),
      password: payload.password,
    },
    {
      skipAuth: true,
      suppressGlobalError: true,
      withCredentials: true,
      headers: {
        [WEB_ADMIN_AUTH_CONTEXT_HEADER]: WEB_ADMIN_AUTH_CONTEXT_VALUE,
      },
    },
  );

  if (!response.user || !isAllowedAdminRole(response.user.role)) {
    try {
      await api.post(
        '/auth/logout',
        {},
        {
          skipAuth: true,
          suppressGlobalError: true,
          withCredentials: true,
          headers: {
            [WEB_ADMIN_AUTH_CONTEXT_HEADER]: WEB_ADMIN_AUTH_CONTEXT_VALUE,
          },
        },
      );
    } catch {
      // Bỏ qua lỗi thu hồi phiên tạm thời.
    }
    throw new ApiClientError({
      message:
        'Tài khoản này là tài khoản Ứng dụng Di động (Người dân/Kỹ sư), không được phép đăng nhập vào Web Quản lý. Vui lòng sử dụng Ứng dụng Di động.',
      status: 403,
      code: 'FORBIDDEN',
      details: response.user,
    });
  }

  clearMapAdminCaches();
  notifyAdminAuthChanged(response.user);
  if (typeof window !== 'undefined') {
    localStorage.setItem('rd_admin_session', 'true');
  }
  return {
    user: response.user,
  };
};

export const fetchCurrentAdminUser = async (skipRetry = false): Promise<AdminUser> => {
  const user = await api.get<AdminUser>('/auth/me', {
    suppressGlobalError: true,
    withCredentials: true,
    _retry: skipRetry,
    headers: {
      [WEB_ADMIN_AUTH_CONTEXT_HEADER]: WEB_ADMIN_AUTH_CONTEXT_VALUE,
    },
  });

  if (!isAllowedAdminRole(user.role)) {
    throw new ApiClientError({
      message:
        'Tài khoản này là tài khoản Ứng dụng Di động (Người dân/Kỹ sư), không được phép đăng nhập vào Web Quản lý. Vui lòng sử dụng Ứng dụng Di động.',
      status: 403,
      code: 'FORBIDDEN',
      details: user,
    });
  }
  notifyAdminAuthChanged(user);
  return user;
};

export const clearAdminClientState = (): void => {
  clearMapAdminCaches();
  notifyAdminAuthChanged(null);
  if (typeof window !== 'undefined') {
    localStorage.removeItem('rd_admin_session');
  }
};

export const logoutAdmin = async (): Promise<void> => {
  setAuthLogoutInProgress(true);
  clearAdminClientState();
  try {
    await api.post(
      '/auth/logout',
      {},
      {
        skipAuth: true,
        suppressGlobalError: true,
        withCredentials: true,
        headers: {
          [WEB_ADMIN_AUTH_CONTEXT_HEADER]: WEB_ADMIN_AUTH_CONTEXT_VALUE,
        },
      },
    );
  } catch {
    // Không chặn logout phía client.
  } finally {
    setAuthLogoutInProgress(false);
  }
};

export type ChangePasswordPayload = {
  currentPassword: string;
  newPassword: string;
};

export const changeAdminPassword = async (payload: ChangePasswordPayload): Promise<{ message: string }> => {
  return api.post(
    '/auth/change-password',
    {
      currentPassword: payload.currentPassword,
      newPassword: payload.newPassword,
    },
    {
      suppressGlobalError: true,
      withCredentials: true,
      headers: {
        [WEB_ADMIN_AUTH_CONTEXT_HEADER]: WEB_ADMIN_AUTH_CONTEXT_VALUE,
      },
    },
  );
};

export const bootstrapAdminSession =
  async (): Promise<AdminSessionBootstrapResult> => {
  try {
    const user = await fetchCurrentAdminUser(false);
    if (typeof window !== 'undefined') {
      localStorage.setItem('rd_admin_session', 'true');
    }
    return { status: 'authenticated', user };
  } catch (error) {
    if (error instanceof ApiClientError) {
      if (error.code === 'NETWORK_ERROR') {
        return {
          status: 'retry_required',
          message:
            'Không thể kết nối tới máy chủ để kiểm tra phiên đăng nhập. Vui lòng kiểm tra mạng rồi thử lại.',
        };
      }

      if (error.code === 'TIMEOUT_ERROR') {
        return {
          status: 'retry_required',
          message:
            'Máy chủ phản hồi chậm nên chưa thể kiểm tra phiên đăng nhập. Vui lòng thử lại sau ít phút.',
        };
      }

      if (error.code === 'SERVER_ERROR' || (error.status !== undefined && error.status >= 500)) {
        return {
          status: 'retry_required',
          message:
            'Máy chủ đang tạm bảo trì hoặc khởi động lại. Phiên đăng nhập của bạn vẫn được giữ — vui lòng bấm Thử lại sau giây lát.',
        };
      }
    }

    if (typeof window !== 'undefined') {
      localStorage.removeItem('rd_admin_session');
    }

    return { status: 'unauthenticated' };
  }
};

let cachedAdminUser: AdminUser | null = null;

export const setCachedAdminUser = (user: AdminUser | null): void => {
  cachedAdminUser = user;
};

export const getCachedAdminUser = (): AdminUser | null => cachedAdminUser;
