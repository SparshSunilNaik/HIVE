# Missions

A mission is one objective, a plan of tasks, and the results.

## Create one

1. Choose **New mission**. Write your objective in one or two sentences, or start from a template.
2. Add your material: text, Markdown, CSV or JSON files, or one folder for the folder survey.
3. Choose how the agents work together, or keep the suggestion. A small question gets one agent.
4. Under **Rules, checks and limits** you can add constraints, facts the result must contain, a seed, limits, and a stop for your approval before the final text is written.
5. **Make a plan**. Nothing runs yet, with one exception: for "Plan, do, check" with a live model, one or two model calls draft the plan. If the model server is not on your computer, HIVE asks for your consent first.
6. Read the plan, the permissions and the limits. **Start mission** is available when every permission it needs is ticked.

![Review](images/06c-review.jpg)

HIVE shows no time estimate, because it has no honest basis for one.

## Ways to work together

| Name on screen | Internal name | What happens | Good for |
| --- | --- | --- | --- |
| One agent | `direct` | One call, then a check | Small questions |
| Step by step | `pipeline` | Notes, draft, review, final version | One text that needs care |
| Divide and combine | `map_reduce` | Agents read parts at the same time, code checks every quote, one agent writes | Documents and tables |
| Plan, do, check | `planner_executor_verifier` | A plan of concrete tasks, each checked | Larger objectives |
| Compete | `competing` | Independent proposals, then a comparison | Decisions, search problems |
| Teams | `hierarchical` | Small groups of readers, each with an analyst who sums up | Many documents |

HIVE gives reasons for its suggestion and also says what speaks against it. The rules are fixed. They look at the length of your objective, your material, the coding tools that are on, and how your earlier missions of the same kind ended.

## Examples

| You want to | Choose | You add | You get |
| --- | --- | --- | --- |
| See how everything works | Watch the demo | nothing | A scripted festival, labelled "Simulation" |
| Ask something about documents | Answer from documents | one or more texts | An answer in which code has found every quote |
| Total a table | Summarise a table | a CSV file | Exact sums, computed twice |
| Fill boxes well | Find the best way to pack | a JSON file, or the sample | The best packing found, checked against the rules |
| Repair a mistake in a project | Change a project | a folder and a test command | A patch that passed your tests, or an honest "disputed" |
| Hear what could be better in a project | Review a project | a folder | Remarks. Code has checked that each quoted line exists |

To try a change without risk, choose **Change a project** and "Use the sample project". It is `examples/lantern-shop`, a shop with one wrong comparison and a test that notices it.

From a terminal:

```sh
./hive mission create "Ten lanterns should already get the lower price. Correct it with the smallest change." \
  --template change --folder "$PWD/examples/lantern-shop" --test "node --test" --tool claude
```

## While it runs

- **Pause** lets running tasks finish and starts nothing new. **Resume** continues.
- **Cancel** stops running tasks at once and discards their late results. Finished results stay.
- **Stop all** at the top halts every mission until you lift it, also after a restart.
- A mission pauses by itself when it reaches a limit or when the model server is not available. You can raise the limit and resume.
- When a task fails for good, HIVE replaces it at most once, and at most twice per mission. After that the tasks that need it are blocked and the mission fails with the reason.

## Read the result

A finished mission opens on its result. **Plan** shows every task with its attempts and output, **Checks** lists what was checked and how, **Files** has all results with their checksums, **Budget** shows what was used. Export as Markdown, with an evidence record, or as JSON with everything.

| Outcome | Meaning |
| --- | --- |
| Verified by code | Code computed the result a second time, or checked it against the rules. |
| Tested | The change fits your project, and your test command passed with it. That shows only what the tests cover. |
| Evidence checked | Code found every quote in your sources. A model still wrote the conclusions. |
| Reviewed by a model | Another model call judged it. That is an opinion, not proof. |
| Not verified | Only the form was checked. |
| Disputed | A check failed or stayed uncertain. Read the checks first. |
| Simulated | Scripted for demonstration. |

## Replay

**Replay** plays the recorded events of a mission in the colony, with pause, single steps, a slider and speed. It is marked "Replay, not live" and never changes anything. The journal lists every event of all missions, with filters.
