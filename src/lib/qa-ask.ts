/**
 * Love's marks (via pac, block 979,231), mark 3 — THE Q&A QUESTION DOOR,
 * said once. The home hero, the /reading host card and the reading day's
 * Q&A row all open the Intuitive Q&A question box (/qa/questions,
 * QuestionsBox.tsx). The box needs no account (name and email optional),
 * so every visitor, signed in or out, gets the same plain link.
 *
 * Where it came from: T-640 (desk card 972830-oc-mockup-t-640-ask-a-question-
 * doors) drew "Send a question" on /reading two ways (R1 the reading-day
 * Q&A row, R2 Love's host card) and an "Ask a question" row in the
 * Community menu. pac ruled C, "Both" (block 973,188), with one pin on R2:
 * "maybe break up the 2 buttons. add something for add intuitive q&a
 * question". The mockup branch (feat/task-640-qa-buttons) never became a
 * PR. Love's label was first the menu row's own, "Ask a question"; Love's
 * mark (via pac, 2026-12-08) renamed the button "Submit Q&A". The Community
 * menu row is Love's saved menu data and keeps its own words.
 *
 * Client-safe: plain strings, no imports.
 */
export const QA_QUESTIONS_PATH = "/qa/questions";
export const ASK_A_QUESTION = "Submit Q&A";
/** the host card's own line above the button (pac's pin: "add something
 *  for add intuitive q&a question"), in Love's first person like the card */
export const ASK_A_QUESTION_LINE =
  "Have a question for the Intuitive Q&A? Send it ahead, and I take a few in the Playground at the end of each month.";
