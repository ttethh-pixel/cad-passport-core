"""Run the existing passport acceptance against the actual shared installation."""
import sys
from pathlib import Path
import unittest

lab=Path(sys.argv[1]).resolve(strict=True)
sys.path[:0]=[str(lab/'src'),str(lab)]
from kompas_core_location import resolve_active_core
from kompas_shared_core import InstalledSharedPassportCore
from test_shared_passport_core import SharedCoreTests
from test_kompas_harness import HarnessTests


class SharedInstallationTests(SharedCoreTests):
    def setUp(self):
        super().setUp()
        self.selected=resolve_active_core()
        self.experimental=self.start('installed',InstalledSharedPassportCore(self.evidence_dir,self.selected))


tests=unittest.TestSuite()
for name in ('test_four_holes_and_scope_converted_through_normal_save',
             'test_missing_and_conflicting_circles_native_vs_core',
             'test_stale_and_foreign_bindings_are_rejected',
             'test_unproved_group_reading_and_support_are_blocked',
             'test_changed_width_invalidates_only_dependants',
             'test_native_checks_are_retained'):
    tests.addTest(SharedInstallationTests(name))
for name in ('test_initialize_does_not_launch_cad','test_required_passport_blocks_before_native_dispatch',
             'test_local_read_only_drafting_tool_does_not_require_passport','test_restore_failure_invalidates_previous_admission',
             'test_input_cannot_escape_profile','test_native_gate_stays_authoritative','test_scoped_partial_batch_uses_existing_passport_guard'):
    tests.addTest(HarnessTests(name))
result=unittest.TextTestRunner(verbosity=2).run(tests)
sys.exit(0 if result.wasSuccessful() else 1)
