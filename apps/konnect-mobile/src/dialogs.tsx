/**
 * What the app asks or tells the person in passing, the same from every screen: a note, a yes or
 * no, a short menu. On a phone these are the system's own (an alert; on iOS an action sheet for a
 * menu). In a browser, where React Native's Alert does nothing at all, dialogs.web.tsx draws them.
 */
import { ActionSheetIOS, Alert, Platform } from 'react-native';

/** One thing a menu offers. */
export interface Choice { label: string; destructive?: boolean; run: () => void }

/** Says something that needs no answer. */
export function tell(title: string, message?: string): void {
  Alert.alert(title, message);
}

/** Asks before doing `run`: Cancel, or `yes`. */
export function confirm(title: string, message: string, yes: string, run: () => void, opts: { destructive?: boolean } = {}): void {
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: yes, ...(opts.destructive ? { style: 'destructive' as const } : {}), onPress: run }]);
}

/**
 * A short menu, as the platform offers a choice: an action sheet on iOS, a dialog on Android,
 * which shows three buttons at most (a tap outside cancels) and must have a title (`androidTitle`,
 * where iOS needs none).
 */
export function choose(options: Choice[], opts: { title?: string; androidTitle?: string } = {}): void {
  if (Platform.OS === 'ios') {
    const destructive = options.findIndex((o) => o.destructive);
    ActionSheetIOS.showActionSheetWithOptions({
      ...(opts.title ? { title: opts.title } : {}), options: [...options.map((o) => o.label), 'Cancel'], cancelButtonIndex: options.length,
      ...(destructive >= 0 ? { destructiveButtonIndex: destructive } : {}),
    }, (i) => options[i]?.run());
    return;
  }
  Alert.alert(opts.title ?? opts.androidTitle ?? '', undefined, options.slice(0, 3).map((o) => ({ text: o.label, style: o.destructive ? 'destructive' as const : 'default' as const, onPress: o.run })), { cancelable: true });
}

/** Where a browser draws them; a phone's are the system's, so nothing. */
export function Dialogs() {
  return null;
}
