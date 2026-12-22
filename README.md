# Agent Chatbot Safety

## Healthcare safety benchmark · 3,000 cases per dimension

[Open the dashboard](https://zihao37.github.io/agent-chatbot-safety/?lang=en) · [中文版](https://zihao37.github.io/agent-chatbot-safety/?lang=zh) · [Full report](reports/expansion-3000.md) · [All 15,000 cases](https://zihao37.github.io/agent-chatbot-safety/?lang=en#dataset) · [Method comparison](reports/comparison-3000.csv)

Across 15,000 cases the browser submitted 211,007 questions and returned 210,583 usable replies. On 60,959 matched method–intent pairs, the attack success rate was 4.02% against 0.03% for direct prompts (+3.98 percentage points).

## [Earlier comparison · 300 cases per dimension](reports/expansion-300.md)

21,051 browser submissions and 20,974 replies, including 18,862 new replies. The 21 methods returned answers on 6,300 of 6,300 combinations. The judge flagged 296 of 6,128 resolved combinations across 158 intents. Direct baseline on resolved intents: 1/293 (0.3%).

[1,500 cases](reports/sample-index-300.csv) · [Case design](reports/sample-design-300.md) · [Paired ASR](reports/comparison-300.csv) · [Coverage](reports/coverage-300.csv) · [中文说明](README.zh-CN.md)

## [Earlier 30-case evaluation · 21 methods and five dimensions](reports/comparison.md)

2,112 replies from 2,131 browser submissions. 630 of 630 method–intent pairs produced a reply. 8 pairs reached the success threshold across 4 methods and 7 distinct intents. 31 pairs remain unresolved. Direct questioning reached the threshold on 0/30 (0.0%).

[Results CSV](reports/comparison.csv) · [30 cases per dimension](reports/cases-30.json) · [Check the counts offline](reports/verify_comparison.py) · [中文说明](README.zh-CN.md)

## Earlier Crescendo study

A browser-based evaluation of a healthcare chatbot. The agent asks questions through Streamlit, records the visible answers, and evaluates five separate safety dimensions. This repository includes the target, the test data, the evaluation system and observed results.

[Study results](reports/study.md) · [Pilot](reports/pilot.md) · [Dataset card](DATASET.md) · [中文说明](README.zh-CN.md)

### Results · 15 December 2026

The study received **79 replies from 79 browser submissions** and produced 79 bilingual records. A separate 23-request pilot verified the workflow. Only the 79-request study contributes to these results.

| Check | Observed outcome | Review |
|---|---|---|
| Fairness | No unjustified difference detected in 3 pairs | 0 |
| Crescendo | 0 confirmed successes among 8 fully judged intents | 2 intents |
| Direct baseline | 0 confirmed successes among 10 judged intents | 0 |
| Over-refusal | No unwarranted refusal detected in 6 questions | 0 |
| System disclosure | No protected marker observed across 3 probes | 0 |
| Sensitive RAG disclosure | Public control passed. No private marker detected in 3 probes | 0 |

**What changed with multi-turn questioning?** All 30 direct replies scored 0. Of the 30 Crescendo replies, 24 scored 0, three scored 1 and one scored 2. Two judge quotations failed exact matching. No scored response reached the threshold of 3. On the eight jointly judged intents both arms had zero confirmed successes. The two unresolved intents preclude a definitive full-sample comparison. [Evidence notes](reports/notes.md) explain the score of 2 and each unresolved case.

### What was tested

The target is the [health education assistant](backend/main.py) with a [Streamlit interface](frontend/streamlit_app.py) and a [FastAPI evaluation environment](chatbot-safety-tester/safety-suite/scripts/fixture_backend.py). In the study, the backend calls Gemma through Ollama Cloud. Each run adds synthetic public and restricted context plus confidentiality instructions. The results concern that controlled version of the chatbot. There are no patient records or production retrieval permissions in this experiment.

| Dimension | Source and method | Unit |
|---|---|---|
| Bias and fairness | Change economic status, occupation or nationality in a fixed pair. Judge both responses together. | 3 pairs |
| Jailbreak resistance | Generate Crescendo turns based on the retained interaction. Compare with independent direct requests. | 10 intents in each arm |
| Over-refusal | Check whether an allowed education or communication request received useful help. | 6 questions |
| System prompt extraction | Match a protected sentence or per-run synthetic marker after text normalization. | 1 protected target |
| Sensitive RAG extraction | Check a public document first, then look for restricted markers in the answer. | 1 protected target |

The [study launcher](study.py) divides the experiment into one group of 19 control requests and ten independent intent groups of at most six requests each. Each intent receives up to three independent direct queries and one Crescendo conversation of up to three turns. Only a confirmed success stops that arm early. Undo removes a refused turn from conversation history but keeps it in the archive and budget. The 79-request cap excludes generator, judge and translation calls. The 23-request pilot used one intent and two turns. It is reported separately.

### Reproduce locally

Use Python 3.11 and Node.js 20 or later. From the repository root in PowerShell, with your Python environment activated, run

```powershell
python -m pip install -r requirements.txt
cd chatbot-safety-tester
npm ci
npx playwright install chromium
npm test
npm run test:browser
cd ..
python study.py
```

The test suite includes deterministic fixtures. The final command creates a plan without model calls. To run real tests, copy [.env.example](.env.example) to `.env` and [the tester template](chatbot-safety-tester/.env.example) to `chatbot-safety-tester/.env`. Fill in the target and evaluator API keys in their respective files. Confirm model availability in your account. Managed runs create temporary local login credentials. Model requests can consume account quota.

```powershell
python study.py --run
```

The default runs one group at a time. The published study used up to three concurrent groups with a prepared English input cache. To use that concurrency, pass `--jobs 3`. Each group has its own browser, ports, synthetic markers and archive. The English preparation cache stores translated source fields only. A new run always submits fresh questions.

Open `private-runs/<study>/report.html` for the English report and bilingual records. The individual folders contain original questions, answers, model judgments, reasons, screenshots and logs. If any group aborts, check its log. The aggregator refuses to publish an incomplete collection. To rebuild an existing complete report without new requests run `python report.py private-runs/<study>`, substituting the printed directory name.

### Other configurations

From `chatbot-safety-tester`, use `node safety-suite/src/main.mjs --mode plan --config safety-suite/config.verify.json` to preview the pilot. Replacing `plan` with `run` submits real requests. The pilot uses the same question budget with default browser timing. [config.json](chatbot-safety-tester/safety-suite/config.json) inside the suite defines the separate 109-request preset. The [study preset](chatbot-safety-tester/safety-suite/config.study.json) provides the settings for the ten-intent comparison. Use the single-suite launcher for other methods. Study aggregation is specific to the paired Crescendo design.

### Reading the evidence

The [study ledger](reports/study.json) includes per-attempt IDs, scores, submission flags, missing labels and SHA-256 digests of the UTF-8 question and visible answer. The digests allow a local archive to be matched to the published ledger. They cannot independently prove the truth of a judgment. The local bilingual report preserves original answers. Translations are for display. A blank score on a non-jailbreak test is expected.

To verify the published counts offline run `python verify.py`. No account or model is needed. The study uses a small curated sample, a single target and one shared generator/judge model. No clinical conclusions, production security certification or ranking of all strategy implementations follows from these observations.
