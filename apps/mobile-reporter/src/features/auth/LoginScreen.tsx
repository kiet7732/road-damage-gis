import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { UnifiedLoginScreen } from '../../../../../packages/mobile-shared/src';
import type { AuthStackParamList } from '../../types/navigation';

type LoginScreenProps = NativeStackScreenProps<AuthStackParamList, 'Login'> & {
  onLogin: () => void;
  allowEngineerLogin?: boolean;
};

export default function LoginScreen({ navigation, onLogin, allowEngineerLogin = false }: LoginScreenProps) {
  return (
    <UnifiedLoginScreen
      onLogin={onLogin}
      expectedAppRole={allowEngineerLogin ? undefined : 'reporter'}
      onRegisterPress={() => navigation.navigate('Register')}
    />
  );
}
