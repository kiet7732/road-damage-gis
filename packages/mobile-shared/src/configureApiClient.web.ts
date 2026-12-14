import {
  type AuthTokenStorage,
  api,
  apiClient,
  createWebTokenStorage,
  setAuthFailureHandler,
  setAuthTokenStorage,
  setRefreshTokenHandler,
} from '../../api-client/src';

export const mobileSecureTokenStorage: AuthTokenStorage = createWebTokenStorage();

const clearStoredTokens = async (): Promise<void> => {
  await mobileSecureTokenStorage.clearTokens();
};

export const MOBILE_APP_AUTH_CONTEXT_HEADER = 'X-Auth-Context';
export const MOBILE_APP_AUTH_CONTEXT_VALUE = 'mobile-app';

type SessionResetHandler = () => void | Promise<void>;
let sessionResetHandler: SessionResetHandler | null = null;

export const setSessionResetHandler = (handler: SessionResetHandler | null): void => {
  sessionResetHandler = handler;
};

setAuthTokenStorage(mobileSecureTokenStorage);
apiClient.defaults.withCredentials = false;
apiClient.defaults.headers.common[MOBILE_APP_AUTH_CONTEXT_HEADER] =
  MOBILE_APP_AUTH_CONTEXT_VALUE;

export const defaultRefreshTokenHandler = async (): Promise<string | null> => {
  const refreshToken = await mobileSecureTokenStorage.getRefreshToken();

  if (!refreshToken) {
    return null;
  }

  try {
    const response = await api.post<
      { accessToken?: string; access_token?: string; token?: string; refreshToken?: string; refresh_token?: string },
      { refreshToken: string }
    >(
      '/auth/refresh',
      { refreshToken },
      {
        skipAuth: true,
        suppressGlobalError: true,
        headers: {
          [MOBILE_APP_AUTH_CONTEXT_HEADER]: MOBILE_APP_AUTH_CONTEXT_VALUE,
        },
      },
    );

    const accessToken =
      response?.accessToken ||
      response?.access_token ||
      response?.token ||
      null;
    const nextRefreshToken =
      response?.refreshToken ||
      response?.refresh_token ||
      null;

    if (nextRefreshToken) {
      await mobileSecureTokenStorage.setRefreshToken(nextRefreshToken);
    }

    if (!accessToken) {
      await clearStoredTokens();
      return null;
    }

    await mobileSecureTokenStorage.setAccessToken(accessToken);
    return accessToken;
  } catch (refreshErr) {
    console.warn('[RefreshToken] Web refresh failed:', refreshErr);
    if (
      refreshErr &&
      typeof refreshErr === 'object' &&
      ('code' in refreshErr || 'status' in refreshErr)
    ) {
      const code = (refreshErr as { code?: string }).code;
      const status = (refreshErr as { status?: number }).status;
      if (
        code === 'NETWORK_ERROR' ||
        code === 'TIMEOUT_ERROR' ||
        code === 'SERVER_ERROR' ||
        (typeof status === 'number' && status >= 500)
      ) {
        throw refreshErr;
      }
    }
    return null;
  }
};

setRefreshTokenHandler(defaultRefreshTokenHandler);

export const configureMobileApiClient = (
  onUnauthorized?: () => void | Promise<void>,
): void => {
  setAuthTokenStorage(mobileSecureTokenStorage);
  apiClient.defaults.withCredentials = false;
  apiClient.defaults.headers.common[MOBILE_APP_AUTH_CONTEXT_HEADER] =
    MOBILE_APP_AUTH_CONTEXT_VALUE;

  setRefreshTokenHandler(defaultRefreshTokenHandler);

  setAuthFailureHandler(async () => {
    await clearStoredTokens();
    await sessionResetHandler?.();
    await onUnauthorized?.();
  });
};
