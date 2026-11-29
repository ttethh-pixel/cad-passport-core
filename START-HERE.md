# Установка и разработка T-FLEX MCP

Комплект рассчитан на Windows x64 и T-FLEX CAD 17 x64. Мост собран с API версии 17.1.33.0. В архив входят готовый мост, MCP, чат, Python с Tcl/Tk и Pillow, Tesseract и подписанный установщик Node.js x64. Контрольные суммы DLL и Node.js записаны в `PACKAGE.json`.

## Запуск на другом ПК

1. Распакуйте ZIP в постоянный каталог, например `C:\TflexMcp`. Сохраните документы и закройте T-FLEX CAD.
2. Запустите `Install-MCP.cmd` и подтвердите UAC. Установщик найдёт T-FLEX CAD 17 x64, установит Node.js, если подходящей версии ещё нет, и зарегистрирует мост и кнопку чата. При нескольких установках выберите нужную. Для нестандартного пути, которого нет среди найденных, укажите папку CAD с каталогом `Program`.
3. Откройте CAD и выберите **ИИ-ассистент → Открыть чат**. Чат проверит мост и выбранного провайдера. Для Codex установите Codex и войдите в аккаунт. Для API укажите адрес, модель и ключ в окне **Подключение → Сохранить и проверить**. В режиме API чат отправит модели короткий тестовый запрос. [Codex](https://developers.openai.com/codex/app)
4. Для подключения непосредственно из приложения Codex откройте PowerShell и выполните следующие команды из каталога комплекта.

   ```powershell
   $node = (Get-Command node.exe -CommandType Application).Source
   $server = (Resolve-Path .\mcp\engineer-server.mjs).Path
   codex mcp add tflex -- "$node" "$server"
   codex mcp list
   ```

5. Откройте новый локальный чат Codex. Проверьте обнаружение CAD и закрепите пустую тестовую деталь. Тест подключения и инструкция отката описаны в [README](README.md).

## Компиляция и проверка

Для сборки используйте установленный T-FLEX CAD 17 с его API и [.NET Framework 4.7.2 Developer Pack](https://dotnet.microsoft.com/en-us/download/dotnet-framework/net472). Для работы с историей Git клонируйте репозиторий и проверьте коммит из `PACKAGE.json`. Для пересборки из распакованного ZIP сохраните заводскую DLL отдельно, так как компиляция записывает новый файл в `bridge\Bin\Release`.

```powershell
.\Build.ps1 -TflexRoot 'D:\Program Files\T-FLEX CAD'
node --test tests/*.test.mjs
.\python\python.exe -B -m unittest discover -s src
.\python\python.exe -B -m unittest discover -s tests
```

Для установки пересобранной DLL закройте CAD и запустите `Install.ps1 -TflexRoot '<корень CAD>'` в PowerShell администратора. `Install-MCP.cmd` сверяет контрольную сумму исходной DLL из ZIP. После пересборки выполните живую проверку моста в отдельной тестовой детали. [Журнал приёмки](docs/VALIDATION.md)

Личные модели, пароли, текущие PID и история локальных паспортов переносятся отдельно. Для паспортов используйте `%LOCALAPPDATA%\TflexAssistant\drawing-passports`. Для подключения на новом ПК заново войдите в Codex или настройте API.
