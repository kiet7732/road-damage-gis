import type { NavigatorScreenParams } from '@react-navigation/native';
import type { ReportAiResult } from './roadDamage';

export type GpsLocation = {
  latitude: number;
  longitude: number;
  accuracy: number;
  altitude?: number | null;
  heading?: number | null;
  capturedAt: string;
  source?: 'camera_gps' | 'map_selected' | 'camera_exif';
};

export type BottomTabParamList = {
  Home: undefined;
  Map: undefined;
  History: undefined;
  Profile: undefined;
};

export type AuthStackParamList = {
  Login: undefined;
  Register: undefined;
};

export type RootStackParamList = {
  MainTabs: NavigatorScreenParams<BottomTabParamList> | undefined;
  CameraScreen: undefined;
  ConfirmReportScreen: {
    photoUri: string;
    gps: GpsLocation;
    initialPreviewResult?: ReportAiResult | null;
    initialPreviewError?: string | null;
    initialPreviewPhotoUri?: string | null;
  };
  ReportDetailScreen: {
    reportId: string;
    accessScope?: 'own' | 'community';
  };
  NearbyReportsScreen: undefined;
  ManualReviewReportsScreen: undefined;
  ProcessingUpdatesScreen: undefined;
};
