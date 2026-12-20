import type { Metadata } from "next";
import { notFound } from "next/navigation";
import InterviewTopicQuestions from "@/components/ui/interview-question-bank/InterviewTopicQuestions";
import { AWS_INTERVIEW_ANSWERS } from "@/lib/awsInterviewAnswers";
import { GCP_INTERVIEW_ANSWERS } from "@/lib/gcpInterviewAnswers";
import { BIG_DATA_INTERVIEW_ANSWERS, type InterviewAnswer } from "@/lib/interviewAnswers";
import { INTERVIEW_QUESTION_CATEGORIES } from "@/lib/interviewQuestionBank";
import { getSparkInterviewAnswers } from "@/lib/sparkInterviewAnswers";
import { getKafkaInterviewAnswers } from "@/lib/kafkaInterviewAnswers";
import { getDataWarehouseInterviewAnswers } from "@/lib/dataWarehouseInterviewAnswers";

const BASE_URL = "https://withsoon.com/interview-questions";

export function generateStaticParams() {
  return INTERVIEW_QUESTION_CATEGORIES.map((category) => ({ topic: category.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ topic: string }>;
}): Promise<Metadata> {
  const { topic } = await params;
  const category = INTERVIEW_QUESTION_CATEGORIES.find((item) => item.slug === topic);
  if (!category) return {};

  const title = `${category.title} Interview Questions | withsoon`;
  const description = `Practise ${category.title} interview questions${category.slug === "data-warehouse" ? "" : " and follow-up questions"} for data engineering interviews.`;

  return {
    title,
    description,
    alternates: { canonical: `${BASE_URL}/${category.slug}` },
    openGraph: {
      title,
      description,
      url: `${BASE_URL}/${category.slug}`,
      siteName: "withsoon",
      type: "website",
    },
  };
}

export default async function InterviewTopicPage({
  params,
}: {
  params: Promise<{ topic: string }>;
}) {
  const { topic } = await params;
  const category = INTERVIEW_QUESTION_CATEGORIES.find((item) => item.slug === topic);
  if (!category) notFound();

  let answers: Record<string, InterviewAnswer> | undefined;
  switch (category.slug) {
    case "big-data":
      answers = BIG_DATA_INTERVIEW_ANSWERS;
      break;
    case "spark":
      answers = getSparkInterviewAnswers();
      break;
    case "kafka":
      answers = getKafkaInterviewAnswers();
      break;
    case "aws":
      answers = AWS_INTERVIEW_ANSWERS;
      break;
    case "gcp":
      answers = GCP_INTERVIEW_ANSWERS;
      break;
    case "data-warehouse":
      answers = getDataWarehouseInterviewAnswers();
      break;
  }

  return (
    <div className="min-h-[calc(100vh-56px)] bg-[#f4f4f4] text-[#171717]">
      <div className="w-full px-4 py-8 sm:px-6 sm:py-12 lg:px-8 lg:py-4">
        <div className="lg:grid lg:h-[calc(100dvh-var(--site-nav-height)-2rem)] lg:min-h-0 lg:grid-cols-[minmax(0,620px)_minmax(0,1fr)] lg:gap-8">
          <InterviewTopicQuestions
            title={category.title}
            questions={category.questions}
            answers={answers}
            flatQuestionList={category.slug === "aws" || category.slug === "gcp" || category.slug === "data-warehouse"}
            showSectionHeadings={category.slug !== "aws" && category.slug !== "gcp"}
          />
        </div>
      </div>
    </div>
  );
}
