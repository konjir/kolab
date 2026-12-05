/**
 * The app's notes, questions and menus in a browser (dialogs.tsx has what each is): one dialog of
 * the app's own, drawn by <Dialogs /> at the root, since React Native's Alert does nothing on the
 * web. Escape, or a click outside it, cancels.
 */
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { FAMILIES, RADII, useAppTheme } from './theme';

export interface Choice { label: string; destructive?: boolean; run: () => void }

interface Asked { title?: string; message?: string; choices: Choice[]; cancel: string }

let asked: Asked | undefined;
const shown = new Set<() => void>();
function show(next: Asked | undefined) {
  asked = next;
  for (const s of shown) s();
}

export function tell(title: string, message?: string): void {
  show({ title, ...(message ? { message } : {}), choices: [], cancel: 'OK' });
}

export function confirm(title: string, message: string, yes: string, run: () => void, opts: { destructive?: boolean } = {}): void {
  show({ title, message, choices: [{ label: yes, run, ...(opts.destructive ? { destructive: true } : {}) }], cancel: 'Cancel' });
}

export function choose(options: Choice[], opts: { title?: string; androidTitle?: string } = {}): void {
  show({ ...(opts.title ? { title: opts.title } : {}), choices: options, cancel: 'Cancel' });
}

export function Dialogs() {
  const { colors } = useAppTheme();
  const [, redraw] = useState(0);
  useEffect(() => {
    const s = () => redraw((n) => n + 1);
    shown.add(s);
    return () => { shown.delete(s); };
  }, []);
  const d = asked;
  // Escape cancels, wherever the focus is: the modal's own handling hears it only from inside.
  const open = d !== undefined;
  useEffect(() => {
    if (!open) return undefined;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') show(undefined); };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [open]);
  if (!d) return null;
  const close = () => show(undefined);
  return (
    <Modal transparent visible animationType="fade" onRequestClose={close}>
      <Pressable testID="dialog-backdrop" accessibilityLabel={d.cancel} onPress={close} style={styles.backdrop}>
        {/* A press on the dialog itself is not one outside it. */}
        <Pressable testID="dialog" accessibilityRole="alert" onPress={() => undefined} style={[styles.dialog, { backgroundColor: colors['surface-raised'], borderColor: colors.line }]}>
          {d.title !== undefined && <Text accessibilityRole="header" style={[styles.title, { color: colors.ink }]}>{d.title}</Text>}
          {d.message !== undefined && <Text style={[styles.message, { color: colors['ink-muted'] }]}>{d.message}</Text>}
          <View style={styles.choices}>
            {d.choices.map((c, i) => (
              <Pressable key={i} testID={`dialog-choice-${i}`} accessibilityRole="button" onPress={() => { close(); c.run(); }}
                style={({ pressed }) => [styles.choice, { borderColor: colors.line }, pressed && { backgroundColor: colors['accent-soft'] }]}>
                <Text style={[styles.choiceText, { color: c.destructive ? colors.boundary : colors.accent }]}>{c.label}</Text>
              </Pressable>
            ))}
            <Pressable testID="dialog-cancel" accessibilityRole="button" onPress={close} style={({ pressed }) => [styles.choice, { borderColor: colors.line }, pressed && { backgroundColor: colors['accent-soft'] }]}>
              <Text style={[styles.choiceText, { color: colors.ink, fontWeight: '400' }]}>{d.cancel}</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: 'rgba(0, 0, 0, 0.45)' },
  dialog: { width: '100%', maxWidth: 360, borderRadius: RADII.md, borderWidth: StyleSheet.hairlineWidth, padding: 20, gap: 10 },
  title: { fontFamily: FAMILIES.sans, fontWeight: '700', fontSize: 17 },
  message: { fontFamily: FAMILIES.sans, fontSize: 15, lineHeight: 21 },
  choices: { gap: 8, marginTop: 6 },
  choice: { borderWidth: StyleSheet.hairlineWidth, borderRadius: RADII.md, paddingVertical: 11, alignItems: 'center' },
  choiceText: { fontFamily: FAMILIES.sans, fontWeight: '600', fontSize: 16 },
});
