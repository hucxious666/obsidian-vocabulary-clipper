from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Protocol

from .markdown_writer import find_sections, normalize_section_name
from .ai_translator import resolve_endpoint


class SettingsValidationError(ValueError):
    pass


class Protector(Protocol):
    def protect(self, value: str) -> str: ...
    def unprotect(self, value: str) -> str: ...


@dataclass(frozen=True)
class AppConfig:
    section_file: str
    append_file: str
    selected_section: str
    app_id: str
    secret_key: str
    youdao_app_key: str = ""
    youdao_secret_key: str = ""
    dictionary_id: str = "ecdict"
    translation_provider: str = "traditional"
    ai_protocol: str = "responses"
    ai_endpoint: str = "https://api.openai.com/v1"
    ai_model: str = ""
    ai_api_key: str = field(default="", repr=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "section_file", str(self.section_file or "").strip())
        object.__setattr__(self, "append_file", str(self.append_file or "").strip())
        selected = ""
        if self.section_file and self.selected_section != "":
            selected = (
                f"Chapter {int(self.selected_section)}"
                if isinstance(self.selected_section, int)
                else normalize_section_name(self.selected_section)
            )
        object.__setattr__(self, "selected_section", selected)
        dictionary_id = str(self.dictionary_id or "ecdict").strip()
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,49}", dictionary_id):
            raise ValueError("词典标识无效")
        object.__setattr__(self, "dictionary_id", dictionary_id)
        if self.translation_provider not in {"off", "traditional", "ai"}:
            raise ValueError("翻译来源无效")
        object.__setattr__(self, "ai_endpoint", resolve_endpoint(self.ai_endpoint, self.ai_protocol))
        object.__setattr__(self, "ai_model", self.ai_model.strip())
        object.__setattr__(self, "ai_api_key", self.ai_api_key.strip())
        if len(self.ai_model) > 200 or any(ord(c) < 32 for c in self.ai_model):
            raise ValueError("AI 模型名称无效")
        if self.ai_api_key and (not self.ai_api_key.isascii() or any(c.isspace() for c in self.ai_api_key)):
            raise ValueError("AI API Key 不能包含空白或非 ASCII 字符")

    @property
    def chapter_file(self) -> str:
        return self.section_file

    @property
    def news_file(self) -> str:
        return self.append_file

    @property
    def selected_chapter(self) -> int:
        prefix = "Chapter "
        number = self.selected_section.removeprefix(prefix)
        return int(number) if self.selected_section.startswith(prefix) and number.isdecimal() else 0


class ConfigStore:
    def __init__(self, path: Path, protector: Protector):
        self.path = Path(path)
        self.protector = protector

    def validate_path(self, value: str | Path) -> Path:
        if not value:
            raise SettingsValidationError("请先在设置中选择对应的 Markdown 笔记")
        path = Path(value).expanduser()
        if not path.is_absolute() or path.suffix.casefold() != ".md" or not path.is_file():
            raise SettingsValidationError("请选择现有的 Markdown 文件")
        return path.resolve()

    def _sections(self, path: Path) -> list[str]:
        try:
            data = path.read_bytes()
            text = data.decode("utf-8-sig" if data.startswith(b"\xef\xbb\xbf") else "utf-8")
        except UnicodeError as error:
            raise SettingsValidationError("Markdown 文件必须使用 UTF-8 编码") from error
        return find_sections(text)

    def save(self, config: AppConfig, *, previous: AppConfig | None = None) -> None:
        # 笔记移位后仍可更新翻译配置，但不能借此指定无效的新路径或章节。
        section_file = config.section_file
        selected = config.selected_section
        if section_file:
            try:
                path = self.validate_path(section_file)
            except SettingsValidationError:
                if (not previous or previous.section_file != section_file
                        or previous.selected_section != selected):
                    raise
            else:
                section_file = str(path)
                sections = self._sections(path)
                if not sections:
                    raise SettingsValidationError("章节笔记中没有可选章节，请先添加二级标题")
                # 手动输入文件路径时，与“浏览”选择文件一样默认选中最后一章。
                target = (selected or sections[-1]).casefold()
                selected = next((name for name in sections if name.casefold() == target), None)
                if selected is None:
                    raise SettingsValidationError("所选章节不存在")
        append_file = config.append_file
        if append_file:
            try:
                append_file = str(self.validate_path(append_file))
            except SettingsValidationError:
                if not previous or previous.append_file != append_file:
                    raise
        if bool(config.app_id.strip()) != bool(config.secret_key.strip()):
            raise SettingsValidationError("百度 APP ID 和密钥必须同时填写")
        if config.translation_provider == "traditional" and not config.app_id.strip():
            raise SettingsValidationError("当前选择了百度翻译，请填写 APP ID 和密钥，或切换到 AI 翻译")
        if config.translation_provider == "ai" and (not config.ai_api_key or not config.ai_model):
            raise SettingsValidationError("请填写 AI API Key 和模型名称")
        if bool(config.youdao_app_key.strip()) != bool(config.youdao_secret_key.strip()):
            raise SettingsValidationError("有道 App Key 和 App Secret 必须同时填写")
        payload = {
            "section_file": section_file,
            "append_file": append_file,
            "selected_section": selected,
            "dictionary_id": config.dictionary_id,
            "translation_provider": config.translation_provider,
            "ai_protocol": config.ai_protocol,
            "ai_endpoint": config.ai_endpoint,
            "ai_model": config.ai_model,
            "credentials": {
                "id": self.protector.protect(config.app_id.strip()),
                "key": self.protector.protect(config.secret_key.strip()),
            },
        }
        if config.ai_api_key:
            payload["ai_credentials"] = {"key": self.protector.protect(config.ai_api_key)}
        if config.youdao_app_key.strip():
            payload["youdao_credentials"] = {
                "id": self.protector.protect(config.youdao_app_key.strip()),
                "key": self.protector.protect(config.youdao_secret_key.strip()),
            }
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        temporary.replace(self.path)

    def load(self) -> AppConfig:
        if not self.path.is_file():
            raise SettingsValidationError("请先完成扩展设置")
        payload = json.loads(self.path.read_text(encoding="utf-8"))
        credentials = payload.get("credentials") or {}
        youdao_credentials = payload.get("youdao_credentials") or {}
        selected = payload.get("selected_section") or ""
        if not selected and "selected_chapter" in payload:
            selected = f"Chapter {int(payload['selected_chapter'])}"
        # 查词和翻译不依赖笔记是否在线；仅在实际访问文件时校验路径。
        return AppConfig(
            section_file=payload.get("section_file", payload.get("chapter_file", "")),
            append_file=payload.get("append_file", payload.get("news_file", "")),
            selected_section=str(selected),
            app_id=self._unprotect_optional(credentials.get("id", "")),
            secret_key=self._unprotect_optional(credentials.get("key", "")),
            youdao_app_key=self._unprotect_optional(youdao_credentials.get("id", "")),
            youdao_secret_key=self._unprotect_optional(youdao_credentials.get("key", "")),
            dictionary_id=str(payload.get("dictionary_id") or "ecdict"),
            translation_provider=str(payload.get("translation_provider") or "traditional"),
            ai_protocol=str(payload.get("ai_protocol") or "responses"),
            ai_endpoint=str(payload.get("ai_endpoint") or "https://api.openai.com/v1"),
            ai_model=str(payload.get("ai_model") or ""),
            ai_api_key=self._unprotect_optional((payload.get("ai_credentials") or {}).get("key", "")),
        )

    def public_settings(self, config: AppConfig | None = None) -> dict:
        config = config or self.load()
        unavailable = []
        sections = []
        if config.section_file:
            try:
                sections = self._sections(self.validate_path(config.section_file))
            except (SettingsValidationError, OSError):
                sections = [config.selected_section]
                unavailable.append("章节笔记")
        if config.append_file:
            try:
                self.validate_path(config.append_file)
            except (SettingsValidationError, OSError):
                unavailable.append("末尾追加笔记")
        settings = {
            "sectionFile": config.section_file,
            "appendFile": config.append_file,
            "selectedSection": config.selected_section,
            "sections": sections,
            "chapterFile": config.section_file,
            "newsFile": config.append_file,
            "selectedChapter": config.selected_chapter,
            "chapters": [
                int(name.removeprefix("Chapter ")) for name in sections
                if name.startswith("Chapter ") and name.removeprefix("Chapter ").isdigit()
            ],
            "credentialsConfigured": bool(config.app_id and config.secret_key),
            "youdaoCredentialsConfigured": bool(
                config.youdao_app_key and config.youdao_secret_key
            ),
            "activeDictionary": config.dictionary_id,
            "translationProvider": config.translation_provider,
            "aiProtocol": config.ai_protocol,
            "aiEndpoint": config.ai_endpoint,
            "aiModel": config.ai_model,
            "aiCredentialsConfigured": bool(config.ai_api_key),
        }
        if unavailable:
            settings["message"] = f"{'、'.join(unavailable)}不可用。翻译不受影响，写入前请重新选择文件。"
        return settings

    def _unprotect_optional(self, value: str) -> str:
        return self.protector.unprotect(value) if value else ""
