# Prompt integration

Genesis does not start or manage an AI agent. A host asks Genesis for a prompt
and sends that prompt to the conversation it already owns:

```js
import { generatePrompt } from 'genesis-compiler';

const work = await generatePrompt({
  projectRoot,
  task: 'work',
  request: userMessage,
});

await currentAgent.send(work.prompt);
```

Tasks are `work`, `deslop`, `program`, `blueprint`, and `review`. The host owns
the agent and its interaction. Genesis owns only transparent prompt construction
and deterministic project operations.
