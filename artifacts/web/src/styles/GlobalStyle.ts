import { languages } from '../utils/i18n.ts';

/** Languages: StudioAppBody sets --show-<language> on the body, of the texts of t(key) only one is seen */
export const GlobalStyle = languages.map((lang) => `span[lang="${lang}"] { display: var(--show-${lang}, none); }`).join('\n');
