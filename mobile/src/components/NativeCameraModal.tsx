import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import React, { useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../theme/colors';

export interface CapturedPhoto {
  uri: string;
  base64?: string;
}

interface NativeCameraModalProps {
  visible: boolean;
  facing: 'front' | 'back';
  title: string;
  instruction: string;
  captureLabel: string;
  onCapture: (photo: CapturedPhoto) => void;
  onClose: () => void;
}

export function NativeCameraModal({
  visible,
  facing,
  title,
  instruction,
  captureLabel,
  onCapture,
  onClose,
}: NativeCameraModalProps) {
  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef<CameraView | null>(null);
  const [taking, setTaking] = useState(false);

  const handleSnap = async () => {
    if (!cameraRef.current || taking) return;
    setTaking(true);
    try {
      const result = await cameraRef.current.takePictureAsync({
        quality: 0.78,
        base64: true,
      });
      if (result?.uri) {
        await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onCapture({ uri: result.uri, base64: result.base64 });
      }
    } finally {
      setTaking(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose}>
      <View style={styles.root}>
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>{title}</Text>
            <Text style={styles.sub}>{instruction}</Text>
          </View>
          <Pressable onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={22} color="#FFF" />
          </Pressable>
        </View>

        {!permission ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={Colors.primary} />
          </View>
        ) : !permission.granted ? (
          <View style={styles.center}>
            <Ionicons name="camera-outline" size={48} color="#CBD5E1" />
            <Text style={styles.permTitle}>Camera Permission Needed</Text>
            <Text style={styles.permSub}>
              FlipZo uses live camera only (no gallery uploads) for Aadhaar, PAN, and live selfie security.
            </Text>
            <Pressable onPress={requestPermission} style={styles.permBtn}>
              <Text style={styles.permBtnText}>Allow Camera</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.cameraWrap}>
            <CameraView ref={cameraRef} style={styles.camera} facing={facing} />
            <View style={styles.guideFrame} pointerEvents="none" />
          </View>
        )}

        <View style={styles.footer}>
          <Pressable
            onPress={handleSnap}
            disabled={!permission?.granted || taking}
            style={[styles.captureBtn, (!permission?.granted || taking) && { opacity: 0.55 }]}
          >
            {taking ? (
              <ActivityIndicator color="#FFF" />
            ) : (
              <>
                <Ionicons name="camera" size={20} color="#FFF" />
                <Text style={styles.captureText}>{captureLabel}</Text>
              </>
            )}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0B1120' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 52,
    paddingHorizontal: 18,
    paddingBottom: 14,
    backgroundColor: '#0F172A',
  },
  title: { color: '#FFF', fontSize: 17, fontWeight: '800' },
  sub: { color: '#C4B5FD', fontSize: 12, fontWeight: '600', marginTop: 3 },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  permTitle: { color: '#FFF', fontSize: 17, fontWeight: '800', marginTop: 12 },
  permSub: { color: '#94A3B8', fontSize: 13, textAlign: 'center', marginTop: 8, lineHeight: 19 },
  permBtn: {
    marginTop: 18,
    backgroundColor: Colors.primary,
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 14,
  },
  permBtnText: { color: '#FFF', fontWeight: '800', fontSize: 14 },
  cameraWrap: { flex: 1, position: 'relative' },
  camera: { flex: 1 },
  guideFrame: {
    position: 'absolute',
    top: '18%',
    left: '10%',
    right: '10%',
    bottom: '18%',
    borderRadius: 24,
    borderWidth: 2,
    borderColor: 'rgba(196, 181, 253, 0.85)',
    borderStyle: 'dashed',
  },
  footer: {
    padding: 20,
    paddingBottom: 34,
    backgroundColor: '#0F172A',
    alignItems: 'center',
  },
  captureBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    width: '100%',
    backgroundColor: Colors.primary,
    paddingVertical: 16,
    borderRadius: 18,
  },
  captureText: { color: '#FFF', fontWeight: '800', fontSize: 15 },
});
