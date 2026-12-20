"""Use the selected immutable installation for the KOMPAS DSH adapter."""
from pathlib import Path
from shared_passport_core import SharedPassportCore, failure
from kompas_core_location import sha


class InstalledSharedPassportCore(SharedPassportCore):
    def __init__(self, evidence_dir, selected, *, require_evidence=True):
        super().__init__(evidence_dir, core_dir=selected['packageDirectory'], node=selected['node'], require_evidence=require_evidence)
        self.selected = selected
        self.version = selected['version']

    def availability(self):
        directory = Path(self.selected['directory'])
        try:
            if directory.resolve() != directory or sha(directory/'manifest.json') != self.selected['reference']['manifest_sha256']:
                return failure('CORE_INTEGRITY', 'Манифест выбранного ядра изменён.')
            for relative, expected in self.selected['manifest']['files'].items():
                # The runtime itself was verified before starting this process.
                if relative.startswith('package/'):
                    file = directory / relative
                    if file.resolve() != file or sha(file) != expected:
                        return failure('CORE_INTEGRITY', 'Файл выбранного ядра изменён: ' + relative)
        except OSError:
            return failure('CORE_INTEGRITY', 'Выбранная версия ядра недоступна.')
        return None
