# tflex-mcp + плагин — снимок исходников

Снимок конвейера T-FLEX MCP и его DSH-плагина, скопированный из рабочего дерева
`T-FLEX-mcp-chat-qwen-bench` (версия — см. `VERSION`) и обёртки бандла
`...\default-workspace\tflex-mcp`. Собрано: 2026-12-11. Только исходники и конфиги;
артефакты сборки и scratch исключены.

## Что здесь (структура = зеркало репозитория, чтобы относительные пути работали)
| Папка/файл | Что это |
| --- | --- |
| `mcp/` | Node-рантайм MCP: `engineer-server.mjs` (stdio-сервер), все модули, `catalog.mjs` (каталог операций), `building-instructions.txt` (системный промпт плагина), `TflexDrawingOcr.exe` (офлайн OCR/растр-воркер) |
| `bridge/` | C# in-process мост в T-FLEX (`Engineering*.cs`, `BridgePlugin.cs`, `BridgeServer.cs`, `TflexCodexBridge.csproj`, `.tfa`) без `Bin/obj` |
| `src/` | исходники чата/GUI (C#) без `obj/bin` |
| `catalog/` | индекс проверенных рецептов (`checked-recipes/index.json`) |
| `docs/` | справочники: `BUILDING.md`, `OPERATIONS.md` (генерируемый), `ESKD-TRAINING.md`, `VALIDATION.md` и др. |
| `scripts/` | dev/QA-инструменты (в т.ч. `DrawingOcr.cs` — исходник OCR-воркера, `compare-drawing-ocr.mjs`, `eval-drawing-passport.mjs`, `evaluate-planning.py`). Python здесь — только офлайн-измерения, не рантайм |
| `dsh-plugin-bundle/` | обёртка бандла `@local/tflex-mcp` для DSH: `package.json`, `cordis.patch.yml` (запуск stdio-сервера), `skills/` (4 скила), `locale/`, `docs/DETAIL.md`, `icon.svg` |
| `dist/` | живой собранный `TflexAssistantBridge.dll` (для справки/развёртывания) |
| `*.ps1 / *.cmd` | сборка и установка: `Build.ps1`, `Install.ps1`, `Install-Package.ps1`, `install-tflex-plugin.ps1`, `Launch.cmd`, `Rollback.ps1` |
| `README.md`, `START-HERE.md`, `AGENTS.md`, `prd.md`, `VERSION` | общая документация проекта |

## Архитектура рантайма (операции — только через MCP)
1. DSH включает бандл `@local/tflex-mcp` → `dsh-mcp-client` запускает stdio-процесс
   `node .../mcp/engineer-server.mjs` (см. `dsh-plugin-bundle/cordis.patch.yml`).
2. `engineer-server.mjs` читает `building-instructions.txt` (→ `initialize.instructions`)
   и оркестрирует вызовы.
3. Геометрию изменяет только C#-мост `TflexAssistantBridge.dll` внутри процесса T-FLEX 17
   (все CAD-вызовы на CAD-диспетчерской нити; каждая мутация — со своим UUID и журналом).
4. Офлайн-разбор листа (OCR/линии/окружности/роли размеров) — `TflexDrawingOcr.exe`
   (WinRT OCR; цифровой режим требует отдельного `ocr-runtime/tesseract.exe` + `tessdata`).

## Перенос на другой Windows-ПК

Актуальный безопасный порядок: [DSH-PORTABLE.md](docs/DSH-PORTABLE.md). Скопируйте всю папку проекта без личных данных; упаковщик `scripts/pack-dsh-portable.py` необязателен. На целевом ПК выполните `Configure-DSH.ps1` и только затем явно установите локальный бандл в DSH. Скрипт настройки пишет только локальный патч. Жёстких путей разработчика и глобального `setx` больше нет; повторите настройку после перемещения комплекта. Не копируйте профиль, секреты и реестр экземпляров исходного ПК.

## Что НЕ включено и как вернуть
- `bridge/Bin`, `*/obj` — артефакты: пересобрать `Build.ps1` (T-FLEX при копировании DLL должен быть закрыт; установка — админ-воркер).
- `ocr-runtime/` (Tesseract + `tessdata/{eng,rus}.traineddata`) не входил в репозиторий — доставляется отдельно; без него числовые режимы OCR и `dimension_candidates` дают `ocr_unavailable` (запасной путь — модель через `tflex_ocr_with_model`/`tflex_ocr_commit`).
- `tests/`, `examples/`, `tasks/`, `dev/`, `.github/`, `installer-update/` намеренно опущены (есть в исходном дереве).
- Секретов нет: `cordis.patch.yml` не содержит ключей; учётки/токены не копировались.

## Быстрая установка переносимого комплекта

1. На целевом ПК выполните `Configure-DSH.ps1` (или передайте `-NodePath`).
2. Проведите offline smoke из инструкции, без CAD-изменений.
3. При необходимости отдельно вручную установите мост штатным `Install.ps1` с `-BridgeBuildDir .\dist`; сохраните документы и закройте CAD перед установкой.
4. Явно установите настроенный локальный бандл в DSH. Затем discover → connect выбранного PID → list documents → bind выбранной тестовой детали.
Полные команды и ограничения: [DSH-PORTABLE.md](docs/DSH-PORTABLE.md).
