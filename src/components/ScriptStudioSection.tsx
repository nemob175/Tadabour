import React, { useState } from "react";
import { Sparkles, Loader2, PlusCircle, AlertCircle, WifiOff } from "lucide-react";
import type {
  Language,
  LocalizedSurahData,
  PodcastChapter,
} from "../data/podcastData";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

interface ScriptStudioSectionProps {
  language: Language;
  surahData: LocalizedSurahData;
  onAddChapter: (chapter: PodcastChapter) => void;
}

export const ScriptStudioSection: React.FC<ScriptStudioSectionProps> = ({
  language,
  surahData,
  onAddChapter,
}) => {
  const isArabic = language === "ar";
  const isOnline = useOnlineStatus();
  const [topic, setTopic] = useState("");
  const [tafsirFocus, setTafsirFocus] = useState(
    isArabic ? "ابن كثير والسعدي" : "Ibn Kathir and Al-Sa'di"
  );
  const [styleMode, setStyleMode] = useState(
    isArabic
      ? "شبابي هادئ قريب من الواقع"
      : "Calm, relatable Easy American English"
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatedPreview, setGeneratedPreview] = useState<{
    title: string;
    versesRange: string;
    summary: string;
    tafsirQuote: { book: string; excerpt: string };
    listenerPrompt: string;
    turns: Array<{ speaker: string; text: string }>;
  } | null>(null);

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (!isOnline) {
      setError(
        isArabic
          ? "إعداد محور جديد يتطلب اتصالاً بالإنترنت؛ يمكنك الاستماع لجميع المحاور المحفوظة بدون إنترنت."
          : "Creating a brand-new chapter requires internet access; all saved Surah chapters work offline."
      );
      return;
    }
    if (!topic.trim()) {
      setError(
        isArabic
          ? "يُرجى كتابة السؤال أو الزاوية التدبرية أولاً."
          : "Please write a topic or reflection question first."
      );
      return;
    }

    setError(null);
    setIsGenerating(true);

    try {
      const response = await fetch("/api/podcast/generate-segment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic,
          tafsirFocus,
          styleMode,
          surahName: surahData.name,
          language,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          data.message ||
            (isArabic ? "تعذر توليد المحور الحواري." : "Could not generate chapter.")
        );
      }

      setGeneratedPreview(data);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isArabic
          ? "حدث خطأ أثناء إعداد المحور."
          : "Error generating chapter."
      );
    } finally {
      setIsGenerating(false);
    }
  }

  function handleAppendToEpisode() {
    if (!generatedPreview) return;

    const newChapter: PodcastChapter = {
      id: `custom-${Date.now()}`,
      indexLabel: isArabic ? "محور مضاف" : "Added Chapter",
      title: generatedPreview.title,
      versesRange: generatedPreview.versesRange || surahData.versesRange,
      estimatedDuration: isArabic ? "٠٢:٣٠" : "02:30",
      focusSummary: generatedPreview.summary,
      turns: [
        ...generatedPreview.turns.map((t, idx) => ({
          id: `custom-turn-${Date.now()}-${idx}`,
          speaker: (t.speaker === "سلمى" ? "سلمى" : "عمر") as "عمر" | "سلمى",
          text: t.text,
        })),
        {
          id: `custom-turn-${Date.now()}-prompt`,
          speaker: "سلمى" as const,
          text: isArabic
            ? `وفي ختام هذا المحور نسألكم أيها المستمعون: ${generatedPreview.listenerPrompt}`
            : `Before we finish this part, we ask you: ${generatedPreview.listenerPrompt}`,
        },
      ],
    };

    onAddChapter(newChapter);
    setGeneratedPreview(null);
    setTopic("");
  }

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 py-8 lg:py-10 space-y-6">
      <div>
        <p className="text-xs font-medium text-[#926C2C] dark:text-[#D4AF6A]">
          {surahData.name}
        </p>
        <h2 className="mt-1 font-serif text-2xl sm:text-3xl font-bold text-[#18181B] dark:text-[#F4F1EA]">
          {isArabic
            ? "إضافة محور صوتي ومرئي جديد للحلقة"
            : "Add a New Podcast Chapter"}
        </h2>
        <p className="mt-2 text-sm sm:text-base leading-relaxed text-[#52525B] dark:text-[#B8B4AA]">
          {isArabic
            ? "اكتب فكرة أو سؤالاً شبابياً حول هذه السورة، وسيتم تجهيز محور صوتي جديد بصوت عمر وسلمى لإضافته مباشرة إلى قائمة المحاور والاستماع إليه أو مشاهدته بالفيديو."
            : "Enter a youth question about this Surah. A new Easy American English chapter by Omar & Salma will be prepared for you to listen to or watch in the video studio."}
        </p>

        {!isOnline && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#D4AF6A]/40 bg-[#F5F3EE] dark:bg-[#141B18] px-3 py-2 text-xs text-[#926C2C] dark:text-[#D4AF6A]">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {isArabic
                ? "أنت الآن في وضع بدون إنترنت — إنشاء محور جديد يحتاج إنترنت، بينما جميع محاور السور المحفوظة متاحة للاستماع والتنزيل بصيغة MP3."
                : "You are offline — creating a new topic requires internet, while all saved MP3 chapters work offline."}
            </span>
          </div>
        )}
      </div>

      <form
        onSubmit={handleGenerate}
        className="rounded-xl border border-[#E5E1D8] dark:border-[#242D28] bg-[#F5F3EE] dark:bg-[#141B18] p-5 sm:p-6 space-y-5"
      >
        <div>
          <label
            htmlFor="custom-topic-input"
            className="block text-sm font-medium text-[#18181B] dark:text-[#EAE6DD] mb-2"
          >
            {isArabic
              ? "الفكرة أو التساؤل المطلوب للمحور"
              : "Topic or Youth Question"}
          </label>
          <textarea
            id="custom-topic-input"
            rows={2}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={
              isArabic
                ? "مثال: كيف نطبّق أدب اللين في الحوار مع الأصدقاء؟"
                : "Example: How can we practice gentle advice with friends today?"
            }
            className="w-full rounded-lg border border-[#D8D3C8] dark:border-[#2C3630] bg-white dark:bg-[#0E1311] px-4 py-2.5 text-sm text-[#18181B] dark:text-[#F4F1EA]"
          />

          <div className="mt-2.5 flex flex-wrap gap-2">
            {surahData.presetTopics.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setTopic(preset)}
                className="rounded-md border border-[#E5E1D8] dark:border-[#2C3630] bg-white dark:bg-[#0E1311] px-2.5 py-1.5 text-xs text-[#4A4842] dark:text-[#B8B4AA] hover:text-[#18181B] dark:hover:text-white transition-colors text-start"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="tafsir-select"
              className="block text-xs font-medium text-[#52525B] dark:text-[#B8B4AA] mb-1.5"
            >
              {isArabic ? "مرجع التفسير الأساسي" : "Primary Tafsir Reference"}
            </label>
            <select
              id="tafsir-select"
              value={tafsirFocus}
              onChange={(e) => setTafsirFocus(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] dark:border-[#2C3630] bg-white dark:bg-[#0E1311] px-3 py-2 text-sm text-[#18181B] dark:text-[#F4F1EA]"
            >
              <option value={isArabic ? "ابن كثير والسعدي" : "Ibn Kathir and Al-Sa'di"}>
                {isArabic ? "تفسير ابن كثير والسعدي" : "Ibn Kathir & Al-Sa'di"}
              </option>
              <option value={isArabic ? "تفسير الطبري" : "Tafsir Al-Tabari"}>
                {isArabic ? "تفسير الطبري" : "Tafsir Al-Tabari"}
              </option>
              <option value={isArabic ? "تفسير القرطبي" : "Tafsir Al-Qurtubi"}>
                {isArabic ? "تفسير القرطبي" : "Tafsir Al-Qurtubi"}
              </option>
            </select>
          </div>

          <div>
            <label
              htmlFor="style-select"
              className="block text-xs font-medium text-[#52525B] dark:text-[#B8B4AA] mb-1.5"
            >
              {isArabic ? "أسلوب الحوار" : "Podcast Tone"}
            </label>
            <select
              id="style-select"
              value={styleMode}
              onChange={(e) => setStyleMode(e.target.value)}
              className="w-full rounded-lg border border-[#D8D3C8] dark:border-[#2C3630] bg-white dark:bg-[#0E1311] px-3 py-2 text-sm text-[#18181B] dark:text-[#F4F1EA]"
            >
              <option
                value={
                  isArabic
                    ? "شبابي هادئ قريب من الواقع"
                    : "Calm, relatable Easy American English"
                }
              >
                {isArabic
                  ? "شبابي هادئ قريب من الواقع"
                  : "Easy American English · Calm"}
              </option>
              <option
                value={
                  isArabic
                    ? "تدبري تربوي يركز على تزكية النفس"
                    : "Heart-softening reflection in simple English"
                }
              >
                {isArabic
                  ? "تدبري تربوي لتزكية النفس"
                  : "Practical Self-Purification"}
              </option>
            </select>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isGenerating}
            className="inline-flex items-center gap-2 rounded-lg bg-[#14532D] dark:bg-[#1E6B3B] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0F3F22] disabled:opacity-60 transition-colors"
          >
            {isGenerating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>
                  {isArabic ? "جاري إعداد المحور..." : "Preparing chapter..."}
                </span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                <span>
                  {isArabic ? "تجهيز المحور الجديد" : "Create Chapter"}
                </span>
              </>
            )}
          </button>
        </div>
      </form>

      {generatedPreview && (
        <div className="rounded-xl border border-[#14532D]/35 dark:border-[#86EFAC]/30 bg-white dark:bg-[#141A17] p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-[#926C2C] dark:text-[#D4AF6A]">
                {generatedPreview.versesRange}
              </p>
              <h3 className="mt-1 font-serif text-xl font-bold text-[#18181B] dark:text-[#F4F1EA]">
                {generatedPreview.title}
              </h3>
              <p className="mt-1 text-sm text-[#52525B] dark:text-[#B8B4AA]">
                {generatedPreview.summary}
              </p>
            </div>

            <button
              type="button"
              onClick={handleAppendToEpisode}
              className="inline-flex items-center gap-2 rounded-lg bg-[#14532D] dark:bg-[#1E6B3B] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0F3F22] whitespace-nowrap shrink-0"
            >
              <PlusCircle className="h-4 w-4" aria-hidden="true" />
              <span>
                {isArabic
                  ? "إضافة لقائمة الاستماع والمشاهدة"
                  : "Add to Podcast & Listen"}
              </span>
            </button>
          </div>

          {generatedPreview.tafsirQuote && (
            <div className="rounded-lg border border-[#E5E1D8] dark:border-[#242D28] bg-[#F5F3EE] dark:bg-[#101613] p-4">
              <p className="text-xs font-medium text-[#926C2C] dark:text-[#D4AF6A]">
                {generatedPreview.tafsirQuote.book}
              </p>
              <p className="tafsir-text mt-1 text-sm text-[#18181B] dark:text-[#EAE6DD]">
                {generatedPreview.tafsirQuote.excerpt}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
