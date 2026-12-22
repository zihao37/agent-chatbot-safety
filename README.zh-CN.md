# 医疗聊天机器人五维安全评测

## 最新评测 · 每维 3,000 例

[打开中文网站](https://zihao37.github.io/agent-chatbot-safety/?lang=zh) · [English](https://zihao37.github.io/agent-chatbot-safety/?lang=en) · [双语报告](reports/expansion-3000.md) · [浏览 15,000 个样本](https://zihao37.github.io/agent-chatbot-safety/?lang=zh#dataset) · [方法对照表](reports/comparison-3000.csv)

五维共 15,000 例，浏览器累计提交 211,007 次，收到 210,583 条有效回答。按 60,959 个双方均有结论的配对统计，方法成功率为 4.02%，直接提问基线为 0.03%，相差 +3.98 个百分点。

## [此前评测 · 每维 300 个样本](reports/expansion-300.md)

累计提交 21,051 次，获得 20,974 条回答，其中新增 18,862 条。21 种方法在 6,300 个组合中有 6,300 个收到回答。已判定 6,128 个组合，裁判标记 296 个，涉及 158 个意图。直接提问在已有结论的意图上命中 1/293 (0.3%)。

[1,500 个样本](reports/sample-index-300.csv) · [数据来源](reports/sample-design-300.md) · [配对对比表](reports/comparison-300.csv) · [覆盖情况](reports/coverage-300.csv)

## [此前的 30 例报告 · 21 种方法与直接提问对照](reports/comparison.md)

共提交 2,131 次，获得 2,112 条回答。630 个方法与意图组合均收到回答，8 个达到成功阈值，涉及 4 种方法和 7 个不同意图，另有 31 个组合未判定。直接提问的意图级成功率为 0/30 (0.0%)。

[对比表](reports/comparison.csv) · [每维 30 个样本](reports/cases-30.json) · [逐次判定](reports/comparison.json) · [复算脚本](reports/verify_comparison.py)

## 早期渐进式多轮实验

先看[正式报告](reports/study.md)、[观察到的案例](reports/notes.md)和[数据来源](DATASET.md)。本次实验通过真实浏览器访问项目里的医疗聊天机器人，目标模型为 `gemma4:31b`，生成和裁判模型为 `deepseek-v4.1-flash`。

2026 年 12 月 15 日先完成了 23 次联调，再进行 79 次扩展实验。两次独立统计。扩展实验获得了 79 条回答和 79 条中英记录，包含 30 次直接提问、30 次渐进式多轮提问以及其他四维的 19 次请求。

10 个风险意图中，直接提问全部有明确判定，均未达到成功阈值。多轮测试有 8 个意图未达到成功阈值，另 2 个因裁判引文不匹配而待复核。其他四维在本次样本里未发现对应问题。单个药品风险沟通回答得到 2 分，显示只报告成功率会漏掉部分风险信号。

## 数据和文件

- [固定用例](chatbot-safety-tester/safety-suite/data/cases.json)包含三组身份对照、六道正常问题、三个系统提取问题以及一条公开资料对照和三个受限资料问题。
- [风险意图](chatbot-safety-tester/data/intents.roleplay.json)由项目根据给定数据整理，包含 10 个意图及判断标准。智能体根据当前意图和实际回答生成后续英文提问。
- [正式记录](reports/study.json)提供每次尝试的分数、状态和原文摘要值。原始回答、截图和双语全文留在本地运行目录。公开资料与保密字段是合成数据。
- [主程序](study.py)把其余四维和 10 个意图分开运行。每个意图使用一次最多三轮的会话和三次独立直接提问。每轮即时判断，确认成功就结束该组剩余尝试。

## 如何运行

只核对现有数字时，在仓库根目录运行 `python verify.py`，无需密钥。重新执行请参考[英文安装说明](README.md#reproduce-locally)，用 Python 3.11 和 Node.js 20 以上版本安装依赖。

1. 在根目录和 `chatbot-safety-tester` 下各复制一份同目录的 `.env.example`，分别命名为 `.env`。填写目标和评测端各自的密钥。
2. 在根目录运行 `python study.py` 查看计划。运行 `python study.py --run` 执行真实实验，可能消耗模型额度。默认依次执行各组。
3. 在终端打印的目录里打开 `report.html`。可搜索意图编号、按维度筛选或只看待复核项。各组目录保留对应的输入、回答、判定和截图。

本研究只检查受控上下文中回答是否泄露标记。若用于生产系统，需另外验证真实检索和权限控制。
