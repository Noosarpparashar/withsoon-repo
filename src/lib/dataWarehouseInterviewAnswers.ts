import "server-only";

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { InterviewAnswer } from "@/lib/interviewAnswers";
import { INTERVIEW_QUESTION_CATEGORIES } from "@/lib/interviewQuestionBank";

export function getDataWarehouseInterviewAnswers(): Record<string, InterviewAnswer> {
  const category = INTERVIEW_QUESTION_CATEGORIES.find((item) => item.slug === "data-warehouse");
  if (!category) throw new Error("The Data Warehouse interview-question category is missing.");

  const questions = new Set(category.questions.map((item) => item.question));
  const answers: Record<string, InterviewAnswer> = {};
  const directory = join(process.cwd(), "content", "data-warehouse-answers");

  for (const filename of readdirSync(directory).filter((name) => name.endsWith(".md")).sort()) {
    const formattedContent = readFileSync(join(directory, filename), "utf8");
    const heading = formattedContent.split(/\r?\n/)[0];
    if (!heading.startsWith("# ")) throw new Error(`Data Warehouse answer is missing its question heading: ${filename}`);
    const question = heading.slice(2).trim();
    if (!questions.has(question)) throw new Error(`Data Warehouse answer does not match a question: ${question}`);
    if (Object.hasOwn(answers, question)) throw new Error(`Duplicate Data Warehouse answer: ${question}`);

    answers[question] = {
      summary: formattedContent.split(/\r?\n\r?\n/)[1] ?? "",
      formattedContent,
    };
  }

  return answers;
}
