import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useTheme } from '../context/ThemeContext';

export type DialogButton = { text: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void };
type DialogState = { title: string; message?: string; buttons: DialogButton[] } | null;
let listener: ((d: DialogState) => void) | null = null;
const queue: NonNullable<DialogState>[] = [];

/** Themed replacement for native Alert — dark/blue, matches app UI. */
export function showDialog(title: string, message?: string, buttons?: DialogButton[]) {
  const d = { title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }] };
  if (listener) listener(d); else queue.push(d);
}

export function ThemedDialogHost() {
  const { colors } = useTheme();
  const [dialog, setDialog] = useState<DialogState>(null);
  useEffect(() => {
    listener = (d) => setDialog((cur) => { if (cur && d) queue.push(d); return cur ?? d; });
    if (queue.length) setDialog(queue.shift()!);
    return () => { listener = null; };
  }, []);
  const close = (btn?: DialogButton) => {
    setDialog(queue.length ? queue.shift()! : null);
    btn?.onPress?.();
  };
  if (!dialog) return null;
  const cancel = dialog.buttons.find((b) => b.style === 'cancel');
  return (
    <Modal transparent animationType="fade" visible onRequestClose={() => close(cancel)}>
      <Pressable onPress={() => close(cancel)}
        style={{ flex: 1, backgroundColor: 'rgba(2,6,16,0.62)', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Pressable onPress={() => {}}
          style={{ width: '100%', maxWidth: 420, maxHeight: '82%', borderRadius: 22, padding: 22,
            backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.glassBorder }}>
          <Text style={{ color: colors.text, fontSize: 19, fontWeight: '900', lineHeight: 24 }}>{dialog.title}</Text>
          {dialog.message ? (
            <ScrollView style={{ marginTop: 10 }} showsVerticalScrollIndicator={false}>
              <Text style={{ color: colors.muted, fontSize: 14.5, lineHeight: 21 }}>{dialog.message}</Text>
            </ScrollView>
          ) : null}
          <View style={{ flexDirection: dialog.buttons.length > 2 ? 'column' : 'row', gap: 10, marginTop: 20 }}>
            {dialog.buttons.map((b, i) => {
              const destructive = b.style === 'destructive';
              const isCancel = b.style === 'cancel';
              return (
                <Pressable key={`${b.text}-${i}`} onPress={() => close(b)}
                  style={{ flex: dialog.buttons.length > 2 ? undefined : 1, alignItems: 'center',
                    paddingVertical: 13, paddingHorizontal: 14, borderRadius: 999,
                    backgroundColor: destructive ? colors.danger : isCancel ? colors.glass : colors.accent,
                    borderWidth: 1, borderColor: destructive ? colors.danger : isCancel ? colors.glassBorder : colors.accent }}>
                  <Text style={{ color: isCancel ? colors.text : '#fff', fontWeight: '800', fontSize: 14 }}>{b.text}</Text>
                </Pressable>
              );
            })}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
