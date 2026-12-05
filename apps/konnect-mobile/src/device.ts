/** What the app calls where it runs, in what it says to the person: a phone, or in a browser, the browser. */
import { Platform } from 'react-native';

export const ON_WEB = Platform.OS === 'web';
export const THIS_DEVICE = ON_WEB ? 'this browser' : 'this phone';
