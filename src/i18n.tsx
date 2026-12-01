import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { readStorage, writeStorage } from './storage';
import { english, traditional } from './locales';

export type Language = 'en' | 'zh-CN' | 'zh-TW';
const LanguageContext = createContext<{ language: Language; setLanguage: (language: Language) => void }>({ language: 'en', setLanguage: () => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, update] = useState<Language>(() => {
    const saved = readStorage<unknown>('deeppage.language', 'en');
    return saved === 'zh-CN' || saved === 'zh-TW' ? saved : 'en';
  });
  const value = useMemo(() => ({ language, setLanguage: (next: Language) => {
    if (!['en', 'zh-CN', 'zh-TW'].includes(next)) return;
    update(next); writeStorage('deeppage.language', next);
    document.documentElement.lang = next;
  } }), [language]);
  document.documentElement.lang = language;
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export const useLanguage = () => useContext(LanguageContext);
const patterns = (dictionary: Record<string, string>) => Object.entries(dictionary)
  .filter(([source]) => source.includes('{n}'))
  .sort(([a], [b]) => b.replaceAll('{n}', '').length - a.replaceAll('{n}', '').length)
  .map(([source, target]) => ({
    pattern: new RegExp(`^${source.split('{n}').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('(.+?)')}$`), target,
  }));
const dynamic = { en: patterns(english), 'zh-TW': patterns(traditional) };
export function translate(value: string, language: Language) {
  if (language === 'zh-CN') return value;
  const dictionary = language === 'en' ? english : traditional;
  if (dictionary[value]) return dictionary[value];
  // Dynamic labels use the same translation catalog as static labels.
  for (const { pattern, target } of dynamic[language]) {
    const match = value.match(pattern);
    if (match) { let index = 1; return target.replace(/\{n\}/g, () => match[index++] || ''); }
  }
  return value;
}
export function useI18n() {
  const { language } = useLanguage();
  const current = useRef(language); current.current = language;
  return useCallback((value: string) => translate(value, current.current), []);
}
