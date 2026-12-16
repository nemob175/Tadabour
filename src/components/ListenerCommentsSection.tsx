import React, { useEffect, useRef, useState } from "react";
import {
  MessageSquare,
  Send,
  Loader2,
  Play,
  Pause,
  AlertCircle,
  Sparkles,
  Download,
} from "lucide-react";
import {
  getClosingStaticMp3Url,
  type Language,
  type LocalizedSurahData,
} from "../data/podcastData";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import {
  base64ToMp3Blob,
  cacheMp3BlobForOffline,
  isValidAudioUrlAvailable,
} from "../utils/audioResolver";

interface HostReply {
  omarReply: string;
  salmaReply: string;
  referencedVerse: string;
}

interface ListenerComment {
  id: string;
  surahId: string;
  language: Language;
  authorName: string;
  lessonTag: string;
  commentText: string;
  createdAt: string;
  hostReply?: HostReply;
}

interface ListenerCommentsSectionProps {
  language: Language;
  surahId: string;
  surahData: LocalizedSurahData;
}

const STORAGE_KEY = "athar_tadabbur_comments_v2";

export const ListenerCommentsSection: React.FC<ListenerCommentsSectionProps> = ({
  language,
  surahId,
  surahData,
}) => {
  const isArabic = language === "ar";
  const isOnline = useOnlineStatus();

  const [comments, setComments] = useState<ListenerComment[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? (JSON.parse(saved) as ListenerComment[]) : [];
    } catch {
      return [];
    }
  });

  const [authorName, setAuthorName] = useState("");
  const [lessonTag, setLessonTag] = useState(
    surahData.reflectionLessons[0] ?? ""
  );
  const [commentText, setCommentText] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyError, setReplyError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [loadingAudioId, setLoadingAudioId] = useState<string | null>(null);
  const [replyMp3Urls, setReplyMp3Urls] = useState<Record<string, string>>({});
  const [closingStaticReady, setClosingStaticReady] = useState<boolean>(false);

  const closingMp3Url = getClosingStaticMp3Url(surahId, language);

  useEffect(() => {
    let cancelled = false;
    void isValidAudioUrlAvailable(closingMp3Url).then((ok) => {
      if (!cancelled) setClosingStaticReady(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [closingMp3Url]);

  useEffect(() => {
    setLessonTag(surahData.reflectionLessons[0] ?? "");
  }, [surahId, language, surahData.reflectionLessons]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(comments));
    } catch {
      // Ignore storage error
    }
  }, [comments]);

  const visibleComments = comments.filter((c) => c.surahId === surahId);

  function handleSubmitComment(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = commentText.trim();
    if (cleaned.length < 8) {
      setFormError(
        isArabic
          ? "يُرجى كتابة تأملك أو تجربتك في جملة واضحة."
          : "Please share a short reflection (at least 8 characters)."
      );
      return;
    }

    setFormError(null);
    const newComment: ListenerComment = {
      id: `cmt-${Date.now()}`,
      surahId,
      language,
      authorName:
        authorName.trim() || (isArabic ? "مستمع كريم" : "Kind Listener"),
      lessonTag,
      commentText: cleaned,
      createdAt: new Date().toLocaleDateString(isArabic ? "ar-EG" : "en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      }),
    };

    setComments((prev) => [newComment, ...prev]);
    setCommentText("");
    setAuthorName("");
  }

  async function handleRequestHostReply(comment: ListenerComment) {
    if (!isOnline) {
      setReplyError(
        isArabic
          ? "تعقيب عمر وسلمى التفاعلي على التعليقات الجديدة يتطلب اتصالاً بالإنترنت."
          : "Generating a new host reply requires an internet connection."
      );
      return;
    }

    setReplyError(null);
    setReplyingId(comment.id);
    try {
      const response = await fetch("/api/podcast/reflect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorName: comment.authorName,
          lessonTag: comment.lessonTag,
          commentText: comment.commentText,
          language,
          surahName: surahData.name,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          data.message ||
            (isArabic ? "تعذر توليد تعقيب المقدمين." : "Failed to generate reply.")
        );
      }

      setComments((prev) =>
        prev.map((c) =>
          c.id === comment.id ? { ...c, hostReply: data as HostReply } : c
        )
      );
    } catch (err) {
      setReplyError(
        err instanceof Error
          ? err.message
          : isArabic
          ? "حدث خطأ أثناء طلب التعقيب."
          : "Error requesting reply."
      );
    } finally {
      setReplyingId(null);
    }
  }

  async function handlePlayStaticClosing() {
    const audio = audioRef.current;
    if (!audio) return;

    if (playingAudioId === "closing-question") {
      audio.pause();
      setPlayingAudioId(null);
      return;
    }

    setReplyError(null);
    const ok = await isValidAudioUrlAvailable(closingMp3Url);
    if (ok) {
      setClosingStaticReady(true);
      try {
        audio.src = closingMp3Url;
        audio.onended = () => setPlayingAudioId(null);
        await audio.play();
        setPlayingAudioId("closing-question");
        return;
      } catch {
        // Fallback below
      }
    }

    await handlePlayDualSpeech(
      "closing-question",
      [
        { speaker: "سلمى", text: surahData.closingQuestionTitle },
        { speaker: "عمر", text: surahData.closingQuestionPrompt },
      ],
      closingMp3Url
    );
  }

  async function handlePlayDualSpeech(
    id: string,
    turns: Array<{ speaker: "عمر" | "سلمى"; text: string }>,
    cacheUnderUrl?: string
  ) {
    const audio = audioRef.current;
    if (!audio) return;

    if (playingAudioId === id) {
      audio.pause();
      setPlayingAudioId(null);
      return;
    }

    const cachedUrl = replyMp3Urls[id];
    if (cachedUrl) {
      audio.src = cachedUrl;
      audio.onended = () => setPlayingAudioId(null);
      await audio.play();
      setPlayingAudioId(id);
      return;
    }

    if (!isOnline) {
      setReplyError(
        isArabic
          ? "تحويل هذا المقطع إلى صوت يتطلب اتصالاً بالإنترنت أول مرة."
          : "Preparing this audio requires an internet connection once."
      );
      return;
    }

    setLoadingAudioId(id);
    setReplyError(null);
    try {
      const response = await fetch("/api/podcast/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ turns, language }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(
          data.message ||
            (isArabic ? "تعذر تشغيل الصوت." : "Failed to play audio.")
        );
      }

      const blob = base64ToMp3Blob(
        data.audioBase64,
        data.mimeType || "audio/mpeg"
      );
      if (cacheUnderUrl) {
        await cacheMp3BlobForOffline(cacheUnderUrl, blob);
        setClosingStaticReady(true);
      }
      const url = URL.createObjectURL(blob);
      setReplyMp3Urls((prev) => ({ ...prev, [id]: url }));
      audio.src = url;
      audio.onended = () => setPlayingAudioId(null);
      await audio.play();
      setPlayingAudioId(id);
    } catch (err) {
      setReplyError(
        err instanceof Error
          ? err.message
          : isArabic
          ? "تعذر تشغيل الصوت."
          : "Audio error."
      );
    } finally {
      setLoadingAudioId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 lg:py-10">
      <audio ref={audioRef} className="hidden" />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-[#14532D]/30 dark:border-[#86EFAC]/25 bg-[#EFF5F1] dark:bg-[#141F19] p-5 sm:p-6">
            <span className="text-xs font-medium text-[#14532D] dark:text-[#86EFAC]">
              {isArabic
                ? "السؤال التدبري الختامي للمستمعين"
                : "Closing Reflection Question"}
            </span>

            <h2 className="mt-2 font-serif text-xl sm:text-2xl font-bold text-[#18181B] dark:text-[#F4F1EA] leading-snug">
              {surahData.closingQuestionTitle}
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#3F3F46] dark:text-[#C4C0B6]">
              {surahData.closingQuestionPrompt}
            </p>

            {/* Simple Compact Offline Audio & MP3 Download Bar */}
            <div className="mt-4 flex items-center justify-between gap-2 rounded-lg border border-[#14532D]/20 bg-white/80 dark:bg-[#0E1311]/70 px-3 py-2">
              <button
                type="button"
                onClick={() => void handlePlayStaticClosing()}
                className="inline-flex items-center gap-2 text-xs font-semibold text-[#14532D] dark:text-[#86EFAC]"
              >
                {playingAudioId === "closing-question" ? (
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                )}
                <span>
                  {playingAudioId === "closing-question"
                    ? isArabic
                      ? "إيقاف السؤال الصوتي"
                      : "Pause Question"
                    : isArabic
                    ? "استمع للسؤال (يعمل بدون إنترنت)"
                    : "Listen to Question (Offline)"}
                </span>
              </button>

              {(closingStaticReady || replyMp3Urls["closing-question"]) && (
                <a
                  href={replyMp3Urls["closing-question"] || closingMp3Url}
                  download={`athar-closing-${surahId}-${language}.mp3`}
                  className="inline-flex items-center gap-1 rounded-md border border-[#14532D]/25 px-2 py-1 text-[11px] font-semibold text-[#14532D] dark:text-[#86EFAC] hover:bg-[#14532D] hover:text-white transition-colors"
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  <span>MP3</span>
                </a>
              )}
            </div>
          </div>

          <form
            onSubmit={handleSubmitComment}
            className="rounded-xl border border-[#E5E1D8] dark:border-[#242D28] bg-[#F5F3EE] dark:bg-[#141B18] p-5 space-y-4"
          >
            <h3 className="text-base font-bold text-[#18181B] dark:text-[#F4F1EA]">
              {isArabic
                ? "شارك برأيك وتجربتك في التعليقات"
                : "Share Your Experience & Thoughts"}
            </h3>

            <div>
              <label
                htmlFor="listener-name"
                className="block text-xs font-medium text-[#52525B] dark:text-[#B8B4AA] mb-1.5"
              >
                {isArabic ? "الاسم (اختياري)" : "Name (Optional)"}
              </label>
              <input
                id="listener-name"
                type="text"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder={isArabic ? "مثال: عبد الله" : "e.g. Abdullah"}
                className="w-full rounded-lg border border-[#D8D3C8] dark:border-[#2C3630] bg-white dark:bg-[#0E1311] px-3.5 py-2 text-sm text-[#18181B] dark:text-[#F4F1EA]"
              />
            </div>

            <div>
              <label
                htmlFor="listener-lesson"
                className="block text-xs font-medium text-[#52525B] dark:text-[#B8B4AA] mb-1.5"
              >
                {isArabic ? "الوقفة المرتبطة بمشاركتك" : "Lesson Focus"}
              </label>
              <select
                id="listener-lesson"
                value={lessonTag}
                onChange={(e) => setLessonTag(e.target.value)}
                className="w-full rounded-lg border border-[#D8D3C8] dark:border-[#2C3630] bg-white dark:bg-[#0E1311] px-3.5 py-2 text-sm text-[#18181B] dark:text-[#F4F1EA]"
              >
                {surahData.reflectionLessons.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="listener-comment"
                className="block text-xs font-medium text-[#52525B] dark:text-[#B8B4AA] mb-1.5"
              >
                {isArabic ? "تأملك أو تجربتك" : "Your Reflection"}
              </label>
              <textarea
                id="listener-comment"
                rows={4}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder={
                  isArabic
                    ? "اكتب تجربتك مع الآية..."
                    : "Write your experience or reflection..."
                }
                className="w-full rounded-lg border border-[#D8D3C8] dark:border-[#2C3630] bg-white dark:bg-[#0E1311] px-3.5 py-2.5 text-sm text-[#18181B] dark:text-[#F4F1EA]"
              />
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
              >
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{formError}</span>
              </div>
            )}

            <button
              type="submit"
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#14532D] dark:bg-[#1E6B3B] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0F3F22] transition-colors"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>{isArabic ? "نشر المشاركة" : "Post Reflection"}</span>
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between gap-4 border-b border-[#E5E1D8] dark:border-[#242D28] pb-3">
            <h3 className="font-serif text-xl font-bold text-[#18181B] dark:text-[#F4F1EA]">
              {isArabic
                ? `تأملات المستمعين · ${surahData.name}`
                : `Listener Reflections · ${surahData.name}`}
            </h3>
            <span className="text-xs text-[#6B675E] dark:text-[#9CA3AF] tabular-nums">
              {visibleComments.length}
            </span>
          </div>

          {replyError && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/10 px-3 py-2 text-xs text-[#991B1B] dark:text-[#FCA5A5]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{replyError}</span>
            </div>
          )}

          {visibleComments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D8D3C8] dark:border-[#2C3630] bg-[#F5F3EE]/60 dark:bg-[#141B18]/60 p-8 text-center">
              <MessageSquare
                className="mx-auto h-8 w-8 text-[#926C2C] dark:text-[#D4AF6A]"
                aria-hidden="true"
              />
              <p className="mt-3 text-base font-semibold text-[#18181B] dark:text-[#F4F1EA]">
                {isArabic
                  ? "كن أول من يشارك بتجربته في هذه السورة"
                  : "Be the first to share a reflection on this Surah"}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {visibleComments.map((comment) => {
                const isRequestingReply = replyingId === comment.id;
                const replyAudioKey = `reply:${comment.id}`;
                const isReplyPlaying = playingAudioId === replyAudioKey;
                const isReplyLoading = loadingAudioId === replyAudioKey;

                return (
                  <article
                    key={comment.id}
                    className="rounded-xl border border-[#E5E1D8] dark:border-[#242D28] bg-white dark:bg-[#141A17] p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-[#18181B] dark:text-[#F4F1EA]">
                          {comment.authorName}
                        </span>
                        <span aria-hidden="true" className="text-[#A1A1AA]">
                          ·
                        </span>
                        <span className="text-[#926C2C] dark:text-[#D4AF6A] font-medium">
                          {comment.lessonTag}
                        </span>
                      </div>
                      <span className="text-[#6B675E] dark:text-[#9CA3AF]">
                        {comment.createdAt}
                      </span>
                    </div>

                    <p className="text-sm sm:text-base leading-relaxed text-[#27272A] dark:text-[#E4E0D8]">
                      {comment.commentText}
                    </p>

                    {!comment.hostReply ? (
                      <div className="pt-2 border-t border-[#E5E1D8]/70 dark:border-[#242D28]">
                        <button
                          type="button"
                          disabled={isRequestingReply}
                          onClick={() => void handleRequestHostReply(comment)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14532D] dark:text-[#86EFAC] hover:underline disabled:opacity-60"
                        >
                          {isRequestingReply ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              <span>
                                {isArabic
                                  ? "جاري إعداد التعقيب..."
                                  : "Preparing host reply..."}
                              </span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {isArabic
                                  ? "اطلب تعقيب عمر وسلمى على مشاركتك"
                                  : "Get Omar & Salma's Reflection"}
                              </span>
                            </>
                          )}
                        </button>
                      </div>
                    ) : (
                      <div className="mt-3 rounded-lg border border-[#E5E1D8] dark:border-[#242D28] bg-[#F5F3EE] dark:bg-[#101613] p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#14532D] dark:text-[#86EFAC]">
                            {comment.hostReply.referencedVerse}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={isReplyLoading}
                              onClick={() =>
                                void handlePlayDualSpeech(replyAudioKey, [
                                  { speaker: "عمر", text: comment.hostReply!.omarReply },
                                  { speaker: "سلمى", text: comment.hostReply!.salmaReply },
                                ])
                              }
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#14532D] dark:text-[#86EFAC] hover:underline"
                            >
                              {isReplyLoading ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : isReplyPlaying ? (
                                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                              ) : (
                                <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                              )}
                              <span>
                                {isReplyPlaying
                                  ? isArabic
                                    ? "إيقاف"
                                    : "Stop"
                                  : isArabic
                                  ? "استمع للتعقيب"
                                  : "Listen to Reply"}
                              </span>
                            </button>

                            {replyMp3Urls[replyAudioKey] && (
                              <a
                                href={replyMp3Urls[replyAudioKey]}
                                download={`athar-reply-${comment.id}.mp3`}
                                className="inline-flex items-center gap-1 rounded border border-[#14532D]/30 px-1.5 py-0.5 text-[11px] font-semibold text-[#14532D] dark:text-[#86EFAC]"
                              >
                                <Download className="h-3 w-3" aria-hidden="true" />
                                <span>MP3</span>
                              </a>
                            )}
                          </div>
                        </div>

                        <p className="text-xs sm:text-sm leading-relaxed text-[#27272A] dark:text-[#EAE6DD]">
                          <strong className="text-[#14532D] dark:text-[#86EFAC]">
                            {isArabic ? "عمر:" : "Omar:"}
                          </strong>{" "}
                          {comment.hostReply.omarReply}
                        </p>
                        <p className="text-xs sm:text-sm leading-relaxed text-[#27272A] dark:text-[#EAE6DD]">
                          <strong className="text-[#926C2C] dark:text-[#E2C07D]">
                            {isArabic ? "سلمى:" : "Salma:"}
                          </strong>{" "}
                          {comment.hostReply.salmaReply}
                        </p>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
