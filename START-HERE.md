# Установка и разработка T-FLEX MCP

Комплект рассчитан на Windows x64 и испытан с T-FLEX CAD 17.1.33.0. В архив входят готовый мост, исходники C# и MCP, тесты, чат, Python с Tcl/Tk и Pillow, Tesseract с русским и английским языками, а также каталоги и документация. Версия исходников и SHA-256 проверенной DLL записаны в `PACKAGE.json`.

## Запуск на другом ПК

1. Установите T-FLEX CAD 17 x64 и Node.js 24 x64. Для режима Codex установите Codex и войдите в аккаунт. [Node.js](https://nodejs.org/en/download) · [Codex](https://developers.openai.com/codex/app)
2. Распакуйте ZIP в постоянный каталог, например `D:\TFlexChat`. Закройте все окна T-FLEX CAD. Запустите `Install-MCP.cmd`, укажите корень CAD с папкой `Program` и подтвердите UAC.
3. Откройте CAD. Для встроенного чата выберите **ИИ-ассистент → Открыть чат**. Для подключения непосредственно из Codex откройте PowerShell и выполните следующие команды из каталога комплекта.

   ```powershell
   $node = (Get-Command node.exe -CommandType Application).Source
   $server = (Resolve-Path .\mcp\engineer-server.mjs).Path
   codex mcp add tflex -- "$node" "$server"
   codex mcp list
   ```

4. Откройте новый локальный чат Codex. Проверьте обнаружение CAD и закрепите пустую тестовую деталь. Тест подключения и инструкция отката описаны в [README](README.md).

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
