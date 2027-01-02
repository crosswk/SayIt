from pathlib import Path


ROOT = Path(__file__).resolve().parents[3]
ASR_DOC = ROOT / "docs" / "SayIt 语音识别配置.md"


def test_readmes_explain_local_hotword_support():
    for name in ("README.md", "README.zh-CN.md"):
        text = (ROOT / name).read_text(encoding="utf-8")
        hotwords = next(
            (line for line in text.splitlines() if line.startswith(("- **Hotwords", "- **热词"))),
            "",
        )
        assert hotwords, name
        for model in ("Qwen3-ASR", "Fun-ASR Nano", "SenseVoice"):
            assert model in hotwords, (name, model)


def test_asr_doc_keeps_hotword_support_matrix():
    text = ASR_DOC.read_text(encoding="utf-8")
    rows = []
    for line in text.splitlines():
        if line.startswith("| 本地"):
            provider, delivery, note = line.strip().strip("|").split("|", 2)
            rows.append((provider.strip(), delivery.strip(), note.strip()))

    for model, expected in (
        ("Qwen3-ASR", "发送"),
        ("Fun-ASR Nano", "发送"),
        ("SenseVoice", "不发送"),
    ):
        matches = [(delivery, note) for provider, delivery, note in rows if model in provider]
        assert len(matches) == 1, model
        delivery, note = matches[0]
        assert delivery == expected, model
        if expected == "发送":
            assert "最多 50 个" in note, model

    assert "写法还原" in text
