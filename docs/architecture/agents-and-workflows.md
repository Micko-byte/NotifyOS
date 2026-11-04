# Agents, workflows and voice

## Agents
`agent-registry.ts` defines the nine agents. Instructions, model, level, tool limit, budget and on/off are editable by `agents.manage` and audited. Tool lists are code, so nobody can widen them from a screen.

| Level | Meaning | How it runs |
|---|---|---|
| 1 | Read | At once |
| 2 | Change internal records | At once, audited. By voice, after a press |
| 3 | Financial or external | Becomes an approval request. By voice, a press first and then approval |

### Why an agent cannot exceed the person asking
1. `toolsFor` offers the model only tools that are on the agent's list, within its level, and allowed by the person's permissions.
2. Every call is checked again with `authoriseAgentAction`, so a tool the model invents or names anyway is refused and logged.
3. Tools call the same services as the screens, as that person. There is no SQL tool and no tool that reads secrets or configuration.
4. An approved action runs as the person who asked, and is re-checked then: if they were suspended, or the agent was lowered or switched off, it fails and the decider is told.
5. The decider needs `approvals.decide` and the action's own permission, and can never be the person who asked.

Text in records and documents can try to instruct a model. The rules above hold whatever it says, because they are in code and not in the prompt.

### HR
Agents hold no `hr.*` permission, and no tool touches `people.ts`. The **HR agent therefore answers only from approved policy documents**, and cannot see employees, pay or leave, even for a Super Admin. HR documents can never be approved for AI.

### Coordination
The Executive agent's `ask_agent` tool runs a specialist as a child run: level 1 only, the same person's permissions, and it cannot ask further agents.

### Run history and cost
Each run records its words, tool calls, tokens and cost. Results of reads are not stored again. People see their own runs in full. `agents.manage` sees who ran what and the cost, but not other people's words, because those could hold data outside that role. Prices in `openai.ts` come from OpenAI's pricing page on 2026-11-03. A model not listed records an unknown cost rather than a guess, and cached input is not discounted, so a figure can be slightly high.

Requests use `store: false`, so conversations are not kept on OpenAI's side for later retrieval.

## Workflows
```
business transaction -> WorkflowRun row (the outbox) -> worker dispatch -> BullMQ -> executeRun -> handler in a transaction
```
Saving a lead never depends on Redis. If Redis is down, runs wait in the database.

| Workflow | Started by | What it does |
|---|---|---|
| New lead | Lead created | Follow-up due tomorrow, tells the owner |
| Opportunity won | Deal won | Kick-off task, tells the owner and finance |
| Overdue invoice | Daily scan, once a week per invoice | Tells finance. No message goes to the client |
| Project deadline | Daily scan, 3 days ahead | Tells the owner |
| Marketing campaign | Daily scan | Tells the owner before the start and after the end |
| Partnership follow-up | Daily scan, once a week | Tells the owner |
| Weekly executive report | Mondays 07:00 Nairobi | A notification per person, limited to their role. Figures from posted journals, plus Executive agent commentary if OpenAI is on |

| Requirement | How |
|---|---|
| Retries | Five attempts, exponential backoff from 30 seconds |
| Deduplication | Unique `dedupeKey`, and each run is claimed before it starts |
| No repeated side effects | A handler changes data only inside its transaction, with the success mark |
| Timeouts | 60 seconds by default, 4 minutes for the weekly report |
| Dead letters | Status DEAD on the run, as the record people see, plus the `notify-workflows-dead` queue |
| Failure notifications | Everyone with `workflows.manage` |
| Manual retry | Workflows screen, audited |
| Audit | Success, death and retry |
| Worker died | Runs stuck for 15 minutes are recovered |

The worker is `npm run worker`. The Workflows screen says when it has not been seen for a minute.

## Voice
A floating microphone on every page, for anyone with `agents.use`.

- Records only after a press, one request at a time, and releases the microphone when it ends. There is no wake word or continuous listening.
- Voice activity detection stops after 1.5 seconds of silence, 8 seconds of nothing, or 30 seconds in all.
- Audio goes to OpenAI for transcription and is not stored here. The transcript is stored as the run's input.
- Any change waits for a press of Confirm, and level 3 then still needs approval.
- Spoken replies have stop, replay and mute. Typing works throughout, and is the fallback if the microphone is blocked.

## Known limits
- **The OpenAI Realtime API is not used.** Voice is speech-to-text, then the agent, then text-to-speech. Realtime would let the browser talk to the model directly, and every action here has to pass through server-side tools and approval. It costs some speed: expect a few seconds per reply.
- **No real OpenAI call has been made yet.** Tests use a stand-in for the API. The request shape was written from knowledge of the Responses API because its reference page could not be fetched, so check it with a real key first.
- **BullMQ has not run against a real Redis here**, because none is installed. The test exists and runs when `TEST_REDIS_URL` is set.
- Workflows notify people inside the app. Nothing sends email or messages to clients, because no email provider is integrated.
- The voice-activity threshold has only run with a browser's fake microphone, so it may need tuning on real ones.
