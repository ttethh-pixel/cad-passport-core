using System;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;

namespace TflexCodexBridge
{
    internal sealed class AssistantGuide : Form
    {
#if STANDALONE_GUIDE
        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new AssistantGuide());
        }
#endif

        private sealed class Topic
        {
            internal readonly string Title, Text, Example, Screenshot;
            internal Topic(string title, string text, string example = "", string screenshot = "")
            { Title = title; Text = text; Example = example; Screenshot = screenshot; }
            public override string ToString() { return Title; }
        }

        private static readonly Topic[] Topics =
        {
            new Topic("1. Начало работы",
@"В T-FLEX откройте вкладку «ИИ-ассистент» и нажмите «Открыть чат». Шестерёнка открывает быстрые настройки. Луна или солнце рядом с заголовком переключает тему.

Нажмите «Подключение», раскройте карточку API и проверьте параметры. Для первого задания в списке режима CAD выберите «Авто CAD». Потом напишите команду и нажмите ↑ или Ctrl+Enter.

Слева в этой справке перечислены главы. Введите слово в поиск, чтобы найти кнопку. Команду из примера можно скопировать и вставить в чат.", screenshot: "modes"),
            new Topic("2. Подключить модель через API",
@"Откройте «Подключение» и нажмите карточку «API». Выберите «Вручную» для адреса, который выдал поставщик или администратор.

Введите адрес до /v1 и точный идентификатор модели. Укажите API-ключ, если его требует поставщик. Значения api.example.org и vision-model на снимке приведены для примера. Для установленной локальной Qwen 2.5 можно выбрать готовый профиль в списке «Подключение API».

Если модель принимает только текст, включите «Текстовый паспорт для API». Чат извлечёт размеры из изображения через OCR. Для локального профиля этот режим включается автоматически. Нажмите «Сохранить и проверить».", screenshot: "api"),
            new Topic("3. Режимы и выбор документа",
@"Выберите режим CAD в быстрых настройках. «Авто CAD» подбирает маршрут задачи. «MCP» выполняет операции по шагам. «Codemode» запускает подходящий проверенный рецепт целиком.

Кнопка документа показывает текущую цель. Когда подходящая открытая модель или чертёж один, чат может выбрать его автоматически. При нескольких подходящих документах нажмите «Выбрать документ». Кнопка ↻ обновляет список. Чтобы изменить конкретную грань, ребро, вид или размер, сначала выделите его в CAD.

Плюс в верхней строке начинает новый чат. Булавка размещает чат рядом с CAD. Кнопка «Стоп» останавливает задачу между операциями. «Освободить MCP» освобождает подключение к CAD. «Проверить геометрию» считывает текущее состояние детали.", screenshot: "modes"),
            new Topic("4. Построить по изображению или PDF",
@"Нажмите плюс под полем ввода, выберите изображение или PDF и напишите задание. Если нужен один лист PDF, укажите его номер, например «Построй модель с листа 2». Наведите указатель на миниатюру, чтобы открыть или убрать вложение. После отправки миниатюра остаётся в сообщении.

«Авто» возле плюса задаёт глубину разбора чертежа. «Разрешить все» автоматически подтверждает типовые операции в целевом документе. Если хотите проверять запросы на операции вручную, включите «Спрашивать подтверждение».

Если размер не читается, ответьте под вопросом в текущей карточке. Когда можно принять допущения, напишите «Недостающие размеры оцени сам». Чат внесёт их в паспорт. В строке «Подробности в паспорте» нажмите последнее слово, чтобы открыть допущения.",
                "Построй модель по приложенному чертежу. Проверь габариты и отверстия.", "compose"),
            new Topic("5. План, уточнения и проверка",
@"План закреплён над перепиской. Нажмите строку прогресса, чтобы раскрыть этапы. «Жду ответа» означает, что под вопросом доступно отдельное поле.

Кнопка «Ответить» продолжает ту же задачу. Если нужно выбрать целевой документ, используйте кнопку «Выбрать документ». Разрешение создать или изменить геометрию спрашивается отдельно, когда включено подтверждение операций.

Ссылка на этапе «Составление паспорта» открывает исходные размеры и привязки. «Подробнее» показывает вызовы CAD и причины ошибок. После построения проверьте размеры, число тел и ключевые элементы. Если чат указал непроверенные части, попросите продолжить в открытой детали.", screenshot: "chat"),
            new Topic("6. Построить по тексту",
@"Опишите форму и задайте размеры в миллиметрах. Для отверстия укажите диаметр, положение и тип. Для глухого отверстия также нужна глубина.

Пример строит одно тело 18 × 12 × 7 мм со сквозным Ø4 в центре. Для смещённого отверстия укажите координаты, а для бокового — направление оси. Чтобы попросить правку, выберите существующую модель или выделите нужный элемент.",
                "Построй плиту 18 × 12 × 7 мм со сквозным отверстием Ø4 в центре."),
            new Topic("7. Восстановить модель из STEP или DWG",
@"Добавьте STEP, STP или DWG кнопкой «+». Напишите «Сделай модель из STEP» или «Сделай чертёж по DWG». Для одного плоского контура укажите толщину. Если видны окружности и глубину нельзя определить из файла, укажите, какие отверстия сквозные и какова глубина глухих.

Чат работает с одним исходным телом или с согласованными плоскими контурами. Проверены прямоугольные заготовки, втулки, некоторые фланцы и кронштейны со ступенчатым контуром. Поддерживаются профили с двумя прямыми сторонами и полукруглыми торцами из STEP и DWG. Поддерживаемая форма восстанавливается в отдельной детали с родным деревом. Запрос чертежа добавляет связанный лист. Для осевой детали и прямоугольной плиты виды DWG могут иметь разные масштабы. Мост сверяет их по нативным размерам файла. Для прямоугольной детали из STEP мост может восстановить боковые цилиндрические отверстия, добавить виды с подходящей стороны и проставить диаметры и глубины.

Если мост видит пересечение, разрыв или неподтверждённую геометрию, проверьте причину в карточке задачи. Исходный файл можно снова приложить после исправления.",
                "Сделай чертёж по DWG, толщина 8 мм."),
            new Topic("8. Изменить восстановленную деталь",
@"Откройте сохранённый GRB и выберите деталь, если чат предлагает несколько документов. Сформулируйте изменение размера. Для П-образного профиля можно изменить ширину или глубину прямоугольной выемки. Для втулки можно изменить высоту, диаметр канала или глубину расточки.

Чат проверит модель и размеры на связанном листе. Если новый размер разрушил бы профиль или вывел отверстие за границу, в карточке появится причина отказа. Вы можете сразу написать другой размер.",
                "Измени ширину выемки до 28 мм."),
            new Topic("9. Выпустить чертёж по модели",
@"Откройте 3D-модель и отправьте пример команды. При нескольких моделях выберите источник в карточке.

Чтобы выбрать формат и масштаб до построения, добавьте «с предпросмотром». Выберите компоновку и нажмите «Применить». Проверьте список видов, разрезов, размеров и выносок. Если нужен PDF, включите экспорт в задание.",
                "Сделай чертёж по модели с предпросмотром. Поставь основные размеры и выноски по ЕСКД."),
            new Topic("10. Сохранить GRB и продолжить",
@"Когда чат предлагает сохранить модель, нажмите «Сохранить…» и выберите папку и имя файла. «Позже» оставляет деталь открытой.

Для уже сохранённого документа можно записать изменения в текущий файл или сделать копию. Чтобы продолжить, напишите следующую команду в том же чате. Уточните, какой элемент нужно изменить, или выделите его в CAD.", screenshot: "save"),
            new Topic("11. Журналы и ошибки",
@"Откройте «Журналы» в быстрых настройках. Там можно открыть папку задачи, посмотреть вызовы CAD и подготовить пакет повтора. «Повторить задание из пакета…» принимает replay.json. Результаты повтора пишутся в отдельную папку.

При ошибке подключения проверьте адрес API, идентификатор модели и ключ. При ошибке построения откройте «Подробнее». Если исход операции неизвестен, сначала сверяйте журнал и текущую деталь. Затем продолжайте с подтверждённого состояния. Если вкладка «ИИ-ассистент» отсутствует, перезапустите CAD после установки и проверьте список приложений.")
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
            text = text.Replace("\r\n","\n");
            int paragraphEnd = screenshot.Image != null ? text.IndexOf("\n\n",StringComparison.Ordinal) : -1;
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
