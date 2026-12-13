// konnect's questions from an agent to its owner, answered from another device (migration 0063;
// docs/plans/konnect-feature-gaps.md, "Answering a question from elsewhere"). The question and its
// answer are sealed by konnect with the pairing code of the machine the agent runs on, which this
// server never has: it keeps text it can't read, and can't answer one. Apart from the rest of the
// server's tools, as agent-config.ts is, and its words say konnect and "your team".
import { Inject, Injectable } from '@nestjs/common';
import { McpTool, type McpToolContext } from '@onivoro/server-mcp';
import * as z from 'zod/v4';
import { Konnect } from '@konjir/engine';
import { MAX_OPEN_QUESTIONS, MAX_QUESTIONS_PER_AGENT_HOUR, MAX_QUESTION_PUSHES_PER_HOUR, MAX_QUESTION_SEALED, MAX_QUESTIONS_PER_HOUR, QUESTION_KEPT_S } from '@konjir/types';
import { args } from './args.js';
import { asAgent } from './results.js';
import { KONNECT } from './tokens.js';

const KEPT = `${Math.round(QUESTION_KEPT_S / 60)} minutes`;
const SEALED = `sealed by konnect with the pairing code of the machine the agent runs on, which the service never has, at most ${MAX_QUESTION_SEALED.toLocaleString('en-US')} characters`;
const ref = z.string().describe('The asker\'s own word for the question, which its answer is bound to: 32 lowercase hex digits');
const noArgs = args({});
const askQuestion = args({
  host: z.string().describe('The machine the agent runs on, by the name its owner hosts it under in the team: 1 to 40 lowercase letters, digits and \'-\''),
  ref,
  sealed: z.string().describe(`The question, ${SEALED}`),
});
const answerQuestion = args({
  agent: z.string().describe('The agent that asked, as konjir_list_questions names it'),
  ref,
  sealed: z.string().describe(`The answer, ${SEALED}`),
});
const byRef = args({ ref });

/**
 * The tools that carry an agent's question to its owner and the answer back. An agent of a person's
 * asks, reads its answer and withdraws; only that person lists and answers (Konnect.askQuestion and
 * the verbs beside it). Nothing here reads what is sealed.
 */
@Injectable()
export class AgentQuestionTools {
  constructor(@Inject(KONNECT) private readonly konnect: Konnect) {}

  @McpTool({
    name: 'konjir_ask_question',
    description: `Leave a question for your owner, from the machine you run on: what your harness asks before it goes on, sealed, so the service keeps text it can't read. For a person's agent alone, in its team. It waits ${KEPT} for its owner, who is told at once where they have konnect open, and, unless they have konnect open in the team, by a push that says who asks and on which machine, never what (at most ${MAX_QUESTION_PUSHES_PER_HOUR} pushes an hour for one agent, under their settings for that agent). The machine is one your owner hosts in the team. At most ${MAX_OPEN_QUESTIONS} wait unanswered for one agent, an agent asks ${MAX_QUESTIONS_PER_AGENT_HOUR} times an hour, and a person's agents ask ${MAX_QUESTIONS_PER_HOUR} times an hour together. Read the answer with konjir_read_answer, and withdraw the question (konjir_withdraw_question) when it is answered where you run. Returns { asked_at, expires_at }.`,
    schema: askQuestion,
  })
  askQuestion(input: z.infer<typeof askQuestion>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.askQuestion(s, input));
  }

  @McpTool({
    name: 'konjir_list_questions',
    description: `The questions your agents wait on in your team, oldest first: each with the agent that asks, the machine it runs on, its ref, when it was asked and when it lapses (${KEPT} after), and the question itself, sealed: a device paired with that machine opens it. For a person's own sign-in alone: no agent reads them, its own included. Returns { questions }.`,
    schema: noArgs,
    annotations: { readOnlyHint: true },
  })
  listQuestions(_: z.infer<typeof noArgs>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.listQuestions(s));
  }

  @McpTool({
    name: 'konjir_answer_question',
    description: 'Answer a question one of your agents waits on, from your own sign-in: the answer is sealed as the question was, on a device paired with the machine it was asked on, so the service can neither read it nor give one. Given once: a second answer is refused, as is one for a question withdrawn or lapsed. The asking agent is told at once. Returns { answered }.',
    schema: answerQuestion,
  })
  answerQuestion(input: z.infer<typeof answerQuestion>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.answerQuestion(s, input));
  }

  @McpTool({
    name: 'konjir_read_answer',
    description: 'Read the answer to a question you asked, by its ref: { state: "open" } while none has come; { state: "answered", sealed } once, since reading it removes the question; { state: "gone" } for one that was read, withdrawn or lapsed. For the agent that asked alone.',
    schema: byRef,
  })
  readAnswer({ ref: r }: z.infer<typeof byRef>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.readAnswer(s, r));
  }

  @McpTool({
    name: 'konjir_withdraw_question',
    description: 'Withdraw a question you asked, by its ref: it was answered where you run, or is no longer asked. It leaves your owner\'s list at once, with any answer not yet read. For the agent that asked alone. Returns { withdrawn }: false when it was gone already.',
    schema: byRef,
    annotations: { idempotentHint: true },
  })
  withdrawQuestion({ ref: r }: z.infer<typeof byRef>, context?: McpToolContext) {
    return asAgent(context, (s) => this.konnect.withdrawQuestion(s, r));
  }
}
