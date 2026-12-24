import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import * as SecureStore from 'expo-secure-store';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppUpdateModal } from './src/components/AppUpdateModal';
import { LaunchSplashOverlay } from './src/components/LaunchSplashOverlay';
import { LiveMatchPopupModal } from './src/components/LiveMatchPopupModal';
import { ProgressiveKycModal } from './src/components/ProgressiveKycModal';
import { AuthProvider, useAuth } from './src/context/AuthContext';
import { LocationProvider } from './src/context/LocationContext';
import { SocketProvider } from './src/context/SocketContext';
import { AdminConsoleScreen } from './src/screens/AdminConsoleScreen';
import { AiConciergeScreen } from './src/screens/AiConciergeScreen';
import { AuthScreen } from './src/screens/AuthScreen';
import { CreateRequestScreen } from './src/screens/CreateRequestScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LegalInfoScreen } from './src/screens/LegalInfoScreen';
import { LiveMapScreen } from './src/screens/LiveMapScreen';
import { MatchesScreen } from './src/screens/MatchesScreen';
import { MatchRoomScreen } from './src/screens/MatchRoomScreen';
import { NotificationsScreen } from './src/screens/NotificationsScreen';
import { OnboardingScreen } from './src/screens/OnboardingScreen';
import { ProfileScreen } from './src/screens/ProfileScreen';
import { SafetyHelpScreen } from './src/screens/SafetyHelpScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { VerificationGateScreen } from './src/screens/VerificationGateScreen';
import { Colors } from './src/theme/colors';
import { ExchangeDirection } from './src/types';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

const ONBOARDED_KEY = 'flipzo_native_onboarded_v1';

export type RootStackParamList = {
  MainTabs: undefined;
  CreateRequest: { direction?: ExchangeDirection; amount?: number } | undefined;
  MatchRoom: { matchId: string; initialTab?: 'details' | 'chat' };
  VerificationGate: undefined;
  AiConcierge:
    | { initialMode?: 'CALL' | 'CHAT'; initialPurpose?: string; peerName?: string }
    | undefined;
  Notifications: undefined;
  Settings: undefined;
  AdminConsole: undefined;
  SafetyHelp: undefined;
  LegalInfo: undefined;
};

const Tab = createBottomTabNavigator();
const Stack = createNativeStackNavigator<RootStackParamList>();
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

function MainTabs() {
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(8, insets.bottom);
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: '#94A3B8',
        tabBarStyle: {
          height: 56 + bottomPad,
          paddingBottom: bottomPad,
          paddingTop: 6,
          borderTopColor: '#EDE9FE',
          backgroundColor: '#FFFFFF',
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
        tabBarIcon: ({ color, size }) => {
          const iconMap: Record<string, keyof typeof Ionicons.glyphMap> = {
            Home: 'home',
            LiveMap: 'map',
            Matches: 'swap-horizontal',
            Profile: 'person',
          };
          return <Ionicons name={iconMap[route.name] || 'ellipse'} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Home' }} />
      <Tab.Screen name="LiveMap" component={LiveMapScreen} options={{ title: 'Map' }} />
      <Tab.Screen name="Matches" component={MatchesScreen} options={{ title: 'Matches' }} />
      <Tab.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
    </Tab.Navigator>
  );
}

function RootNavigator({ onAppReady }: { onAppReady: () => void }) {
  const { isLoading, isAuthenticated } = useAuth();
  const [onboardChecked, setOnboardChecked] = useState(false);
  const [onboarded, setOnboarded] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const val = await SecureStore.getItemAsync(ONBOARDED_KEY).catch(() => null);
        setOnboarded(val === '1');
      } finally {
        setOnboardChecked(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (!isLoading && onboardChecked) {
      void SplashScreen.hideAsync().catch(() => undefined);
      onAppReady();
    }
  }, [isLoading, onboardChecked, onAppReady]);

  if (isLoading || !onboardChecked) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#12062B' }}>
        <ActivityIndicator size="large" color="#C4B5FD" />
      </View>
    );
  }

  if (!isAuthenticated) {
    if (!onboarded) {
      return (
        <OnboardingScreen
          onDone={() => {
            void SecureStore.setItemAsync(ONBOARDED_KEY, '1').catch(() => undefined);
            setOnboarded(true);
          }}
        />
      );
    }
    return <AuthScreen />;
  }

  return (
    <>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="MainTabs" component={MainTabs} />
        <Stack.Screen
          name="CreateRequest"
          component={CreateRequestScreen as React.ComponentType<object>}
        />
        <Stack.Screen
          name="MatchRoom"
          component={MatchRoomScreen as React.ComponentType<object>}
        />
        <Stack.Screen
          name="VerificationGate"
          component={VerificationGateScreen as React.ComponentType<object>}
        />
        <Stack.Screen
          name="AiConcierge"
          component={AiConciergeScreen as React.ComponentType<object>}
        />
        <Stack.Screen
          name="Notifications"
          component={NotificationsScreen as React.ComponentType<object>}
        />
        <Stack.Screen
          name="Settings"
          component={SettingsScreen as React.ComponentType<object>}
        />
        <Stack.Screen
          name="AdminConsole"
          component={AdminConsoleScreen as React.ComponentType<object>}
        />
        <Stack.Screen
          name="SafetyHelp"
          component={SafetyHelpScreen as React.ComponentType<object>}
        />
        <Stack.Screen
          name="LegalInfo"
          component={LegalInfoScreen as React.ComponentType<object>}
        />
      </Stack.Navigator>
      <ProgressiveKycModal
        onOpenVerification={() => {
          if (navigationRef.isReady()) {
            navigationRef.navigate('VerificationGate');
          }
        }}
      />
    </>
  );
}

export default function App() {
  const [shellReady, setShellReady] = useState(false);
  const [introDone, setIntroDone] = useState(false);
  const handleAppReady = useCallback(() => setShellReady(true), []);
  const handleIntroFinish = useCallback(() => setIntroDone(true), []);

  return (
    <SafeAreaProvider>
      <AuthProvider>
        <SocketProvider>
          <LocationProvider>
            <NavigationContainer ref={navigationRef}>
              <StatusBar style={introDone ? 'dark' : 'light'} />
              <RootNavigator onAppReady={handleAppReady} />
              <LiveMatchPopupModal />
              <AppUpdateModal />
              <LaunchSplashOverlay ready={shellReady} onFinish={handleIntroFinish} />
            </NavigationContainer>
          </LocationProvider>
        </SocketProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
