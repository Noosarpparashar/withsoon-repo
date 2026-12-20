"use client";

import Link from "next/link";
import SparkMapReduceAnswer from "./SparkMapReduceAnswer";
import SparkPerformanceAnswer from "./SparkPerformanceAnswer";
import SparkArchitectureAnswer from "./SparkArchitectureAnswer";
import SparkResponsibilitiesAnswer from "./SparkResponsibilitiesAnswer";
import SparkComponentLocationsAnswer from "./SparkComponentLocationsAnswer";
import FormattedSparkAnswer from "./FormattedSparkAnswer";
import driverFailureContent from "@/lib/sparkDriverFailureAnswer.json";
import sparkSubmitContent from "@/lib/sparkSubmitAnswer.json";
import sparkRddContent from "@/lib/sparkRddAnswer.json";
import sparkRddPropertiesContent from "@/lib/sparkRddPropertiesAnswer.json";
import sparkAbstractionsContent from "@/lib/sparkAbstractionsAnswer.json";
import sparkAbstractionUseCasesContent from "@/lib/sparkAbstractionUseCasesAnswer.json";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { InterviewAnswer, InterviewAnswerCodeBlock } from "@/lib/interviewAnswers";
import type { InterviewQuestion } from "@/lib/interviewQuestionBank";

type QuestionGroup = {
  main: string;
  heading?: string;
  context?: string[];
  answerCoverage?: string[];
  followUps: InterviewQuestion[];
};

const desktopQuery = "(min-width: 64rem)";

function subscribeToDesktopViewport(onChange: () => void) {
  const query = window.matchMedia(desktopQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function getDesktopViewport() {
  return window.matchMedia(desktopQuery).matches;
}

function getServerDesktopViewport() {
  return true;
}

function groupQuestions(questions: InterviewQuestion[]) {
  return questions.reduce<QuestionGroup[]>((groups, item) => {
    if (item.depth === 0 || groups.length === 0) {
      groups.push({ main: item.question, heading: item.heading, context: item.context, answerCoverage: item.answerCoverage, followUps: [] });
    } else {
      groups[groups.length - 1].followUps.push(item);
    }
    return groups;
  }, []);
}

function DisclosureChevron({ expanded }: { expanded: boolean }) {
  return <span className={`inline-block text-base leading-none transition-transform motion-reduce:transition-none ${expanded ? "rotate-90" : ""}`} aria-hidden="true">›</span>;
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" strokeLinecap="round" />
    </svg>
  );
}

function AnswerIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d="M8 9h8M8 13h5m8-1a9 9 0 1 1-4.2-7.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m17 3.5 2.2.4.4 2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AnswerCodeBlock({ block }: { block: InterviewAnswerCodeBlock }) {
  const [copied, setCopied] = useState(false);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(block.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-xl border border-[#404040] bg-[#171717] shadow-[0_8px_22px_rgba(0,0,0,.10)]">
      <div className="flex items-center justify-between gap-3 border-b border-[#404040] bg-[#262626] px-4 py-2.5">
        <div className="min-w-0">
          <h3 className="truncate text-[11px] font-black text-white">{block.title}</h3>
          <p className="mt-0.5 font-mono text-[9px] font-bold uppercase tracking-[.12em] text-[#a3a3a3]">{block.language}</p>
        </div>
        <button
          type="button"
          onClick={copyCode}
          className="shrink-0 rounded-md border border-[#525252] bg-[#171717] px-2.5 py-1.5 text-[9px] font-black uppercase tracking-[.1em] text-[#e5e5e5] transition hover:border-[#a3a3a3] hover:bg-[#303030] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          aria-label={`Copy ${block.title}`}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-[12px] leading-6 text-[#f5f5f5] [tab-size:2]">
        <code>{block.code}</code>
      </pre>
    </section>
  );
}

const AnswerView = memo(function AnswerView({ question, answer }: { question: string; answer: InterviewAnswer }) {
  if (answer.formattedContent) return <FormattedSparkAnswer content={answer.formattedContent} />;
  if (question === "When would you use each one?") return <FormattedSparkAnswer content={sparkAbstractionUseCasesContent} />;
  if (question === "What are the differences among RDDs, DataFrames, and Datasets?") return <FormattedSparkAnswer content={sparkAbstractionsContent} />;
  if (question === "What are the key properties of an RDD?") return <FormattedSparkAnswer content={sparkRddPropertiesContent} />;
  if (question === "What is an RDD?") return <FormattedSparkAnswer content={sparkRddContent} />;
  if (question === "What happens internally when you call spark-submit?") return <FormattedSparkAnswer content={sparkSubmitContent} />;
  if (question === "What happens if the Driver fails?") return <FormattedSparkAnswer content={driverFailureContent} />;
  if (question === "Where does each Spark component run?") return <SparkComponentLocationsAnswer />;
  if (question === "What are the responsibilities of the Driver, Executors, and Cluster Manager?") return <SparkResponsibilitiesAnswer />;
  if (question === "What is Spark's architecture?") return <SparkArchitectureAnswer />;
  if (question === "Why is Spark faster than Hadoop MapReduce?") return <SparkPerformanceAnswer />;
  if (question === "How is Spark different from Hadoop MapReduce?") return <SparkMapReduceAnswer />;
  if (question === "What is Apache Spark?") return (
    <article className="overflow-hidden bg-white">
      <header className="bg-[#171717] px-5 py-8 text-white sm:px-7">
        <h2 className="text-2xl font-black tracking-tight sm:text-3xl">{question}</h2>
      </header>
      <div className="space-y-8 px-5 py-6 sm:px-7 sm:py-8">
        <section aria-label="Overview" className="space-y-3">
          <p className="text-[15px] font-medium leading-7 text-neutral-800">{answer.summary}</p>
          {answer.paragraphs?.map((paragraph) => <p key={paragraph} className="text-sm leading-6 text-neutral-600">{paragraph}</p>)}
        </section>
        {answer.sections?.map((section) => (
          <section key={section.heading}>
            <h3 className="mb-4 text-xs font-bold uppercase tracking-[.14em] text-neutral-500">{section.heading}</h3>
            <ul className="grid gap-3 sm:grid-cols-2">
              {section.points?.map((point, index) => {
                const separator = point.indexOf(":");
                return (
                  <li key={point} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
                    <span className="mb-3 inline-flex h-6 w-6 items-center justify-center rounded-md bg-white font-mono text-[10px] font-bold text-neutral-500 ring-1 ring-neutral-200" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                    <h4 className="text-sm font-bold text-neutral-900">{point.slice(0, separator)}</h4>
                    <p className="mt-1.5 text-[13px] leading-6 text-neutral-600">{point.slice(separator + 1).trim()}</p>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-5 sm:p-6">
          <h3 className="mb-3 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.13em] text-amber-900"><AnswerIcon />Interview-ready answer</h3>
          <blockquote className="border-l-2 border-amber-400 pl-4 text-sm leading-7 text-neutral-800">{answer.takeaway}</blockquote>
        </section>
      </div>
    </article>
  );
  return (
    <div>
      <div className="border-b border-[#d4d4d4] bg-[#171717] px-5 py-5 text-white sm:px-6">
        <div className="mb-3 flex items-center gap-2 text-[10px] font-black uppercase tracking-[.18em] text-[#d4d4d4]">
          <AnswerIcon />
          Interview-ready answer
        </div>
        <h2 className="text-lg font-black leading-7 tracking-[-.025em] sm:text-xl">{question}</h2>
      </div>

      <div className="space-y-6 px-5 py-5 sm:px-6 sm:py-6">
        <p className="text-sm font-medium leading-6 text-[#303030]">{answer.summary}</p>

        {answer.codeBlocks?.map((block) => (
          <AnswerCodeBlock key={`${block.title}-${block.language}`} block={block} />
        ))}

        {answer.paragraphs?.map((paragraph) => (
          <p key={paragraph} className="text-sm leading-6 text-[#404040]">{paragraph}</p>
        ))}

        {answer.sections?.map((section) => (
          <section key={section.heading}>
            <h3 className="mb-2.5 text-[11px] font-black uppercase tracking-[.13em] text-[#525252]">{section.heading}</h3>
            {section.body ? <p className="text-sm leading-6 text-[#404040]">{section.body}</p> : null}
            {section.points ? (
              <ul className="space-y-2.5">
                {section.points.map((point) => (
                  <li key={point} className="flex gap-3 text-[13px] leading-[1.55] text-[#404040]">
                    <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#525252]" aria-hidden="true" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}

        {answer.diagrams?.map((diagram) => (
          <figure key={diagram.title} className="rounded-xl border border-[#d4d4d4] bg-[#fafafa] p-4 sm:p-5">
            <figcaption className="mb-4 text-[10px] font-black uppercase tracking-[.14em] text-[#404040]">
              {diagram.title}
            </figcaption>
            {diagram.relationships?.length ? (
              <div className="space-y-2">
                {diagram.relationships.map((relationship) => (
                  <div
                    key={`${diagram.title}-${relationship.from}-${relationship.to}-${relationship.label}`}
                    className="grid grid-cols-[minmax(0,1fr)_36px_minmax(0,1fr)] items-center gap-2 rounded-lg border border-[#d4d4d4] bg-white p-2.5 shadow-[0_3px_10px_rgba(0,0,0,.04)] sm:grid-cols-[minmax(150px,1fr)_minmax(150px,1.25fr)_40px_minmax(150px,1fr)] sm:px-3"
                  >
                    <div className="col-start-1 row-start-1 rounded-md bg-[#f5f5f5] px-3 py-2 text-center text-[11px] font-black text-[#171717]">
                      {relationship.from}
                    </div>
                    <div className="col-span-3 col-start-1 row-start-2 text-center text-[10px] font-semibold leading-4 text-[#525252] sm:col-span-1 sm:col-start-2 sm:row-start-1">
                      {relationship.label}
                    </div>
                    <div className="col-start-2 row-start-1 text-center text-base font-black text-[#737373] sm:col-start-3" aria-hidden="true">
                      {relationship.direction === "both" ? "↔" : "→"}
                    </div>
                    <div className="col-start-3 row-start-1 rounded-md bg-[#f5f5f5] px-3 py-2 text-center text-[11px] font-black text-[#171717] sm:col-start-4">
                      {relationship.to}
                    </div>
                  </div>
                ))}
              </div>
            ) : diagram.steps?.length ? (
              <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:items-center sm:gap-1.5">
                {(diagram.steps ?? []).map((step, index) => (
                  <div key={`${diagram.title}-${step.label}`} className="contents">
                    <div className="min-w-0 flex-1 rounded-lg border border-[#d4d4d4] bg-white px-3 py-3 text-center shadow-[0_3px_10px_rgba(0,0,0,.04)]">
                      <div className="text-[11px] font-black text-[#171717]">{step.label}</div>
                      <div className="mt-1 text-[10px] leading-4 text-[#737373]">{step.detail}</div>
                    </div>
                    {index < (diagram.steps?.length ?? 0) - 1 ? (
                      <span className="self-center text-base font-black text-[#737373]" aria-hidden="true">
                        <span className="sm:hidden">↓</span>
                        <span className="hidden sm:inline">→</span>
                      </span>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : null}
            {diagram.note ? <p className="mt-3 text-[10px] font-semibold leading-4 text-[#737373]">{diagram.note}</p> : null}
          </figure>
        ))}

        {answer.example ? (
          <section className="rounded-xl border border-[#d4d4d4] bg-[#f5f5f5] p-4">
            <h3 className="mb-1.5 text-[10px] font-black uppercase tracking-[.14em] text-[#404040]">Production example</h3>
            <p className="text-[13px] leading-[1.6] text-[#404040]">{answer.example}</p>
          </section>
        ) : null}

        {answer.takeaway ? (
          <section className="border-l-[3px] border-[#171717] pl-4">
            <h3 className="mb-1 text-[10px] font-black uppercase tracking-[.14em] text-[#737373]">Strong closing line</h3>
            <p className="text-[13px] font-bold leading-[1.6] text-[#262626]">{answer.takeaway}</p>
          </section>
        ) : null}
      </div>
    </div>
  );
});

function PendingAnswer({ question }: { question: string }) {
  return (
    <article className="overflow-hidden bg-white">
      <header className="bg-neutral-900 px-5 py-8 text-white sm:px-7">
        <h2 className="text-2xl font-black leading-tight tracking-tight sm:text-3xl">{question}</h2>
      </header>
      <div className="px-5 py-8 sm:px-7">
        <h3 className="text-base font-bold text-neutral-900">Answer not added yet</h3>
        <p className="mt-3 text-sm leading-7 text-neutral-600">A detailed answer for this question is not available yet. You can continue browsing and selecting other questions.</p>
      </div>
    </article>
  );
}

export default function InterviewTopicQuestions({
  title,
  questions,
  answers,
  flatQuestionList = false,
  showSectionHeadings = !flatQuestionList,
  numberFollowUps = false,
}: {
  title: string;
  questions: InterviewQuestion[];
  answers?: Record<string, InterviewAnswer>;
  flatQuestionList?: boolean;
  showSectionHeadings?: boolean;
  numberFollowUps?: boolean;
}) {
  const isDesktop = useSyncExternalStore(subscribeToDesktopViewport, getDesktopViewport, getServerDesktopViewport);
  const [query, setQuery] = useState("");
  const [selectedQuestion, setSelectedQuestion] = useState(() =>
    questions.find((item) => answers?.[item.question])?.question ?? questions[0]?.question ?? "",
  );
  const [mobileAnswerOpen, setMobileAnswerOpen] = useState(false);
  const groupedQuestions = useMemo(() => groupQuestions(questions), [questions]);
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const isSearching = Boolean(query.trim());

  const toggleGroupDetails = (question: string) => {
    setExpandedGroups((previous) => {
      const next = new Set(previous);
      if (next.has(question)) next.delete(question);
      else next.add(question);
      return next;
    });
  };

  const filteredGroups = useMemo(() => {
    const searchTerm = query.trim().toLocaleLowerCase();
    if (!searchTerm) return groupedQuestions;

    return groupedQuestions.flatMap((group) => {
      if ([group.main, group.heading, ...(group.context ?? [])].some((text) => text?.toLocaleLowerCase().includes(searchTerm))) return [group];
      if (group.answerCoverage?.some((point) => point.toLocaleLowerCase().includes(searchTerm))) return [group];
      const matchingFollowUps = group.followUps.filter(({ question, heading }) =>
        question.toLocaleLowerCase().includes(searchTerm) || heading?.toLocaleLowerCase().includes(searchTerm),
      );
      return matchingFollowUps.length > 0 ? [{ ...group, followUps: matchingFollowUps }] : [];
    });
  }, [groupedQuestions, query]);

  const selectedAnswer = answers?.[selectedQuestion];
  const answerPanelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (answerPanelRef.current) answerPanelRef.current.scrollTop = 0;
  }, [selectedQuestion]);

  useEffect(() => {
    if (!mobileAnswerOpen || isDesktop) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = previousOverflow; };
  }, [mobileAnswerOpen, isDesktop]);

  const activateAnswer = (question: string, openOnMobile = false) => {
    setSelectedQuestion(question);
    if (openOnMobile && !isDesktop) setMobileAnswerOpen(true);
  };

  return (
    <>
      <div className="overflow-clip rounded-2xl border border-[#d4d4d4] bg-[#f1f1f1] shadow-[0_18px_50px_rgba(0,0,0,.07)] lg:flex lg:min-h-0 lg:flex-col">
        <div className="sticky top-[var(--site-nav-height)] z-30 border-b border-[#d4d4d4] bg-white p-4 shadow-[0_8px_24px_rgba(0,0,0,.08)] sm:px-5 sm:py-5 lg:static lg:shrink-0">
          <div className="flex items-center gap-3">
            <Link
              href="/#interview-question-bank"
              className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#d4d4d4] bg-[#fafafa] px-3 py-1.5 text-[11px] font-extrabold text-[#404040] transition hover:border-[#a3a3a3] hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#525252]"
            >
              <span aria-hidden="true">←</span>
              Go back
            </Link>
            <h1 className="min-w-0 text-xl font-black tracking-[-.04em] text-[#171717] sm:text-3xl">
              {title} Interview Questions
            </h1>
          </div>
          <label className="relative mt-4 block">
            <span className="sr-only">Search within {title}</span>
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#525252]" aria-hidden="true"><SearchIcon /></span>
            <input
              type="text"
              role="searchbox"
              enterKeyHint="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${title}`}
              disabled={questions.length === 0}
              className="h-11 w-full rounded-xl border border-[#d4d4d4] bg-[#fafafa] pl-10 pr-10 text-xs font-medium text-[#171717] outline-none transition placeholder:text-[#737373] focus:border-[#525252] focus:bg-white focus:ring-2 focus:ring-[#d4d4d4] disabled:cursor-not-allowed disabled:bg-[#f1f1f1] disabled:text-[#737373]"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-sm font-bold text-[#525252] hover:bg-[#e5e5e5] hover:text-[#171717] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#525252]"
                aria-label="Clear question search"
              >
                ×
              </button>
            ) : null}
          </label>
          {questions.length > 0 ? (
            <p className="mt-3 flex items-center gap-2 text-[10px] font-bold text-[#525252]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#525252]" aria-hidden="true" />
              Select any question to view its answer or availability · Tap on mobile
            </p>
          ) : null}
        </div>

        <div
          role="region"
          aria-label="Scrollable question list"
          tabIndex={0}
          className="p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#525252] sm:p-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-y-contain lg:[scrollbar-gutter:stable]"
        >
          {questions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#a3a3a3] bg-white px-6 py-14 text-center">
              <p className="text-sm font-extrabold text-[#262626]">Questions will be added here.</p>
            </div>
          ) : filteredGroups.length > 0 ? (
            <ol className="grid items-start gap-3" aria-label={`${title} questions`}>
              {filteredGroups.map((group, index) => {
                const originalGroup = groupedQuestions.find(({ main }) => main === group.main);
                const mainIsActive = selectedQuestion === group.main;
                const mainHasAnswer = Boolean(answers?.[group.main]);
                const questionNumber = flatQuestionList ? groupedQuestions.findIndex(({ main }) => main === group.main) + 1 : index + 1;
                const hasFollowUpToggle = flatQuestionList && group.followUps.length > 0;
                const followUpsExpanded = !hasFollowUpToggle || isSearching || expandedGroups.has(group.main);
                const followUpsId = hasFollowUpToggle ? `interview-follow-ups-${questionNumber}` : undefined;
                const coverageExpanded = isSearching || expandedGroups.has(group.main);
                const coverageId = `interview-answer-coverage-${questionNumber}`;

                return (
                  <li
                    key={`${group.main}-${index}`}
                    className={`overflow-hidden rounded-xl border bg-white shadow-[0_5px_16px_rgba(72,91,108,.05)] transition ${
                      mainIsActive ? "border-[#171717] ring-2 ring-[#d4d4d4]" : "border-[#d4d4d4]"
                    }`}
                  >
                    {showSectionHeadings && group.heading && group.heading !== filteredGroups[index - 1]?.heading ? (
                      <h2 className="border-b border-[#e5e5e5] bg-[#fafafa] px-4 py-3 text-xs font-bold text-[#404040] sm:px-5">{group.heading}</h2>
                    ) : null}
                    <button
                      type="button"
                      onFocus={() => activateAnswer(group.main)}
                      onClick={() => activateAnswer(group.main, true)}
                      className="flex w-full cursor-pointer gap-3 px-4 py-4 text-left hover:bg-[#f5f5f5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#171717] sm:px-5"
                      aria-pressed={mainIsActive}
                    >
                      <span className="flex h-7 min-w-7 items-center justify-center rounded-lg bg-[#171717] font-mono text-[9px] font-black text-white" aria-hidden="true">
                        {String(questionNumber).padStart(2, "0")}
                      </span>
                      <span className="flex-1 pt-0.5 text-sm font-bold leading-6 text-[#262626]">{group.main}</span>
                      <span className="mt-1 hidden self-start whitespace-nowrap rounded-md bg-[#f1f1f1] px-2 py-1 text-[8px] font-black uppercase tracking-[.1em] text-[#404040] sm:inline">{mainHasAnswer ? "Answer" : "Answer pending"}</span>
                    </button>

                    {group.context ? (
                      <div className="space-y-2 border-t border-[#e5e5e5] px-4 py-4 text-sm leading-6 text-[#404040] sm:px-5">
                        {group.context.map((line) => <p key={line}>{line}</p>)}
                      </div>
                    ) : null}

                    {hasFollowUpToggle && !isSearching ? (
                      <button type="button" aria-expanded={followUpsExpanded} aria-controls={followUpsId} aria-label={`Follow-up questions for question ${questionNumber}`} onClick={() => toggleGroupDetails(group.main)} className="flex min-h-10 w-full items-center justify-between gap-3 border-t border-[#e5e5e5] bg-[#fafafa] px-4 py-2 text-left text-xs font-bold text-[#404040] hover:bg-[#f1f1f1] focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-[#171717] sm:px-5">
                        <span>Follow-up questions ({group.followUps.length})</span>
                        <DisclosureChevron expanded={followUpsExpanded} />
                      </button>
                    ) : null}
                    {group.answerCoverage?.length ? (
                      <>
                        <button type="button" aria-expanded={coverageExpanded} aria-controls={coverageId} aria-label={`Answer coverage for question ${questionNumber}`} onClick={() => toggleGroupDetails(group.main)} className="flex min-h-10 w-full items-center justify-between gap-3 border-t border-[#e5e5e5] bg-[#fafafa] px-4 py-2 text-left text-xs font-bold text-[#404040] hover:bg-[#f1f1f1] focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-[#171717] sm:px-5">
                          <span>The answer also cover below points</span>
                          <DisclosureChevron expanded={coverageExpanded} />
                        </button>
                        <ul id={coverageId} hidden={!coverageExpanded} aria-label={`Points covered by question ${questionNumber}`} className="list-disc space-y-2 border-t border-[#e5e5e5] bg-[#fafafa] py-4 pl-9 pr-5 text-[13px] leading-6 text-[#525252] sm:pl-10 sm:text-sm">
                          {coverageExpanded ? group.answerCoverage.map((point, pointIndex) => <li key={`${pointIndex}-${point}`}>{point}</li>) : null}
                        </ul>
                      </>
                    ) : null}
                    {group.followUps.length > 0 ? (
                      <ul id={followUpsId} hidden={!followUpsExpanded} className="border-t border-[#e5e5e5] bg-[#fafafa] px-3 py-3 sm:px-4" aria-label="Follow-up questions">
                        {followUpsExpanded ? group.followUps.map(({ question: followUp, heading }, followUpIndex) => {
                          const followUpIsActive = selectedQuestion === followUp;
                          const followUpNumber = (originalGroup?.followUps.findIndex(({ question }) => question === followUp) ?? followUpIndex) + 1;

                          return (
                            <li key={`${followUp}-${followUpIndex}`}>
                              {showSectionHeadings && heading && heading !== group.followUps[followUpIndex - 1]?.heading ? (
                                <h3 className="pb-2 pl-4 pt-3 text-xs font-bold text-[#404040]">{heading}</h3>
                              ) : null}
                              <button
                                type="button"
                                onFocus={() => activateAnswer(followUp)}
                                onClick={() => activateAnswer(followUp, true)}
                                className={`relative flex w-full gap-2.5 border-l-2 py-3 pl-4 pr-2 text-left text-[13px] leading-6 transition sm:text-sm before:absolute before:-left-[3px] before:top-[19px] before:h-1 before:w-1 before:rounded-full ${
                                  followUpIsActive
                                    ? "border-[#171717] bg-[#eeeeee] font-bold text-[#262626] before:bg-[#171717]"
                                    : "border-[#a3a3a3] text-[#525252] before:bg-[#737373] hover:bg-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#171717]"
                                }`}
                                aria-pressed={followUpIsActive}
                              >
                                <span className="mt-[2px] shrink-0 font-mono text-[9px] font-black uppercase tracking-[.1em] text-[#525252]">{numberFollowUps ? `${questionNumber}.${followUpNumber}` : "Follow-up"}</span>
                                <span>{followUp}</span>
                              </button>
                            </li>
                          );
                        }) : null}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          ) : (
            <div className="rounded-xl border border-dashed border-[#a3a3a3] bg-white px-6 py-12 text-center">
              <p className="text-sm font-bold text-[#262626]">No questions match “{query}”.</p>
              <button type="button" onClick={() => setQuery("")} className="mt-3 text-xs font-bold text-[#525252] underline underline-offset-4 hover:text-[#171717]">Clear the search</button>
            </div>
          )}
        </div>
      </div>

      {selectedQuestion && isDesktop ? (
        <aside
          ref={answerPanelRef}
          id="interview-answer-panel"
          className="interview-answer-scroll hidden min-h-0 overflow-y-auto overscroll-y-contain rounded-2xl border border-[#d4d4d4] bg-white shadow-[0_22px_60px_rgba(0,0,0,.10)] [scrollbar-gutter:stable] lg:block"
          aria-live="polite"
          aria-label={`Answer to ${selectedQuestion}`}
          tabIndex={0}
        >
          {selectedAnswer ? <AnswerView question={selectedQuestion} answer={selectedAnswer} /> : <PendingAnswer question={selectedQuestion} />}
        </aside>
      ) : (
        <div className="hidden lg:block" aria-hidden="true" data-answer-column />
      )}

      {mobileAnswerOpen && selectedQuestion && !isDesktop ? (
        <div className="fixed inset-0 z-[70] flex items-end bg-[#171717]/45 p-2 lg:hidden" role="dialog" aria-modal="true" aria-label={`Answer to ${selectedQuestion}`}>
          <div className="interview-answer-scroll max-h-[88dvh] w-full overflow-y-auto overscroll-y-contain rounded-2xl bg-white shadow-2xl" tabIndex={0}>
            <div className="sticky top-0 z-10 flex justify-end bg-[#171717] px-3 pt-3">
              <button
                type="button"
                onClick={() => setMobileAnswerOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-xl font-medium text-white transition hover:bg-white/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                aria-label="Close answer"
              >
                ×
              </button>
            </div>
            <div>
              {selectedAnswer ? <AnswerView question={selectedQuestion} answer={selectedAnswer} /> : <PendingAnswer question={selectedQuestion} />}
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
