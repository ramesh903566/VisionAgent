import type { ThemeMode } from './types';

export function readThemeMode(): ThemeMode {
  try {
    const storedSettings = localStorage.getItem('visionagent_general_settings');
    if (!storedSettings) return 'dark';

    const parsed: unknown = JSON.parse(storedSettings);
    if (typeof parsed === 'object' && parsed !== null && 'theme' in parsed) {
      const theme = parsed.theme;
      if (theme === 'light' || theme === 'dark' || theme === 'system') return theme;
    }
  } catch {
    return 'dark';
  }
  return 'dark';
}
