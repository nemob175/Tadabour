/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from "react";
import { Navbar, type AppTab } from "./components/Navbar";
import { WorkspaceBar } from "./components/WorkspaceBar";
import { ListenWatchView } from "./components/ListenWatchView";
import { TafsirView } from "./components/TafsirView";
import { ScriptStudioSection } from "./components/ScriptStudioSection";
import { ListenerCommentsSection } from "./components/ListenerCommentsSection";
import { EtiquetteSection } from "./components/EtiquetteSection";
import { OfflineIndicator } from "./components/OfflineIndicator";
import {
  SURAHS_CATALOG,
  UI_COPY,
  type Language,
  type PodcastChapter,
} from "./data/podcastData";

const CUSTOM_CHAPTERS_KEY = "athar_tadabbur_custom_chapters_v2";
const THEME_KEY = "athar_tadabbur_theme_v1";
const LANG_KEY = "athar_tadabbur_lang_v1";

interface CustomChapterRecord {
  surahId: string;
  language: Language;
  chapter: PodcastChapter;
}

export default function App() {
  const [language, setLanguage] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      return saved === "en" ? "en" : "ar";
    } catch {
      return "ar";
    }
  });

  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(THEME_KEY) === "dark";
    } catch {
      return false;
    }
  });

  const [selectedSurahId, setSelectedSurahId] = useState<string>(
    SURAHS_CATALOG[0].id
  );
  const [activeTab, setActiveTab] = useState<AppTab>("listen");
  const [playTrigger, setPlayTrigger] = useState(0);

  const [customRecords, setCustomRecords] = useState<CustomChapterRecord[]>(() => {
    try {
      const saved = localStorage.getItem(CUSTOM_CHAPTERS_KEY);
      return saved ? (JSON.parse(saved) as CustomChapterRecord[]) : [];
    } catch {
      return [];
    }
  });

  const currentSurahItem = useMemo(
    () =>
      SURAHS_CATALOG.find((s) => s.id === selectedSurahId) ?? SURAHS_CATALOG[0],
    [selectedSurahId]
  );

  const localizedSurah = currentSurahItem[language];

  const chaptersForSurah = useMemo(() => {
    const extras = customRecords
      .filter((r) => r.surahId === selectedSurahId && r.language === language)
      .map((r) => r.chapter);
    return [...localizedSurah.chapters, ...extras];
  }, [localizedSurah.chapters, customRecords, selectedSurahId, language]);

  const [activeChapterId, setActiveChapterId] = useState<string>(
    localizedSurah.chapters[0].id
  );

  // Reset active chapter when surah or language switches
  useEffect(() => {
    setActiveChapterId(localizedSurah.chapters[0].id);
  }, [selectedSurahId, language, localizedSurah.chapters]);

  // Sync HTML dir/lang with chosen podcast language
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
    try {
      localStorage.setItem(LANG_KEY, language);
    } catch {
      // Ignore storage error
    }
  }, [language]);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    try {
      localStorage.setItem(THEME_KEY, isDark ? "dark" : "light");
    } catch {
      // Ignore storage error
    }
  }, [isDark]);

  useEffect(() => {
    try {
      localStorage.setItem(CUSTOM_CHAPTERS_KEY, JSON.stringify(customRecords));
    } catch {
      // Ignore storage error
    }
  }, [customRecords]);

  function handlePlayEpisode() {
    setActiveTab("listen");
    setPlayTrigger((prev) => prev + 1);
  }

  function handleAddChapter(chapter: PodcastChapter) {
    setCustomRecords((prev) => [
      ...prev,
      { surahId: selectedSurahId, language, chapter },
    ]);
    setActiveChapterId(chapter.id);
    setActiveTab("listen");
  }

  const copy = UI_COPY[language];

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAF8] dark:bg-[#0E1311] text-[#18181B] dark:text-[#EDEAE3] transition-colors">
      <Navbar
        language={language}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onPlayEpisode={handlePlayEpisode}
      />

      <WorkspaceBar
        language={language}
        onChangeLanguage={setLanguage}
        selectedSurahId={selectedSurahId}
        onChangeSurah={setSelectedSurahId}
        isDark={isDark}
        onToggleTheme={() => setIsDark((prev) => !prev)}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
      />

      <main className="flex-1">
        {activeTab === "listen" && (
          <ListenWatchView
            language={language}
            surahData={localizedSurah}
            coverImage={currentSurahItem.coverImage}
            chapters={chaptersForSurah}
            activeChapterId={activeChapterId}
            onSelectChapter={setActiveChapterId}
            playTrigger={playTrigger}
            onGoToReflections={() => setActiveTab("reflections")}
          />
        )}

        {activeTab === "tafsir" && (
          <TafsirView language={language} surahData={localizedSurah} />
        )}

        {activeTab === "studio" && (
          <ScriptStudioSection
            language={language}
            surahData={localizedSurah}
            onAddChapter={handleAddChapter}
          />
        )}

        {activeTab === "reflections" && (
          <ListenerCommentsSection
            language={language}
            surahId={selectedSurahId}
            surahData={localizedSurah}
          />
        )}

        {activeTab === "etiquette" && <EtiquetteSection language={language} />}
      </main>

      <footer className="border-t border-[#E5E1D8] dark:border-[#242D28] bg-[#FAFAF8] dark:bg-[#0E1311] py-6">
        <div className="mx-auto flex max-w-6xl flex-col sm:flex-row items-center justify-between gap-3 px-4 sm:px-6 text-xs text-[#6B675E] dark:text-[#9CA3AF]">
          <p className="font-serif text-sm font-bold text-[#14532D] dark:text-[#86EFAC]">
            {copy.footerTagline}
          </p>
          <span>{copy.footerSources}</span>
        </div>
      </footer>
      <OfflineIndicator language={language} />
    </div>
  );
}
