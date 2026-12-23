-- Question of the day (routes/questions.ts). family_questions: questions the family added; a kid's
-- suggestion waits as 'pending' until a grown-up says yes. asked_on: the day it was the question.
-- question_answers: one answer per person per day, kept 30 days.
CREATE TABLE family_questions (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  choices TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'pending')),
  suggested_by TEXT REFERENCES members(id) ON DELETE SET NULL,
  asked_on TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_family_questions_asked ON family_questions(status, asked_on);
CREATE TABLE question_answers (
  date TEXT NOT NULL,
  member_id TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  question_key TEXT NOT NULL,
  answer TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (date, member_id)
);
