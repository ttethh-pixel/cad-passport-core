"""Convert PDF drawing sheets into ordinary image attachments using Windows PDF."""
import json
import re
import shutil
import subprocess
from pathlib import Path
from tempfile import mkdtemp


PDF_SUFFIX = '.pdf'
MAX_PDF_PAGES = 10
PAGE_REFERENCE = re.compile(
    r'\b(?:лист(?:а|е|у|ом|ы|ов|ах)?|страниц(?:а|е|у|ы|ей))\s*(?:№\s*)?([0-9]{1,6})\b'
    r'|\b([0-9]{1,6})-(?:й|я|ю|го|м|му)\s+(?:лист\w*|страниц\w*)\b', re.I,
)
PAGE_LIST = re.compile(r'\s*(?:[-–—,]|и\b)\s*[0-9]')


def requested_pdf_page(text):
    matches = list(PAGE_REFERENCE.finditer(text))
    pages = {int(match[1] or match[2]) for match in matches}
    if len(pages) > 1 or any(PAGE_LIST.match(text, match.end()) for match in matches):
        raise ValueError('Укажите одну страницу PDF, например «с листа 2».')
    page = next(iter(pages), None)
    if page == 0:
        raise ValueError('Нумерация листов PDF начинается с 1.')
    return page


def prepare_pdf_attachments(text, attachments, cache, worker):
    page = requested_pdf_page(text)
    pdfs = [path for path in attachments if path.suffix.lower() == PDF_SUFFIX]
    if page is not None and len(pdfs) > 1:
        raise ValueError('Для выбора листа оставьте в сообщении один PDF.')
    if not worker.is_file():
        raise ValueError('В этой сборке отсутствует модуль чтения PDF.')
    cache.mkdir(parents=True, exist_ok=True)
    folder = Path(mkdtemp(dir=cache))
    pages = []
    total = 0
    try:
        for index, path in enumerate(attachments):
            if path.suffix.lower() != PDF_SUFFIX:
                pages.append(path)
                continue
            output = folder / str(index)
            output.mkdir()
            try:
                result = subprocess.run(
                    [str(worker), 'pdf', str(path.resolve()), str(output.resolve()), str(page or 0)],
                    capture_output=True, encoding='utf-8', errors='replace', timeout=60,
                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
                )
                if result.returncode:
                    error = json.loads(result.stderr)
                    if error.get('code') in ('pdf_page','pdf_many_pages') and error.get('message','').isdigit():
                        raise ValueError('Листов в PDF: '+error['message']+'. Укажите нужный лист, например «с листа 2».')
                    if error.get('code') == 'pdf_timeout':
                        raise ValueError('Чтение PDF заняло слишком много времени.')
                    raise ValueError('Не удалось прочитать PDF. Проверьте файл и защиту паролем.')
                numbers = json.loads(result.stdout)
                if (not isinstance(numbers,list) or not numbers or
                        any(type(number) is not int or number < 1 for number in numbers)
                        or numbers != (list(range(1,len(numbers)+1)) if page is None else [page])):
                    raise ValueError('Модуль PDF вернул неверный список страниц.')
                total += len(numbers)
                if total > MAX_PDF_PAGES:
                    raise ValueError(f'В одном сообщении можно обработать до {MAX_PDF_PAGES} листов PDF.')
                for number in numbers:
                    image = output / f'{number}.png'
                    if not image.is_file() or not image.stat().st_size:
                        raise ValueError('Модуль PDF не создал изображение листа.')
                    named = image.rename(output / f'{path.stem[:80]} — стр. {number}.png')
                    pages.append(named)
            except (OSError, ValueError, subprocess.TimeoutExpired) as error:
                raise ValueError(f'{path.name} — {error}') from error
        return tuple(pages)
    except (OSError, ValueError):
        shutil.rmtree(folder, ignore_errors=True)
        raise
