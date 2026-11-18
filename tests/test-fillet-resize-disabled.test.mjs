import test from 'node:test';
import assert from 'node:assert/strict';
import { describeOperation } from '../mcp/catalog.mjs';
import { call } from '../mcp/engineer-server.mjs';

test('the temporary fillet resize block rejects valid research requests before native dispatch', async () => {
  const previous = process.env.TFLEX_RESEARCH_MODE;
  process.env.TFLEX_RESEARCH_MODE = '1';
  try {
    await assert.rejects(call('tflex_run', {
      id: 'test_resize_fillet',
      operation_id: '8159603b-5e43-40c1-9f09-d55ac4e292e1',
      document_id: 'test-document',
      expected_revision: 12,
      args: {target_ref: {document_id: 'test-document', revision: 12, kind: 'operation', id: 1}, radius_mm: 0.8},
    }), /TEST_FILLET_RESIZE_DISABLED/);
    assert.match(describeOperation('test_resize_fillet').limitations.join(' '), /временно заблокирован/i);
  } finally {
    if (previous === undefined) delete process.env.TFLEX_RESEARCH_MODE;
    else process.env.TFLEX_RESEARCH_MODE = previous;
  }
});
