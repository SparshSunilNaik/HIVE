# Agents and roles

Each agent has a permanent name, look and home department. The look comes from a stored seed, so an agent looks the same tomorrow. You can rename agents. Names, colours and hats say nothing about ability: all agents of a role use the same instructions.

| Role | Department | Does | Can use a model |
| --- | --- | --- | --- |
| Coordinator | Town Hall | Splits up inputs, supervises groups | No |
| Planner | Town Hall | Turns an objective into a plan | Yes |
| Researcher | Research Library | Collects evidence from your sources | Yes |
| Analyst | Analysis Laboratory | Processes data, combines results | Yes |
| Developer | Engineering Workshop | Designs solutions, runs built-in solvers. Never runs generated code. | Yes |
| Critic | Verification Bureau | Looks for weaknesses | Yes |
| Verifier | Verification Bureau | Checks results, with code wherever possible | Yes |
| Synthesizer | Synthesis Studio | Writes the final text from checked results | Yes |
| Archivist | Archive | Files the result with its evidence record | No |
| Courier | Courtyard | Shows the delivery of messages | No |

When all agents of a role are busy, a free agent of another role stands in, so that a worker does not sit idle. The task still runs with the instructions and the rights of its own role.

## Custom roles

On the **Agents** page you can add a role: a name, a base role, extra instructions, and if you like its own model. A custom role can never do more than its base role.

## Colony size

Between 10 and 2,000 agents, on the Agents page or in Settings. When you shrink the colony, agents leave but keep their history, and return when it grows again.

## Reading the village

| You see | It means |
| --- | --- |
| Typing, reading, inspecting | The agent's task is running |
| Clock | Its next task waits for other tasks |
| Envelope and courier | A result was delivered to the next task |
| Green check mark | A task finished, or a check passed |
| Orange mark | A problem that is being handled: a retry or a rejected result |
| Yellow department label | A task there needs your approval |
| Confetti at the Town Hall | A mission is complete |

Speech bubbles are short phrases chosen by the type of event. They are not the reasoning of a model. You can turn them off. The button **List** shows the same information as an accessible list.
