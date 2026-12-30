# SayIt AI 润色供应商配置

SayIt 有两个核心功能：将语言转录为文本（ASR）以及利用 AI 对文本进行润色。ASR 部分可以参考[SayIt 语音识别配置](https://my.feishu.cn/wiki/V4vLw2UfDiWcATkK2dyckhvynzc)。

AI 润色功能可以去除口癖词（嗯、啊、那个）、修正语音识别错误、翻译、自动分段排版等，都可以通过 Prompt 自定义控制。

SayIt 内置了 DeepSeek、通义千问、豆包（火山方舟）、小米 MiMo、智谱 GLM、Groq、OpenRouter 和本地 Ollama，也可以按 OpenAI 兼容格式接入其他供应商或中转服务商。

AI 润色用你自己的 API Key，公共服务器只做语音识别；没有配置时，插入的是识别原文。第一次安装时，新手引导里有一步可以直接选服务商、填密钥并测试；跳过了也没关系，按下面的步骤在「AI 服务」里添加就行。

## 1. 推荐方案

AI 润色推荐使用 **deepseek-flash**：质量好、价格低，速度可以接受。

用阿里云百炼的可以选通义千问 qwen3.8-flash，价格更低，速度比 deepseek-flash 慢一点。

| 供应商　　　 | 模型　　　　　　　| 短文本 | 长文本（~200字） | 输入价格　　　　 | 输出价格　　　　　|
| --------------| -------------------| --------| ------------------| ------------------| -------------------|
| **DeepSeek** | deepseek-flash　　| 520ms　| 730ms　　　　　　| 1~2 元/百万Token | 4~8 元/百万Token　|
| 通义千问　　 | qwen3.8-flash　　 | 730ms　| 1350ms　　　　　 | 0.8 元/百万Token | 2.7 元/百万Token　|

延迟是 2026 年 12 月从国内网络实测、关闭思考后的中位数，网络和时段不同会有出入。

DeepSeek 分空闲、高峰两档价格，高峰是北京时间工作日 9:00-12:00 和 14:00-18:00，其余时段半价；表里输入价格按未命中缓存算。以 [DeepSeek 官网价格页](https://api-docs.deepseek.com/zh-cn/quick_start/pricing) 为准。

## 2. 配置指南

AI 供应商建议直接使用官方 API。第三方中转站延迟普遍更高。

### DeepSeek（推荐）

- API 地址：`https://api.deepseek.com`
- 模型：`deepseek-flash`（旧名 `deepseek-v4-flash`、`deepseek-chat` 目前还能调，只是 DeepSeek 暂时转发到新模型；SayIt 启动时会把已有配置改成新名字）
- 获取 API Key：[platform.deepseek.com](https://platform.deepseek.com/api_keys)

![DeepSeek 获取API Key](images/ai/deepseek-api.png)

拿到 API Key 后，在 SayIt 里打开「AI 服务」，点「新建服务」，供应商选 DeepSeek，填入 API Key，点「保存并测试」。新建的服务保存后会直接用来做 AI 整理；以后要换，点另一张卡片就行，也可以在「AI 整理」页的「整理用的 AI」里选。AI 整理正在用的那张带绿色对勾，其他功能在用哪张写在卡片右下角。

用服务器模式的，如果服务器只做语音识别，SayIt 会自动改用你添加的服务。自建服务器有 AI 润色、但想用自己的模型，点你添加的那张卡片就行。

![SayIt 配置DeepSeek凭据](images/ai/sayit-config-deepseek-api.png)

### 通义千问

- API 地址：`https://dashscope.aliyuncs.com/compatible-mode`
- 模型：`qwen3.8-flash`（也可以选上一代 `qwen3.6-flash`，实测快一百毫秒左右）
- 获取 API Key：[百炼平台](https://bailian.console.aliyun.com/?spm=a2c4g.11186623.0.0.60905ec6iyaRqr&tab=model#/api-key)

![阿里百炼API](images/ai/ali-bailian-api.png)

## 3. 补充说明

**关于思考模式**

很多模型默认开启思考（thinking / reasoning），延迟会飙升到 2~7 秒，而语音输入要的是越快出字越好，润色这种短文本任务并不需要模型先想一轮。

SayIt 会自动关闭思考，无需用户配置：请求里会带上各家格式的关闭参数，端点认哪个就哪个生效。OpenAI 官方和 Azure OpenAI 不接受未知参数，SayIt 只对 GPT-6 系模型发 `reasoning_effort: none`，其他模型不发；Groq 上的 gpt-oss 不能关思考，按最低档 `low` 发。上表中的延迟数据是关闭思考后的结果。

**关于豆包 AI**

豆包的语音识别是目前中文场景下最好的，推荐使用。但豆包的文本模型延迟很不稳定，不适合做润色。建议语音识别用豆包，AI 润色用 DeepSeek。

**质量对比**

DeepSeek 和通义千问都能正确去口癖、识别列表结构、纠正专有名词大小写（DeepSeek、ChatGPT、OpenAI 等）。DeepSeek Flash 在专有名词纠正和格式化方面更稳定，输出更简洁。