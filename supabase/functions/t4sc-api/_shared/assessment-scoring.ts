export type AutoScoreResult = {
  score: number;
  maximum: number;
  percentage: number;
  objectiveScore: number;
  objectiveMaximum: number;
  rubricScore: number;
  rubricMaximum: number;
  evidence: Array<{ criterion: string; score: number; maximum: number; matched: string[] }>;
};

const norm = (value: unknown) => typeof value === "string" ? value.toLowerCase().replace(/[^a-z0-9\s-]/g, " ") : "";
const words = (value: unknown) => norm(value).split(/\s+/).filter(Boolean);
function criterion(text: string, groups: string[][], maximum: number, minWords = 8) {
  const tokens = new Set(words(text));
  const matched = groups.filter(group => group.some(term => tokens.has(term) || text.includes(term))).map(group => group.find(term => tokens.has(term) || text.includes(term))!);
  const length = words(text).length;
  const score = length < minWords ? 0 : Math.min(maximum, Math.round((matched.length / Math.max(1, groups.length)) * maximum));
  return { score, maximum, matched };
}

/** Deterministic, explainable rubric scoring. It never uses hidden answer keys in the browser. */
export function scoreAssessment(pathway: string, answers: Record<string, unknown>): AutoScoreResult {
  const mc = answers.multipleChoice && typeof answers.multipleChoice === "object" && !Array.isArray(answers.multipleChoice)
    ? answers.multipleChoice as Record<string, unknown> : {};
  const ids = Object.keys(mc);
  const expectedIds = pathway === "general"
    ? ["q1","q2","q3","q4","q5","q6"]
    : pathway.startsWith("department:")
      ? ["q0","q1","q2"]
      : [];
  if (ids.length !== expectedIds.length || expectedIds.some(id => !Object.prototype.hasOwnProperty.call(mc, id)) ||
      ids.some(id => !expectedIds.includes(id)) ||
      ids.some(id => typeof mc[id] !== "string" || !/^[0-3]$/.test(mc[id] as string))) {
    throw new Error("The submitted objective answers do not match the official question set.");
  }
  const objectiveMaximum = expectedIds.length;
  const objectiveScore = ids.filter(id => mc[id] === "0").length;
  const evidence: AutoScoreResult["evidence"] = [];
  let rubricScore = 0;
  let rubricMaximum = 0;
  const add = (name: string, value: unknown, groups: string[][], max: number, minWords = 8) => {
    const result = criterion(norm(value), groups, max, minWords);
    evidence.push({ criterion: name, ...result });
    rubricScore += result.score;
    rubricMaximum += max;
  };

  if (pathway === "general") {
    add("Reasoning and assumptions", answers.reasoning, [
      ["check","inspect","reproduce","understand","clarify"], ["because","reason","why","assume","evidence"],
    ], 2, 12);
    add("Learning transfer", answers.learningResponse, [
      ["cache","reuse","temporary","recent","store"], ["refresh","update","expire","faster","retrieve"],
    ], 2, 12);
    add("Communication and collaboration", answers.professionalJudgement, [
      ["communicate","explain","update","team","block"], ["try","test","break","step","attempt"], ["help","ask","support","escalate","review"],
    ], 3, 12);
  } else if (pathway.startsWith("department:")) {
    rubricMaximum = 0;
  } else if (pathway === "practical") {
    add("Solution completeness", answers.solution, [
      ["goal","user","problem","requirement","target"], ["step","process","approach","design","implement"], ["result","output","success","working","expected"],
    ], 8, 20);
    add("Reasoning and approach", answers.approach, [
      ["first","then","because","reason","step"], ["check","compare","consider","choose","decide"], ["explain","trade","alternative","why","evidence"],
    ], 8, 15);
    add("Assumptions and constraints", answers.assumptions, [
      ["assume","assumption","unknown","missing","uncertain"], ["limit","constraint","risk","scope","available"], ["privacy","permission","safe","authorised","secure"],
    ], 8, 12);
    add("Testing and verification", answers.tests, [
      ["test","case","example","verify","check"], ["valid","invalid","edge","error","failure"], ["expected","result","compare","repeat","record"],
    ], 8, 12);
    add("Improvement and reflection", answers.improvements, [
      ["improve","change","refine","next","future"], ["feedback","measure","monitor","review","learn"], ["priority","trade","risk","retest","iterate"],
    ], 8, 12);
  }
  const maximum = objectiveMaximum + rubricMaximum;
  const score = objectiveScore + rubricScore;
  return {
    score, maximum, percentage: maximum ? Math.round(score / maximum * 100) : 0,
    objectiveScore, objectiveMaximum, rubricScore, rubricMaximum, evidence,
  };
}

export interface AssessmentAnswerKey { question_id: string; correct_value: string; }
export interface ObjectiveScore { score: number; maximum: number; questionCount: number; }
/** Backwards-compatible objective scorer used by the assessment unit tests. */
export function scoreObjectiveAnswers(submitted: unknown, keys: AssessmentAnswerKey[]): ObjectiveScore {
  if (!submitted || typeof submitted !== "object" || Array.isArray(submitted)) throw new TypeError("Multiple-choice answers must be an object.");
  if (!Array.isArray(keys) || keys.length === 0) throw new Error("The server-side answer key is unavailable.");
  const answers = submitted as Record<string, unknown>;
  const keyIds = new Set(keys.map(key => key.question_id));
  const submittedIds = Object.keys(answers);
  if (keyIds.size !== keys.length || submittedIds.length !== keys.length || submittedIds.some(id => !keyIds.has(id))) {
    throw new Error("The submitted answer set does not match the active assessment.");
  }
  let score = 0;
  for (const key of keys) {
    const value = answers[key.question_id];
    if (typeof value !== "string" || !/^(0|1|2|3)$/.test(value)) throw new TypeError("Each selected answer must be a valid option index.");
    if (value === key.correct_value) score += 1;
  }
  return { score, maximum: keys.length, questionCount: keys.length };
}
