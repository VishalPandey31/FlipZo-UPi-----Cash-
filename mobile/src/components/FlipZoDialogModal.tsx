import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Colors } from '../theme/colors';

export type DialogTone = 'violet' | 'success' | 'danger' | 'warning';

export interface FlipZoDialogProps {
  visible: boolean;
  tone?: DialogTone;
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: () => void;
  onCancel?: () => void;
  onClose: () => void;
}

const TONE_PALETTE: Record<
  DialogTone,
  { bg: string; iconColor: string; btnBg: string; defaultIcon: keyof typeof Ionicons.glyphMap }
> = {
  violet: {
    bg: '#EDE9FE',
    iconColor: Colors.primaryDark,
    btnBg: Colors.primary,
    defaultIcon: 'shield-checkmark',
  },
  success: {
    bg: '#DCFCE7',
    iconColor: '#047857',
    btnBg: '#059669',
    defaultIcon: 'lock-closed',
  },
  danger: {
    bg: '#FEE2E2',
    iconColor: '#DC2626',
    btnBg: '#DC2626',
    defaultIcon: 'log-out-outline',
  },
  warning: {
    bg: '#FEF3C7',
    iconColor: '#B45309',
    btnBg: '#D97706',
    defaultIcon: 'warning',
  },
};

export function FlipZoDialogModal({
  visible,
  tone = 'violet',
  icon,
  title,
  message,
  confirmLabel = 'OK',
  cancelLabel,
  onConfirm,
  onCancel,
  onClose,
}: FlipZoDialogProps) {
  const pal = TONE_PALETTE[tone];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={cancelLabel ? onClose : undefined}>
        <Pressable style={styles.card} onPress={() => undefined}>
          <View style={[styles.iconCircle, { backgroundColor: pal.bg }]}>
            <Ionicons name={icon || pal.defaultIcon} size={26} color={pal.iconColor} />
          </View>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.message}>{message}</Text>

          <View style={styles.btnRow}>
            {cancelLabel ? (
              <Pressable
                onPress={() => {
                  onCancel?.();
                  onClose();
                }}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelText}>{cancelLabel}</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => {
                onConfirm?.();
                onClose();
              }}
              style={[styles.confirmBtn, { backgroundColor: pal.btnBg }]}
            >
              <Text style={styles.confirmText}>{confirmLabel}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 10, 40, 0.56)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#FFFFFF',
    borderRadius: 26,
    paddingHorizontal: 22,
    paddingVertical: 24,
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#EDE9FE',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.22,
    shadowRadius: 24,
    elevation: 14,
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  title: {
    fontSize: 18,
    fontWeight: '900',
    color: Colors.navy,
    textAlign: 'center',
  },
  message: {
    fontSize: 13.5,
    lineHeight: 20,
    color: '#475569',
    textAlign: 'center',
    marginBottom: 6,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
    marginTop: 4,
  },
  cancelBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#334155',
  },
  confirmBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmText: {
    fontSize: 13,
    fontWeight: '900',
    color: '#FFFFFF',
  },
});
