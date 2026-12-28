from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Callable

from .config import AppConfig, ConfigStore, SettingsValidationError
from .ai_translator import AiTranslateError, AiTranslator
from .dictionary import DictionaryLookup, LookupNotFound, WordNotFound
from .dictionary_presenter import definition_payload, markdown_meaning
from .entry import added_response, normalize_meaning_style
from .grammar_service import analyze_grammar
from .markdown_writer import (
    ConcurrentWriteError,
    DuplicateEntry,
    create_section_atomic,
    ensure_not_duplicate,
    find_sections,
    normalize_section_name,
    restore_bytes_atomic,
    write_entry_atomic,
)
from .protocol import NATIVE_PROTOCOL_VERSION
from .reading_service import answer_reading
from .selection import InvalidSelection, normalize_selection
from .translator import BaiduTranslateError, BaiduTranslator
from .translation_service import preview_youdao, translate_ai, translate_selection
from .youdao import YoudaoTranslateError, YoudaoTranslator


class ClipperService:
    ACTIONS = {
        "get_settings",
        "browse_file",
        "save_settings",
        "test_connection",
        "test_youdao_translation",
        "test_ai_translation",
        "list_ai_models",
        "lookup_definition",
        "translate_selection",
        "analyze_grammar",
        "explain_context", "ask_reading",
        "add_entry",
        "select_section", "create_section", "create_section_and_add_entry",
        "open_dictionary_manager", "select_dictionary",
    }

    def __init__(
        self,
        config_store: ConfigStore,
        dictionary_path: Path,
        backup_root: Path,
        dictionary_factory: Callable = DictionaryLookup,
        translator_factory: Callable = BaiduTranslator,
        youdao_factory: Callable = YoudaoTranslator,
        file_picker: Callable[[str], str] | None = None,
        dictionary_repository=None,
        dictionary_manager_launcher: Callable[[], None] | None = None,
        ai_factory: Callable = AiTranslator,
    ):
        self.config_store = config_store
        self.dictionary_path = Path(dictionary_path)
        self.backup_root = Path(backup_root)
        self.dictionary_factory = dictionary_factory
        self.translator_factory = translator_factory
        self.youdao_factory = youdao_factory
        self.ai_factory = ai_factory
        self.file_picker = file_picker
        self.dictionary_repository = dictionary_repository
        self.dictionary_manager_launcher = dictionary_manager_launcher

    def handle(self, message: dict) -> dict:
        if not isinstance(message, dict) or message.get("action") not in self.ACTIONS:
            return self._error("invalid", "不支持的操作")
        try:
            action = message["action"]
            if action == "get_settings":
                return {"ok": True, "status": "ok", **self._public_settings()}
            if action == "open_dictionary_manager":
                return self._open_dictionary_manager()
            if action == "select_dictionary":
                return self._select_dictionary(message)
            if action == "browse_file":
                return self._browse_file(message)
            if action == "save_settings":
                return self._save_settings(message)
            if action == "test_connection":
                return self._test_connection()
            if action == "test_youdao_translation":
                return self._test_youdao_translation(message)
            if action == "test_ai_translation":
                return self._test_ai_translation(message)
            if action == "list_ai_models":
                return self._list_ai_models(message)
            if action == "lookup_definition":
                return self._lookup_definition(message)
            if action == "translate_selection":
                return self._translate_selection(message)
            if action == "analyze_grammar":
                return analyze_grammar(
                    str(message.get("text") or ""), self.config_store.load(), self.ai_factory,
                )
            if action in {"explain_context", "ask_reading"}:
                return answer_reading(message, self._current_config(), self.ai_factory)
            if action == "select_section":
                return self._select_section(message)
            if action in {"create_section", "create_section_and_add_entry"}:
                return self._create_section(message, action == "create_section_and_add_entry")
            return self._add_entry(message)
        except (SettingsValidationError, InvalidSelection, ValueError) as error:
            return self._error("invalid", str(error))
        except (LookupNotFound, BaiduTranslateError, YoudaoTranslateError, AiTranslateError) as error:
            return self._error("lookup_failed", str(error))
        except Exception:
            return self._error("write_failed", "本地服务发生未预期错误")

    def _browse_file(self, message: dict) -> dict:
        targets = {"chapter": "section", "news": "append", "section": "section", "append": "append"}
        target = targets.get(message.get("target"))
        if target is None or self.file_picker is None:
            return self._error("invalid", "文件选择请求无效")
        initial = str(message.get("initialPath") or "")
        selected = self.file_picker(initial)
        if not selected:
            return {"ok": False, "status": "cancelled", "message": "已取消"}
        path = self.config_store.validate_path(selected)
        result = {"ok": True, "status": "ok", "path": str(path)}
        if target == "section":
            result["sections"] = self._read_sections(path)
            result["chapters"] = [
                int(name.removeprefix("Chapter "))
                for name in result["sections"]
                if name.startswith("Chapter ") and name.removeprefix("Chapter ").isdigit()
            ]
        return result

    def _save_settings(self, message: dict) -> dict:
        try:
            existing = self.config_store.load()
        except SettingsValidationError:
            existing = None
        app_id = str(message.get("appId") or "").strip() or (existing.app_id if existing else "")
        secret_key = str(message.get("secretKey") or "").strip() or (existing.secret_key if existing else "")
        ai_settings = self._ai_settings(message, existing)
        if "translationProvider" not in message and not (app_id or secret_key):
            if ai_settings["ai_api_key"] and ai_settings["ai_model"] and (not existing or message.get("aiApiKey")):
                ai_settings["translation_provider"] = "ai"
            elif not existing:
                ai_settings["translation_provider"] = "off"
        new_youdao_app_key = str(message.get("youdaoAppKey") or "").strip()
        new_youdao_secret_key = str(message.get("youdaoSecretKey") or "").strip()
        if bool(new_youdao_app_key) != bool(new_youdao_secret_key):
            raise SettingsValidationError("修改有道凭据时必须同时填写 App Key 和 App Secret")
        youdao_app_key = new_youdao_app_key or (existing.youdao_app_key if existing else "")
        youdao_secret_key = new_youdao_secret_key or (
            existing.youdao_secret_key if existing else ""
        )
        # 未提交路径时保留原值，显式留空才取消对应的写入目标。
        section_file = message.get("sectionFile", message.get("chapterFile", getattr(existing, "section_file", "")))
        append_file = message.get("appendFile", message.get("newsFile", getattr(existing, "append_file", "")))
        selected = message.get("selectedSection") or ""
        if section_file and not selected:
            if message.get("selectedChapter"):
                selected = f"Chapter {int(message['selectedChapter'])}"
            elif existing and existing.section_file == section_file:
                selected = existing.selected_section
        dictionary_id = message.get("activeDictionary") or message.get("dictionaryId")
        previous_id = existing.dictionary_id if existing else self._default_config().dictionary_id
        if dictionary_id and dictionary_id not in (previous_id, "none"):
            self._require_dictionary(str(dictionary_id))
        config = AppConfig(
            section_file=section_file,
            append_file=append_file,
            selected_section=selected,
            app_id=app_id,
            secret_key=secret_key,
            youdao_app_key=youdao_app_key,
            youdao_secret_key=youdao_secret_key,
            **ai_settings,
            dictionary_id=str(dictionary_id or previous_id),
        )
        self.config_store.save(config, previous=existing)
        return {"ok": True, "status": "saved", **self._public_settings()}

    def _ai_settings(self, message: dict, existing: AppConfig | None) -> dict:
        defaults = {
            "translation_provider": ("translationProvider", "traditional"),
            "ai_protocol": ("aiProtocol", "responses"),
            "ai_endpoint": ("aiEndpoint", "https://api.openai.com/v1"),
            "ai_model": ("aiModel", ""),
        }
        values = {
            field: str(message.get(key, getattr(existing, field, default))).strip()
            for field, (key, default) in defaults.items()
        }
        new_key = str(message.get("aiApiKey") or "").strip()
        values["ai_api_key"] = new_key or (existing.ai_api_key if existing else "")
        if existing and existing.ai_api_key and not new_key:
            from .ai_translator import resolve_endpoint
            endpoint = resolve_endpoint(values["ai_endpoint"], values["ai_protocol"])
            if endpoint != existing.ai_endpoint or values["ai_protocol"] != existing.ai_protocol:
                raise SettingsValidationError("更换 AI 地址或协议时，请重新填写 API Key")
        return values

    def _list_ai_models(self, message: dict) -> dict:
        try:
            existing = self.config_store.load()
        except SettingsValidationError:
            existing = None
        settings = self._ai_settings(message, existing)
        config = AppConfig("", "", "", "", "", **settings)
        models = self.ai_factory(config).list_models()
        return {"ok": True, "status": "ok", "models": models}

    def _test_connection(self) -> dict:
        config = self._current_config()
        checks = []
        if self._dictionary_available(config.dictionary_id):
            checks.append("离线词典")
        for path, label in ((config.section_file, "章节笔记"), (config.append_file, "末尾追加笔记")):
            if path:
                self.config_store.validate_path(path)
                checks.append(label)
        if config.translation_provider == "ai":
            self.ai_factory(config).translate("Connection test.")
            checks.append("AI 翻译")
        elif config.translation_provider == "traditional":
            self.translator_factory(config.app_id, config.secret_key).translate("test")
            checks.append("百度翻译")
        if not checks:
            return self._error("invalid", "请先安装并选择离线词典，或保存翻译服务设置")
        return {"ok": True, "status": "ok", "message": "、".join(checks) + "可用"}

    def _test_youdao_translation(self, message: dict) -> dict:
        return preview_youdao(
            str(message.get("text") or ""), self.config_store.load(), self.youdao_factory)

    def _lookup_definition(self, message: dict) -> dict:
        word = normalize_selection(str(message.get("text") or ""))
        config = self._current_config()
        multilingual = message.get("multilingual") is True
        if config.dictionary_id == "none" and config.translation_provider == "ai":
            return translate_ai(word, config, self.ai_factory, multilingual)
        try:
            entry = self._lookup_entry(config, word)
        except WordNotFound:
            if not multilingual or config.translation_provider != "ai":
                raise
            return translate_ai(word, config, self.ai_factory, multilingual)
        payload = definition_payload(entry)
        if not payload["groups"]:
            translation = self._translate_word(config, word)
            source = "ai" if config.translation_provider == "ai" else "baidu"
            payload.update({
                "source": source, "sourceId": source,
                "sourceName": f"AI 翻译 · {config.ai_model}" if source == "ai" else "百度翻译",
                "groups": [{"partOfSpeech": "释义", "definitions": [translation]}],
            })
        return {"ok": True, "status": "ok", "definition": payload}

    def _translate_word(self, config: AppConfig, word: str) -> str:
        if config.translation_provider == "off":
            raise LookupNotFound("离线词典没有该词的释义，在线翻译已关闭")
        if config.translation_provider == "ai":
            return self.ai_factory(config).translate(word)
        return self.translator_factory(config.app_id, config.secret_key).translate(word)

    def _translate_selection(self, message: dict) -> dict:
        return translate_selection(
            str(message.get("text") or ""), self._current_config(),
            self.translator_factory, self.youdao_factory, self.ai_factory,
            multilingual=message.get("multilingual") is True,
        )

    def _test_ai_translation(self, message: dict) -> dict:
        result = translate_selection(
            str(message.get("text") or ""),
            replace(self.config_store.load(), translation_provider="ai"),
            self.translator_factory, self.youdao_factory, self.ai_factory,
            multilingual=message.get("multilingual") is True,
        )
        return {
            "ok": True, "status": "ok", "preview": result["translation"],
            "message": "AI 翻译成功（结果仅预览，不会写入）",
        }

    def _add_entry(self, message: dict) -> dict:
        target = {"chapter": "section", "news": "append"}.get(
            message.get("target"), message.get("target")
        )
        if target not in {"section", "append"}:
            return self._error("invalid", "写入目标无效")
        meaning_style = normalize_meaning_style(message.get("meaningStyle"))
        word = normalize_selection(str(message.get("text") or ""))
        config = self.config_store.load()
        try:
            path = self.config_store.validate_path(
                config.section_file if target == "section" else config.append_file
            )
            section = str(message.get("sectionName") or config.selected_section) if target == "section" else None
            ensure_not_duplicate(path, target, section, word)
            dictionary_entry = self._lookup_entry(config, word)
            meaning = markdown_meaning(dictionary_entry) or self._translate_word(config, word)
            result = write_entry_atomic(
                path,
                target,
                section,
                word,
                dictionary_entry.phonetic,
                meaning,
                self.backup_root,
                meaning_style,
            )
            label = section if target == "section" else "笔记末尾"
            return added_response(word, result.number, label, meaning_style=meaning_style)
        except DuplicateEntry as error:
            return self._error("duplicate", str(error))
        except (LookupNotFound, BaiduTranslateError) as error:
            return self._error("lookup_failed", str(error))
        except ConcurrentWriteError as error:
            return self._error("conflict", str(error))
        except OSError:
            return self._error("write_failed", "Markdown 文件写入失败")

    def _select_section(self, message: dict) -> dict:
        config = self.config_store.load()
        name = normalize_section_name(str(message.get("sectionName") or ""))
        self.config_store.validate_path(config.section_file)
        self.config_store.save(replace(config, selected_section=name), previous=config)
        return {"ok": True, "status": "selected", **self.config_store.public_settings()}

    def _create_section(self, message: dict, add_entry: bool) -> dict:
        config = self.config_store.load()
        name = normalize_section_name(str(message.get("sectionName") or ""))
        path = self.config_store.validate_path(config.section_file)
        original = path.read_bytes()
        entry = None
        word = ""
        meaning_style = normalize_meaning_style(message.get("meaningStyle"))
        if add_entry:
            word = normalize_selection(str(message.get("text") or ""))
            dictionary_entry = self._lookup_entry(config, word)
            meaning = markdown_meaning(dictionary_entry) or self._translate_word(config, word)
            entry = (word, dictionary_entry.phonetic, meaning, meaning_style)
        result = create_section_atomic(path, name, self.backup_root, entry)
        try:
            self.config_store.save(replace(config, selected_section=name), previous=config)
        except Exception:
            restore_bytes_atomic(path, original)
            raise
        response = (
            added_response(word, result.number, name, meaning_style=meaning_style, created=True)
            if add_entry
            else {"ok": True, "status": "created", "message": f"已创建 {name}"}
        )
        return {**self._public_settings(), **response}

    def _lookup_entry(self, config: AppConfig, word: str):
        if config.dictionary_id == "none":
            raise LookupNotFound("请先在通用设置中选择离线词典")
        if self.dictionary_repository:
            return self.dictionary_repository.lookup(config.dictionary_id, word)
        return self.dictionary_factory(self.dictionary_path).lookup(word)

    def _require_dictionary(self, dictionary_id: str) -> None:
        if self.dictionary_repository:
            self.dictionary_repository.require_installed(dictionary_id)
        elif not self.dictionary_path.is_file():
            raise LookupNotFound("离线词典尚未安装")

    def _dictionary_available(self, dictionary_id: str) -> bool:
        if dictionary_id == "none":
            return False
        try:
            self._require_dictionary(dictionary_id)
        except LookupNotFound:
            return False
        return True

    def _dictionaries(self) -> list[dict]:
        if self.dictionary_repository:
            return self.dictionary_repository.list_packs()
        return [{"id": "ecdict", "name": "ECDICT", "installed": self.dictionary_path.is_file()}]

    def _default_config(self, packs: list[dict] | None = None) -> AppConfig:
        # 首次运行只读取已安装的词典，无需先保存凭据或写入配置文件。
        if packs is None:
            packs = self._dictionaries()
        first = next((pack["id"] for pack in packs if pack["installed"]), "none")
        return AppConfig("", "", "", "", "", dictionary_id=first, translation_provider="off")

    def _current_config(self) -> AppConfig:
        return self.config_store.load() if self.config_store.path.is_file() else self._default_config()

    def _select_dictionary(self, message: dict) -> dict:
        config = self._current_config()
        dictionary_id = str(message.get("dictionaryId") or message.get("activeDictionary") or "")
        if dictionary_id != "none":
            if not self.dictionary_repository and dictionary_id != "ecdict":
                raise LookupNotFound("未知的离线词典")
            self._require_dictionary(dictionary_id)
        self.config_store.save(replace(config, dictionary_id=dictionary_id), previous=config)
        return {"ok": True, "status": "selected", **self._public_settings()}

    def _public_settings(self) -> dict:
        packs = self._dictionaries()
        first_run = not self.config_store.path.is_file()
        settings = self.config_store.public_settings(self._default_config(packs) if first_run else None)
        settings["firstRun"] = first_run
        settings["protocolVersion"] = NATIVE_PROTOCOL_VERSION
        settings["dictionaries"] = packs
        return settings

    def _open_dictionary_manager(self) -> dict:
        if self.dictionary_manager_launcher is None:
            return self._error("invalid", "词典下载器不可用")
        self.dictionary_manager_launcher()
        return {"ok": True, "status": "opened", "message": "已打开离线词典下载器"}

    def _read_sections(self, path: Path) -> list[str]:
        data = path.read_bytes()
        text = data.decode("utf-8-sig" if data.startswith(b"\xef\xbb\xbf") else "utf-8")
        return find_sections(text)

    @staticmethod
    def _error(status: str, message: str) -> dict:
        return {"ok": False, "status": status, "message": message}
