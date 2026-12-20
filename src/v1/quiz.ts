import { HttpError, Params, json, list, notFound, paginate, type Ctx, type Router } from "../lib/http"
import { TOPICS } from "../quiz"
import { groupIndex, type GroupInfo } from "./common"

function topicOr404(id: string) {
  const topic = Object.hasOwn(TOPICS, id) ? TOPICS[id] : undefined
  if (!topic) throw notFound(`No quiz topic ${id}. Topics: ${Object.keys(TOPICS).join(", ")}.`)
  return topic
}

function summary(id: string) {
  const t = TOPICS[id]
  return { id, name: t.name, description: t.description, question_count: t.questions.length }
}

function topics(ctx: Ctx): Response {
  const p = Params.from(ctx)
  const page = p.page()
  p.done()
  return list(ctx, paginate(Object.keys(TOPICS).map(summary), page), { cache: "static" })
}

function topic(ctx: Ctx): Response {
  const t = topicOr404(ctx.params.topic)
  return json(
    {
      ...summary(ctx.params.topic),
      questions: t.questions.map(q => ({ id: q.id, question: q.question, options: q.options })),
    },
    { cache: "static" },
  )
}

// answers: {"1": 0, "2": 3} in a QUERY body, or "1:0,2:3" in a query string.
function readAnswers(p: Params): Map<number, number> | undefined {
  const raw = p.raw("answers")
  const out = new Map<number, number>()
  if (raw === undefined || raw === null) {
    p.fail("answers", "is required")
    return undefined
  }
  const entries: [string, unknown][] =
    typeof raw === "string"
      ? raw.split(",").filter(Boolean).map(pair => pair.split(":") as [string, string])
      : typeof raw === "object" && !Array.isArray(raw)
        ? Object.entries(raw as Record<string, unknown>)
        : []
  if (!entries.length) {
    p.fail("answers", "must map question ids to option indexes, like {\"1\": 0} or 1:0,2:3")
    return undefined
  }
  for (const [k, v] of entries) {
    const id = Number(k)
    const choice = typeof v === "number" ? v : Number(v)
    if (!Number.isInteger(id) || !Number.isInteger(choice) || choice < 0) {
      p.fail("answers", `entry ${k}:${String(v)} is not question-id:option-index`)
      return undefined
    }
    out.set(id, choice)
  }
  return out
}

// Scoring is a pure computation: nothing is stored, so it is a safe read
// (GET for short answer sets, QUERY for a JSON body).
function score(ctx: Ctx): Response {
  const t = topicOr404(ctx.params.topic)
  const p = Params.from(ctx)
  const answers = readAnswers(p)
  p.done()
  const unknown = [...answers!.keys()].filter(id => !t.questions.some(q => q.id === id))
  if (unknown.length) {
    throw new HttpError(422, "invalid-parameters", `Unknown question ids: ${unknown.join(", ")}`, {
      errors: [{ name: "answers", reason: `unknown question ids ${unknown.join(", ")}` }],
    })
  }
  const results = t.questions.map(q => {
    const given = answers!.get(q.id) ?? null
    return { id: q.id, given, correct_answer: q.answer, correct: given === q.answer }
  })
  const correct = results.filter(r => r.correct).length
  const headers: Record<string, string> = {}
  if (ctx.method === "QUERY") {
    const flat = [...answers!].map(([k, v]) => `${k}:${v}`).join(",")
    headers["content-location"] = `${ctx.url.pathname}?answers=${encodeURIComponent(flat)}`
  }
  return json(
    {
      topic: ctx.params.topic,
      score: correct,
      total: t.questions.length,
      percentage: Math.round((correct / t.questions.length) * 100),
      results,
    },
    { cache: "static", headers },
  )
}

export const quizGroup: GroupInfo = {
  id: "quiz",
  category: "play",
  name: "Quiz",
  description: "Multiple-choice quizzes on fixed topics. Scoring stores nothing.",
  resources: [
    { href: "/v1/quiz/topics", methods: ["GET"], description: "Topics" },
    { href: "/v1/quiz/topics/{topic}", methods: ["GET"], description: "Questions for a topic, without answers" },
    { href: "/v1/quiz/topics/{topic}/score", methods: ["GET", "QUERY"], description: "Score a set of answers" },
  ],
}

export function mountQuiz(r: Router): void {
  r.get("/v1/quiz", ctx => groupIndex(ctx, quizGroup))
  r.get("/v1/quiz/topics", topics)
  r.get("/v1/quiz/topics/:topic", topic)
  r.read("/v1/quiz/topics/:topic/score", score)
}
