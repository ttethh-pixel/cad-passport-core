using System;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;

namespace TflexCodexBridge
{
    internal sealed class AssistantGuide : Form
    {
        private sealed class Topic
        {
            internal readonly string Title, Text, Example, Screenshot;
            internal Topic(string title, string text, string example = "", string screenshot = "")
            { Title = title; Text = text; Example = example; Screenshot = screenshot; }
            public override string ToString() { return Title; }
        }

        private static readonly Topic[] Topics =
        {
            new Topic("1. Первый запуск",
@"1. В T-FLEX откройте вкладку «ИИ-ассистент» и нажмите «Открыть чат».
2. Нажмите шестерёнку, откройте «Подключение» и выберите API, заполните настройки и нажмите «Сохранить и проверить».
3. Выберите MCP для пошаговых операций или Codemode для запуска подходящего проверенного рецепта.
4. Напишите задание. Когда построение закончится, чат предложит сохранить GRB.

Слева в справке находятся главы. Введите слово в поле поиска, чтобы найти нужную кнопку или сценарий. Иллюстрации открываются прямо в статье. Команду из примера можно скопировать и вставить в чат.

Короткие задания удобнее начинать с «Построй модель», «Сделай чертёж по модели» или точного описания геометрии."),
            new Topic("2. Подключение через API",
@"Откройте быстрые настройки шестерёнкой. В «Подключении» выберите API. Введите базовый URL, точный идентификатор модели и API-ключ. URL и имя модели выдаёт поставщик или администратор сети. Например, https://api.example.org/v1 и vision-model на скриншоте — демонстрационные значения. Ключ вводите в поле настроек.

Для работы с изображениями выберите модель, которая их принимает. Если доступна только текстовая модель, включите «Текстовый паспорт для модели без поддержки изображений». В этом режиме модель получает результаты OCR и может попросить подтвердить геометрию.

«Дополнительные настройки MCP» показывают пути и целевой процесс. При запуске из CAD процесс подставляется автоматически. Сохраните настройки и дождитесь результата проверки подключения.",
                screenshot: "api"),
            new Topic("3. Кнопки чата и карточка задачи",
@"Шестерёнка открывает быстрые настройки. В них находятся подключение, режим MCP/Codemode, подтверждения, журналы и тема. Escape закрывает панель, «Назад» возвращает из настроек подключения.
Закрепление размещает чат рядом с T-FLEX. Минус сворачивает чат, крестик закрывает окно. При откреплении, сворачивании и закрытии T-FLEX возвращается на прежнее место, если вы сами его не переместили.
Плюс в верхней строке начинает новый диалог. Кнопка документа открывает список моделей и чертежей. Кнопка со стрелкой обновляет сведения. При выделении в CAD рядом с именем документа может отображаться тип элемента.
Освободить MCP завершает подключение к сеансу. Стоп запрашивает остановку задачи. Дождитесь результата текущей операции и проверьте состояние детали.
Проверить геометрию читает параметры закреплённой детали. Журналы показывают обращения к CAD и их исходы.
Через «Журналы» можно подготовить копию задания. Команда «Повторить задание из пакета…» открывает replay.json. Можно повторить чертёж по сохранённой модели, построение по изображению и проверенные операции с одним выделенным элементом. Исходные файлы остаются в пакете. Новый GRB и отчёт появляются в отдельной подпапке output.
Плюс под полем ввода добавляет изображение. Наведите указатель на миниатюру, чтобы открыть или убрать её. Стрелка вверх или Ctrl+Enter запускает задание.
Авто — настраивает глубину разбора чертежа. Быстро даёт краткую сверку, Подробно запрашивает более полный разбор.
Разрешить все — автоматически разрешает типовые операции в целевом документе. Спрашивать подтверждение показывает отдельный запрос. Кнопка «Разрешить все» в этом запросе действует для оставшихся операций задачи.
Выбрать документ появляется при нескольких подходящих моделях или чертежах. Ответить продолжает уточнение в той же карточке.
Нажмите на закреплённый прогресс, чтобы раскрыть план с таймерами. «Подробнее» открывает вызовы и ошибки. Ссылка в строке паспорта показывает размеры, источники и допущения.
Для нового документа «Сохранить…» открывает выбор папки и имени GRB. Для уже сохранённого документа можно записать изменения в текущий файл или создать отдельную копию. «Позже» оставляет документ открытым.",
                screenshot: "chat"),
            new Topic("4. Модель по изображению чертежа",
@"1. Нажмите плюс под полем ввода и добавьте читаемое изображение листа, включая нужные виды и разрезы.
2. Отправьте команду ниже. Чат сверит размеры, сохранит паспорт и начнёт строить модель.
3. При уточнении ответьте под вопросом в карточке. Фраза «всё додумай» разрешает обоснованные допущения; они записываются в паспорт.
4. Проверьте размеры, число тел и ключевые элементы, затем сохраните GRB через кнопку в карточке.

Для проверенного рецепта Codemode может сгруппировать операции. Если подходящего рецепта нет, чат может построить доступные элементы пошагово.",
                "Построй модель по приложенному чертежу. Проверь габариты, отверстия и глубины."),
            new Topic("5. Чертёж из открытой модели",
@"1. Откройте нужную 3D-модель в T-FLEX.
2. Отправьте пример команды. Если подходящая модель одна, чат подхватит её автоматически. При нескольких нажмите «Выбрать документ».
3. Чтобы выбрать формат и масштаб перед построением, отправьте «Сделай чертёж по модели с предпросмотром». Выберите компоновку и нажмите «Применить». Проверьте состав видов, разрезов, размеры и выноски. Перечень операций и результаты проверки доступны в карточке.
4. Если нужен PDF, явно добавьте к заданию просьбу об экспорте. Для рабочего выпуска проверьте оформление и записи, которые чат перечислит отдельно.",
                "Сделай чертёж по модели. Поставь основные размеры и выноски по ЕСКД."),
            new Topic("6. Модель по текстовому заданию",
@"Для текстового построения задайте форму, размеры, базы и координаты. В примере центр плиты — начало координат X/Y, толщину откладывают вдоль Z.

После построения сверьте, что получено одно тело 40 × 30 × 10 мм с двумя сквозными каналами. При необходимости попросите проверить координаты центров, диаметры и объём. Чат предложит сохранить деталь в GRB.",
                "Построй плиту 40 × 30 × 10 мм. Центр плиты по X/Y в начале координат, толщина вдоль Z. Два сквозных отверстия Ø6 и Ø8 с центрами (−10; 0) и (10; 0). Проверь результат."),
            new Topic("7. Если что-то остановилось",
@"Ошибка соединения с ИИ — проверьте, что выбран API, адрес и идентификатор модели указаны верно, а ключ действителен, если его требует поставщик. В корпоративной сети уточните у администратора, разрешён ли адрес API.
Ошибка подготовки паспорта — проверьте формат и читаемость изображения. Для листа подходят локальные PNG, JPG и BMP.
Жду ответа — ответьте под вопросом в текущей карточке. Для выбора источника используйте кнопку «Выбрать документ».
Ошибка операции CAD — откройте «Подробнее» и журнал. Если исход операции неизвестен, сначала проверьте состояние модели. Затем продолжите по её актуальному состоянию.
Если пункт «Открыть чат» отсутствует, перезапустите T-FLEX после установки и проверьте список приложений. Пункт «Инструкции» доступен в той же вкладке.")
        };

        private readonly TextBox search = new TextBox();
        private readonly ListBox topics = new ListBox();
        private readonly FlowLayoutPanel article = new FlowLayoutPanel();
        private readonly Label heading = new Label { AutoSize = true, UseMnemonic = false };
        private readonly Label articleText = new Label { AutoSize = true, UseMnemonic = false };
        private readonly Label remainingText = new Label { AutoSize = true, UseMnemonic = false };
        private readonly PictureBox screenshot = new PictureBox();
        private readonly Button previous = new Button { Text = "Назад", AutoSize = true };
        private readonly Button next = new Button { Text = "Далее", AutoSize = true };
        private readonly Button copy = new Button { Text = "Скопировать команду", AutoSize = true };
        private readonly Label feedback = new Label { AutoSize = true, Margin = new Padding(10, 8, 4, 4) };

        internal AssistantGuide()
        {
            Text = "Инструкции · ИИ-ассистент T-FLEX";
            ClientSize = new Size(1040, 710);
            MinimumSize = new Size(980, 580);
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Dpi;
            Font = new Font("Segoe UI", 10);
            var navigation = new Panel { Dock = DockStyle.Left, Width = 272, Padding = new Padding(12) };
            var label = new Label { Text = "Поиск по инструкциям", Dock = DockStyle.Top, Height = 27 };
            search.Dock = DockStyle.Top;
            topics.Dock = DockStyle.Fill;
            topics.IntegralHeight = false;
            navigation.Controls.Add(topics);
            navigation.Controls.Add(search);
            navigation.Controls.Add(label);
            var content = new Panel { Dock = DockStyle.Fill, Padding = new Padding(12) };
            article.Dock = DockStyle.Fill;
            article.AutoScroll = true;
            article.FlowDirection = FlowDirection.TopDown;
            article.WrapContents = false;
            article.BackColor = SystemColors.Window;
            article.Padding = new Padding(12);
            heading.Font = new Font(Font.FontFamily, 16, FontStyle.Bold);
            heading.Margin = new Padding(0, 0, 0, 12);
            articleText.Margin = new Padding(0);
            screenshot.SizeMode = PictureBoxSizeMode.AutoSize;
            screenshot.Margin = new Padding(0, 16, 0, 16);
            remainingText.Margin = new Padding(0);
            article.Controls.Add(heading);
            article.Controls.Add(articleText);
            article.Controls.Add(screenshot);
            article.Controls.Add(remainingText);
            article.ClientSizeChanged += delegate { FitArticleText(); };
            var controls = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 47, Padding = new Padding(0, 5, 0, 0) };
            controls.Controls.Add(previous);
            controls.Controls.Add(next);
            controls.Controls.Add(copy);
            controls.Controls.Add(feedback);
            content.Controls.Add(article);
            content.Controls.Add(controls);
            Controls.Add(content);
            Controls.Add(navigation);
            search.TextChanged += delegate { Filter(); };
            topics.SelectedIndexChanged += delegate { ShowTopic(); };
            previous.Click += delegate { if (topics.SelectedIndex > 0) topics.SelectedIndex--; };
            next.Click += delegate { if (topics.SelectedIndex + 1 < topics.Items.Count) topics.SelectedIndex++; };
            copy.Click += delegate
            {
                var topic = topics.SelectedItem as Topic;
                if (topic == null || topic.Example.Length == 0) return;
                try { Clipboard.SetText(topic.Example); feedback.Text = "Команда скопирована"; }
                catch (System.Runtime.InteropServices.ExternalException) { feedback.Text = "Буфер обмена занят"; }
            };
            Filter();
        }

        private void Filter()
        {
            object selected = topics.SelectedItem;
            string word = search.Text.Trim();
            topics.BeginUpdate();
            topics.Items.Clear();
            topics.Items.AddRange(Topics.Where(topic => (topic.Title + " " + topic.Text + " " + topic.Example)
                .IndexOf(word, StringComparison.CurrentCultureIgnoreCase) >= 0).ToArray());
            topics.EndUpdate();
            if (selected != null && topics.Items.Contains(selected)) topics.SelectedItem = selected;
            else if (topics.Items.Count > 0) topics.SelectedIndex = 0;
            ShowTopic();
        }

        private void ShowTopic()
        {
            var topic = topics.SelectedItem as Topic;
            feedback.Text = "";
            article.SuspendLayout();
            heading.Text = topic == null ? "" : topic.Title;
            heading.Visible = topic != null;
            string text = topic == null ? "По этому запросу главы не найдены." :
                topic.Text + (topic.Example.Length == 0 ? "" : "\n\nПример команды\n" + topic.Example);
            if (screenshot.Image != null) { screenshot.Image.Dispose(); screenshot.Image = null; }
            if (topic != null && topic.Screenshot.Length > 0)
            using (var stream = typeof(AssistantGuide).Assembly.GetManifestResourceStream("AssistantGuide." + topic.Screenshot + ".png"))
            {
                if (stream != null)
                using (var original = Image.FromStream(stream)) screenshot.Image = new Bitmap(original);
            }
            screenshot.Visible = screenshot.Image != null;
            int paragraphEnd = screenshot.Image != null ? text.IndexOf('\n') : -1;
            articleText.Text = paragraphEnd < 0 ? text : text.Substring(0, paragraphEnd).TrimEnd();
            remainingText.Text = paragraphEnd < 0 ? "" : text.Substring(paragraphEnd + 1).TrimStart('\r', '\n');
            remainingText.Visible = remainingText.Text.Length > 0;
            FitArticleText();
            article.ResumeLayout(true);
            article.AutoScrollPosition = Point.Empty;
            previous.Enabled = topics.SelectedIndex > 0;
            next.Enabled = topic != null && topics.SelectedIndex + 1 < topics.Items.Count;
            copy.Visible = topic != null && topic.Example.Length > 0;
        }

        private void FitArticleText()
        {
            int width = Math.Max(1, article.ClientSize.Width - article.Padding.Horizontal - SystemInformation.VerticalScrollBarWidth);
            heading.MaximumSize = new Size(width, 0);
            articleText.MaximumSize = new Size(width, 0);
            remainingText.MaximumSize = new Size(width, 0);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && screenshot.Image != null) screenshot.Image.Dispose();
            base.Dispose(disposing);
        }
    }
}
