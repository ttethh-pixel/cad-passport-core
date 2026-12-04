import unittest

from recovery import recovery


class RecoveryTests(unittest.TestCase):
    def test_shokin_post_commit_status_takes_precedence(self):
        identifier = '3b3b6c76-d678-417e-8da2-d2fe5178c9dd'
        kind, _, action = recovery('MODEL_GEOMETRY_INVALID', status='committed_unverified',
                                   operation_id=identifier)
        self.assertEqual(kind, 'reconcile')
        self.assertIn(identifier, action)
        self.assertIn('tflex_operation_reconcile', action)

    def test_partial_and_stale_document_have_different_actions(self):
        self.assertEqual(recovery('', status='partial')[0], 'partial')
        self.assertEqual(recovery('reference_stale')[0], 'document')
