import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { Colors } from '../theme/colors';
import { CapturedPhoto, NativeCameraModal } from './NativeCameraModal';

const StudioWebView = WebView as unknown as React.ComponentType<
  Record<string, unknown> & { ref?: React.Ref<{ injectJavaScript?: (script: string) => void }> }
>;

type RingTheme = 'violet' | 'emerald' | 'gold' | 'minimal';

const AVATAR_STUDIO_HTML = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
    html, body {
      width: 100%; height: 100%;
      background: #0F0A28;
      font-family: -apple-system, BlinkMacSystemFont, sans-serif;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      overflow: hidden;
      touch-action: none;
    }
    .stage {
      position: relative;
      width: 244px; height: 244px;
      border-radius: 50%;
      overflow: hidden;
      background: #1E1B4B;
      display: flex; align-items: center; justify-content: center;
      box-shadow: 0 12px 32px rgba(109, 40, 217, 0.45);
      transition: box-shadow 0.2s ease, border-color 0.2s ease;
      border: 5px solid #8B5CF6;
    }
    .stage.emerald { border-color: #10B981; box-shadow: 0 12px 32px rgba(16, 185, 129, 0.42); }
    .stage.gold { border-color: #F59E0B; box-shadow: 0 12px 32px rgba(245, 158, 11, 0.42); }
    .stage.minimal { border-color: #FFFFFF; box-shadow: 0 12px 32px rgba(255, 255, 255, 0.2); }
    canvas { width: 244px; height: 244px; display: block; }
    .hint {
      margin-top: 10px;
      color: #CBD5E1;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.2px;
    }
    .zoom-row {
      margin-top: 10px;
      width: 244px;
      display: flex;
      align-items: center;
      gap: 10px;
      color: #E2E8F0;
      font-size: 11px;
      font-weight: 800;
    }
    input[type="range"] {
      flex: 1;
      accent-color: #8B5CF6;
      height: 5px;
    }
  </style>
</head>
<body>
  <div id="ringBox" class="stage violet">
    <canvas id="previewCanvas" width="360" height="360"></canvas>
  </div>
  <div class="hint">Drag photo with finger to center · Pinch/Slide zoom</div>
  <div class="zoom-row">
    <span>1x</span>
    <input id="zoomSlider" type="range" min="1" max="2.6" step="0.02" value="1.08" />
    <span>2.6x</span>
  </div>

  <script>
    (function () {
      var canvas = document.getElementById('previewCanvas');
      var ctx = canvas.getContext('2d');
      var slider = document.getElementById('zoomSlider');
      var ringBox = document.getElementById('ringBox');

      var img = null;
      var scale = 1.08;
      var offsetX = 0;
      var offsetY = 0;
      var ringTheme = 'violet';
      var dragging = false;
      var lastX = 0;
      var lastY = 0;

      function post(msg) {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(msg));
        }
      }

      function render() {
        ctx.clearRect(0, 0, 360, 360);
        ctx.fillStyle = '#1E1B4B';
        ctx.fillRect(0, 0, 360, 360);
        if (!img || !img.width || !img.height) return;

        var baseScale = Math.max(360 / img.width, 360 / img.height);
        var drawW = img.width * baseScale * scale;
        var drawH = img.height * baseScale * scale;

        var maxOffX = Math.max(0, (drawW - 360) / 2);
        var maxOffY = Math.max(0, (drawH - 360) / 2);
        offsetX = Math.max(-maxOffX, Math.min(maxOffX, offsetX));
        offsetY = Math.max(-maxOffY, Math.min(maxOffY, offsetY));

        var dx = (360 - drawW) / 2 + offsetX;
        var dy = (360 - drawH) / 2 + offsetY;
        ctx.drawImage(img, dx, dy, drawW, drawH);
      }

      slider.addEventListener('input', function () {
        scale = parseFloat(slider.value) || 1.08;
        render();
      });

      canvas.addEventListener('touchstart', function (e) {
        if (e.touches.length === 1) {
          dragging = true;
          lastX = e.touches[0].clientX;
          lastY = e.touches[0].clientY;
        }
      });

      canvas.addEventListener('touchmove', function (e) {
        if (!dragging || e.touches.length !== 1) return;
        e.preventDefault();
        var dx = (e.touches[0].clientX - lastX) * (360 / 244);
        var dy = (e.touches[0].clientY - lastY) * (360 / 244);
        lastX = e.touches[0].clientX;
        lastY = e.touches[0].clientY;
        offsetX += dx;
        offsetY += dy;
        render();
      }, { passive: false });

      canvas.addEventListener('touchend', function () {
        dragging = false;
      });

      window.setAvatarRing = function (theme) {
        ringTheme = theme || 'violet';
        ringBox.className = 'stage ' + ringTheme;
      };

      window.loadAvatarImage = function (dataUrl) {
        var nextImg = new Image();
        nextImg.onload = function () {
          img = nextImg;
          scale = 1.08;
          offsetX = 0;
          offsetY = 0;
          slider.value = '1.08';
          render();
          post({ type: 'loaded' });
        };
        nextImg.onerror = function () {
          post({ type: 'loadError' });
        };
        nextImg.src = dataUrl;
      };

      window.exportAvatar = function () {
        if (!img) {
          post({ type: 'exportError' });
          return;
        }
        render();
        // Bake subtle ring glow directly onto exported 360x360 square avatar so it glows everywhere!
        var outCanvas = document.createElement('canvas');
        outCanvas.width = 360;
        outCanvas.height = 360;
        var octx = outCanvas.getContext('2d');
        octx.drawImage(canvas, 0, 0);

        if (ringTheme !== 'minimal') {
          var grad = octx.createLinearGradient(0, 0, 360, 360);
          if (ringTheme === 'emerald') {
            grad.addColorStop(0, '#10B981');
            grad.addColorStop(1, '#059669');
          } else if (ringTheme === 'gold') {
            grad.addColorStop(0, '#FBBF24');
            grad.addColorStop(1, '#D97706');
          } else {
            grad.addColorStop(0, '#8B5CF6');
            grad.addColorStop(1, '#6D28D9');
          }
          octx.strokeStyle = grad;
          octx.lineWidth = 10;
          octx.beginPath();
          octx.arc(180, 180, 175, 0, Math.PI * 2);
          octx.stroke();
        }
        post({ type: 'cropped', dataUrl: outCanvas.toDataURL('image/jpeg', 0.84) });
      };

      post({ type: 'ready' });
    })();
  </script>
</body>
</html>`;

export function AvatarStudioModal({
  visible,
  saving = false,
  onClose,
  onSaveAvatar,
}: {
  visible: boolean;
  saving?: boolean;
  onClose: () => void;
  onSaveAvatar: (dataUrl: string) => Promise<void>;
}) {
  const [rawDataUrl, setRawDataUrl] = useState<string | null>(null);
  const [ringTheme, setRingTheme] = useState<RingTheme>('violet');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [studioReady, setStudioReady] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [exporting, setExporting] = useState(false);
  const webViewRef = useRef<{ injectJavaScript?: (s: string) => void } | null>(null);

  useEffect(() => {
    if (!visible) {
      setRawDataUrl(null);
      setCameraOpen(false);
      setStudioReady(false);
      setImageLoaded(false);
      setExporting(false);
    }
  }, [visible]);

  useEffect(() => {
    if (studioReady && rawDataUrl && webViewRef.current) {
      setImageLoaded(false);
      const safeJson = JSON.stringify(rawDataUrl);
      webViewRef.current.injectJavaScript?.(`window.loadAvatarImage && window.loadAvatarImage(${safeJson}); true;`);
    }
  }, [rawDataUrl, studioReady]);

  const handleSelectRing = (next: RingTheme) => {
    setRingTheme(next);
    void Haptics.selectionAsync().catch(() => undefined);
    webViewRef.current?.injectJavaScript?.(`window.setAvatarRing && window.setAvatarRing('${next}'); true;`);
  };

  const handlePickGallery = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission Needed', 'Allow gallery access to choose your profile photo.');
        return;
      }
      // allowsEditing: false completely avoids the generic Android black "CROP" box!
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.55,
        base64: true,
      });
      if (picked.canceled || !picked.assets[0]) return;
      const asset = picked.assets[0];
      const mime = asset.mimeType && /^image\/(jpeg|png|webp)$/i.test(asset.mimeType)
        ? asset.mimeType
        : 'image/jpeg';
      if (asset.base64) {
        setRawDataUrl(`data:${mime};base64,${asset.base64}`);
      } else if (asset.uri) {
        setRawDataUrl(asset.uri);
      }
    } catch (e) {
      Alert.alert('Gallery Error', e instanceof Error ? e.message : 'Unable to open gallery.');
    }
  };

  const handleSelfieCaptured = (photo: CapturedPhoto) => {
    setCameraOpen(false);
    if (photo.base64) {
      setRawDataUrl(`data:image/jpeg;base64,${photo.base64}`);
    } else if (photo.uri) {
      setRawDataUrl(photo.uri);
    }
  };

  const handleConfirmSave = () => {
    if (exporting || saving || !rawDataUrl) return;
    if (studioReady && imageLoaded && webViewRef.current) {
      setExporting(true);
      webViewRef.current.injectJavaScript?.('window.exportAvatar && window.exportAvatar(); true;');
      return;
    }
    // Instant fallback if WebView hasn't mounted image yet
    void onSaveAvatar(rawDataUrl);
  };

  const handleWebMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as { type?: string; dataUrl?: string };
      if (msg.type === 'ready') {
        setStudioReady(true);
      } else if (msg.type === 'loaded') {
        setImageLoaded(true);
      } else if (msg.type === 'loadError') {
        setImageLoaded(false);
      } else if (msg.type === 'cropped' && msg.dataUrl) {
        setExporting(false);
        void onSaveAvatar(msg.dataUrl);
      } else if (msg.type === 'exportError') {
        setExporting(false);
        if (rawDataUrl) void onSaveAvatar(rawDataUrl);
      }
    } catch {
      // Ignore unrelated WebView logs
    }
  };

  return (
    <>
      <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
        <View style={styles.backdrop}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <View style={styles.headerIcon}>
                <Ionicons name="sparkles" size={18} color="#FFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>FlipZo One-Time Profile Photo</Text>
                <Text style={styles.sub}>
                  {rawDataUrl
                    ? 'Make sure your face is clear — locks permanently after saving!'
                    : 'Upload ONCE only! Peers match your live face with this photo at meetups'}
                </Text>
              </View>
              <Pressable onPress={onClose} disabled={saving || exporting} style={styles.closeBtn}>
                <Ionicons name="close" size={20} color="#64748B" />
              </Pressable>
            </View>

            {!rawDataUrl ? (
              <View style={styles.choiceGrid}>
                <Pressable onPress={() => setCameraOpen(true)} style={[styles.choiceCard, styles.choicePrimary]}>
                  <View style={[styles.choiceIconCircle, { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
                    <Ionicons name="camera" size={26} color="#FFF" />
                  </View>
                  <Text style={[styles.choiceTitle, { color: '#FFF' }]}>Live Selfie</Text>
                  <Text style={[styles.choiceSub, { color: '#DDD6FE' }]}>In-app circular selfie camera</Text>
                </Pressable>

                <Pressable onPress={() => void handlePickGallery()} style={[styles.choiceCard, styles.choiceLight]}>
                  <View style={[styles.choiceIconCircle, { backgroundColor: Colors.primarySoft }]}>
                    <Ionicons name="images" size={26} color={Colors.primary} />
                  </View>
                  <Text style={styles.choiceTitle}>Gallery Photo</Text>
                  <Text style={styles.choiceSub}>Pick &amp; drag inside FlipZo</Text>
                </Pressable>
              </View>
            ) : (
              <View style={{ gap: 12 }}>
                <View style={styles.canvasBox}>
                  <StudioWebView
                    ref={webViewRef}
                    source={{ html: AVATAR_STUDIO_HTML }}
                    style={{ flex: 1, backgroundColor: '#0F0A28' }}
                    originWhitelist={['*']}
                    javaScriptEnabled
                    domStorageEnabled
                    onMessage={handleWebMessage}
                  />
                  {!imageLoaded ? (
                    <View style={styles.loadingMask} pointerEvents="none">
                      <ActivityIndicator size="large" color="#C4B5FD" />
                      <Text style={{ color: '#DDD6FE', fontSize: 12, fontWeight: '700' }}>
                        Loading circular frame...
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View>
                  <Text style={styles.ringTitle}>Avatar Glow Frame</Text>
                  <View style={styles.ringRow}>
                    {(
                      [
                        { id: 'violet', label: 'Violet Glow', color: '#8B5CF6' },
                        { id: 'emerald', label: 'Verified', color: '#10B981' },
                        { id: 'gold', label: 'VIP Gold', color: '#F59E0B' },
                        { id: 'minimal', label: 'Clean', color: '#E2E8F0' },
                      ] as const
                    ).map((r) => (
                      <Pressable
                        key={r.id}
                        onPress={() => handleSelectRing(r.id)}
                        style={[styles.ringPill, ringTheme === r.id && styles.ringPillActive]}
                      >
                        <View style={[styles.ringDot, { backgroundColor: r.color }]} />
                        <Text
                          style={[
                            styles.ringPillText,
                            ringTheme === r.id && { color: Colors.primaryDark },
                          ]}
                        >
                          {r.label}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View style={styles.actionRow}>
                  <Pressable
                    onPress={() => setRawDataUrl(null)}
                    disabled={saving || exporting}
                    style={styles.backBtn}
                  >
                    <Text style={styles.backBtnText}>Change Photo</Text>
                  </Pressable>
                  <Pressable
                    onPress={handleConfirmSave}
                    disabled={saving || exporting}
                    style={styles.saveBtn}
                  >
                    {saving || exporting ? (
                      <ActivityIndicator color="#FFF" />
                    ) : (
                      <Text style={styles.saveBtnText}>Save &amp; Lock Photo 🔒</Text>
                    )}
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        </View>
      </Modal>

      <NativeCameraModal
        visible={cameraOpen}
        facing="front"
        title="FlipZo Live Selfie"
        instruction="Look straight into camera in good lighting. Then drag & style your circular frame!"
        captureLabel="Snap Selfie"
        onCapture={handleSelfieCaptured}
        onClose={() => setCameraOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 10, 40, 0.78)',
    justifyContent: 'flex-end',
    padding: 14,
    paddingBottom: 22,
  },
  sheet: {
    backgroundColor: '#FFF',
    borderRadius: 28,
    padding: 18,
    gap: 14,
    borderWidth: 1,
    borderColor: '#DDD6FE',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  headerIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 16, fontWeight: '900', color: Colors.navy },
  sub: { fontSize: 11, fontWeight: '600', color: Colors.textMuted, marginTop: 1 },
  closeBtn: { padding: 6 },
  choiceGrid: { flexDirection: 'row', gap: 12 },
  choiceCard: {
    flex: 1,
    borderRadius: 20,
    padding: 16,
    alignItems: 'center',
    gap: 8,
  },
  choicePrimary: {
    backgroundColor: Colors.primary,
  },
  choiceLight: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  choiceIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceTitle: { fontSize: 14, fontWeight: '900', color: Colors.navy },
  choiceSub: { fontSize: 11, fontWeight: '600', color: Colors.textMuted, textAlign: 'center' },
  canvasBox: {
    height: 315,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: '#0F0A28',
    position: 'relative',
  },
  loadingMask: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 10, 40, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  ringTitle: { fontSize: 12, fontWeight: '800', color: Colors.navy, marginBottom: 6 },
  ringRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  ringPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  ringPillActive: {
    backgroundColor: Colors.primaryLight,
    borderColor: Colors.primary,
  },
  ringDot: { width: 10, height: 10, borderRadius: 5 },
  ringPillText: { fontSize: 11, fontWeight: '800', color: Colors.navy },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 2 },
  backBtn: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  backBtnText: { fontSize: 13, fontWeight: '800', color: Colors.navy },
  saveBtn: {
    flex: 1.5,
    backgroundColor: Colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  saveBtnText: { fontSize: 13, fontWeight: '900', color: '#FFF' },
});
