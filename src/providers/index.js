/** Registr poskytovatelu. Novy poskytovatel = novy soubor a radek tady. */
import claude from './claude.js';
import codex from './codex.js';
import gemini from './gemini.js';

export { RESTRICTED_TOOL_WHITELIST } from './claude.js';
export { CODEX_SANDBOXES } from './codex.js';
export { GEMINI_MODES } from './gemini.js';

export const PROVIDERS = { claude, codex, gemini };
export const PROVIDER_IDS = Object.keys(PROVIDERS);
