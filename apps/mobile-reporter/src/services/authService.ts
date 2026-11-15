import {
  bootstrapMobileSession as baseBootstrapMobileSession,
  fetchCurrentMobileUser as baseFetchCurrentMobileUser,
  login as baseLogin,
  type AuthSession,
  type AuthUser,
  type LoginPayload,
  type MobileAuthOptions,
  type MobileSessionBootstrapResult,
} from '../../../../packages/mobile-shared/src/authService';

export * from '../../../../packages/mobile-shared/src/authService';

export const login = (
  payload: LoginPayload,
  options: MobileAuthOptions = { expectedAppRole: 'reporter' },
): Promise<AuthSession> => baseLogin(payload, options);

export const bootstrapMobileSession = (
  options: MobileAuthOptions = { expectedAppRole: 'reporter' },
): Promise<MobileSessionBootstrapResult> => baseBootstrapMobileSession(options);

export const fetchCurrentMobileUser = (
  forceRefresh = false,
  options: MobileAuthOptions = { expectedAppRole: 'reporter' },
): Promise<AuthUser> => baseFetchCurrentMobileUser(forceRefresh, options);
