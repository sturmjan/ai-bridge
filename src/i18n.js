/**
 * Jazyk hlasek. Zdrojovy jazyk je anglictina, cestina druhy.
 * Poradi: env AIBRIDGE_LANG, volba v panelu (config.language), jazyk systemu.
 */
export const LANGUAGES = ['en', 'cs'];

let configured = '';

export function setLanguage(lang) {
  configured = LANGUAGES.includes(lang) ? lang : '';
}

export function language() {
  const raw = process.env.AIBRIDGE_LANG || configured || Intl.DateTimeFormat().resolvedOptions().locale || 'en';
  return raw.toLowerCase().startsWith('cs') ? 'cs' : 'en';
}

export const tr = (en, cs) => (language() === 'cs' ? cs : en);
